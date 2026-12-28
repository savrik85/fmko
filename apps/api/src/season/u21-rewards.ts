/**
 * Peníze pro U21 na konci sezóny. Klub bere podíl z toho, co za stejné místo platí dospělá soutěž
 * (`u21_reward_pct`), a dostane ho áčko. Reputace se nemění a půjčka od soutěže se odtud nesplácí,
 * obojí patří k umístění áčka.
 *
 * Platí se odtud, odkud v téže soutěži chodí odměny dospělým: z otevřené pokladny, jinde bez ní.
 *
 * Opakování po pádu: klub hlídá `reference_id` v transakcích, výdaj soutěže `reference_id` v její knize.
 * Když pokladna nestačí, krátí se všem stejně a poměr se počítá ze zůstatku před první výplatou,
 * takže přerušený běh dá po zopakování stejné částky. Chyby databáze propadnou, ať se fáze zopakuje.
 */
import { DEFAULT_RULES, type CompetitionRules } from "../competition/defaults";
import { recordCompetitionEntry } from "../competition/ledger";
import { scaleToBalance, u21PlacementReward } from "../competition/projection";
import { loadTreasuryRules, sqlPlaceholders } from "../competition/rules";
import { logger } from "../lib/logger";
import { calculateStandings } from "../stats/standings";
import { recordTransaction } from "./finance-processor";

const M = "u21-rewards";

export interface U21PayoutInput {
  /** Dospělá soutěž, z její pokladny se platí. */
  leagueId: string;
  u21LeagueId: string;
  /** Úroveň dospělé soutěže. */
  level: string;
  seasonNumber: number;
  gameDate: string;
}

interface Share {
  /** Klub (áčko), kterému peníze přijdou. */
  teamId: string;
  amount: number;
  /** Popis na účtu klubu a v knize soutěže. */
  clubText: string;
  ledgerText: string;
}

interface Payout {
  type: "u21_place_reward" | "u21_minutes_bonus";
  /** Klíč proti dvojí výplatě: klub `season-{n}-{key}-{klub}`, kniha soutěže `{key}-{n}-{klub}`. */
  key: string;
  shares: Share[];
  fromTreasury: boolean;
}

/** Zůstatek pokladny před první výplatou daného druhu v téhle sezóně. */
async function balanceBeforePayout(db: D1Database, input: U21PayoutInput, type: Payout["type"]): Promise<number> {
  const row = await db.prepare(
    `SELECT COALESCE(SUM(amount), 0) - COALESCE(SUM(CASE WHEN season_number = ? AND type = ? THEN amount END), 0) AS total
       FROM competition_ledger WHERE league_id = ?`,
  ).bind(input.seasonNumber, type, input.leagueId).first<{ total: number }>();
  return row?.total ?? 0;
}

/** Vyplatí klubům jejich podíly. Vrací, kolik klubů dostalo peníze teď. */
async function payShares(db: D1Database, input: U21PayoutInput, payout: Payout): Promise<number> {
  const { leagueId, seasonNumber, gameDate } = input;
  const shares = payout.shares.filter((s) => s.amount > 0);
  if (shares.length === 0) return 0;

  const scaled = payout.fromTreasury
    ? scaleToBalance(shares, await balanceBeforePayout(db, input, payout.type))
    : null;
  const cut = scaled && scaled.ratio < 1 ? `, kráceno na ${Math.round(scaled.ratio * 100)} %` : "";
  if (cut) logger.warn({ module: M }, `pokladna soutěže ${leagueId} na ${payout.type} nestačí (${scaled!.required} Kč)${cut}`);

  const referenceOf = (teamId: string) => `season-${seasonNumber}-${payout.key}-${teamId}`;
  const references = shares.map((s) => referenceOf(s.teamId));
  const done = await db.prepare(`SELECT reference_id, amount FROM transactions WHERE reference_id IN (${sqlPlaceholders(references)})`)
    .bind(...references).all<{ reference_id: string; amount: number }>();
  const paidAmount = new Map(done.results.map((r) => [r.reference_id, r.amount]));

  let paidNow = 0;
  for (const share of shares) {
    const reference = referenceOf(share.teamId);
    let amount = paidAmount.get(reference);
    if (amount === undefined) {
      amount = scaled ? scaled.rewards.get(share.teamId) ?? 0 : share.amount;
      if (amount <= 0) continue;
      await recordTransaction(db, share.teamId, "season_reward", amount, `${share.clubText}${cut}`, gameDate, reference);
      paidNow++;
    }
    // I u klubu vyplaceného dřív: pád mezi oběma zápisy by jinak nechal peníze v pokladně.
    if (payout.fromTreasury) {
      await recordCompetitionEntry(db, {
        leagueId, seasonNumber, type: payout.type, amount: -amount, description: `${share.ledgerText}${cut}`,
        teamId: share.teamId, gameDate, referenceId: `${payout.key}-${seasonNumber}-${share.teamId}`,
      });
    }
  }
  return paidNow;
}

/** Ke kterému klubu patří která U21 soutěže. */
async function parentClubs(db: D1Database, u21LeagueId: string): Promise<Map<string, string>> {
  const rows = await db.prepare("SELECT id, parent_team_id FROM teams WHERE league_id = ? AND team_type = 'u21' AND parent_team_id IS NOT NULL")
    .bind(u21LeagueId).all<{ id: string; parent_team_id: string }>();
  return new Map(rows.results.map((r) => [r.id, r.parent_team_id]));
}

/** Odměny za konečné pořadí U21. Bere je každý klub soutěže, i ten bez trenéra, jako u dospělých. */
export async function applyU21PlaceRewards(db: D1Database, input: U21PayoutInput): Promise<number> {
  const { leagueId, u21LeagueId, level, seasonNumber } = input;
  const standings = await calculateStandings(db, u21LeagueId, seasonNumber);
  // Soutěž, která letos nehrála, má pořadí jen podle id týmu.
  if (!standings.some((s) => s.played > 0)) return 0;

  const [parents, treasuryRules] = await Promise.all([parentClubs(db, u21LeagueId), loadTreasuryRules(db, leagueId, seasonNumber)]);
  const rules: CompetitionRules = treasuryRules ?? DEFAULT_RULES;
  return payShares(db, input, {
    type: "u21_place_reward", key: "u21rwd", fromTreasury: treasuryRules !== null,
    shares: standings.flatMap(({ teamId, pos }) => {
      const club = parents.get(teamId);
      return club ? [{
        teamId: club, amount: u21PlacementReward(rules, pos, level),
        clubText: `Odměna U21 za ${seasonNumber}. sezónu (${pos}. místo)`, ledgerText: `Odměna U21 za ${pos}. místo`,
      }] : [];
    }),
  });
}

export interface U21SeasonReward {
  position: number;
  amount: number;
  minutesBonus: number;
}

/** Co by klub za U21 dostal, kdyby sezóna skončila dnes. `null`, když není co slíbit. */
export async function u21SeasonReward(db: D1Database, teamId: string): Promise<U21SeasonReward | null> {
  const youth = await db.prepare(
    `SELECT y.id, y.league_id, senior.id AS senior_league_id, senior.level, s.number AS season_number
       FROM teams y JOIN leagues l ON l.id = y.league_id JOIN leagues senior ON senior.id = l.parent_league_id
       JOIN seasons s ON s.id = l.season_id
      WHERE y.parent_team_id = ? AND y.team_type = 'u21'`,
  ).bind(teamId).first<{ id: string; league_id: string; senior_league_id: string; level: string; season_number: number }>();
  if (!youth) return null;

  const own = (await calculateStandings(db, youth.league_id, youth.season_number)).find((s) => s.teamId === youth.id);
  if (!own || own.played === 0) return null;
  const rules: CompetitionRules = await loadTreasuryRules(db, youth.senior_league_id, youth.season_number) ?? DEFAULT_RULES;
  const amount = u21PlacementReward(rules, own.pos, youth.level);
  return amount > 0 ? { position: own.pos, amount, minutesBonus: 0 } : null;
}
