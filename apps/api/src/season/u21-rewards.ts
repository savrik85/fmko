/**
 * Peníze pro U21 na konci sezóny. Klub bere podíl z toho, co za stejné místo platí dospělá soutěž
 * (`u21_reward_pct`), a dostane ho áčko. Půjčka od soutěže se odtud nesplácí, patří k umístění áčka,
 * a body reputace za místo dává U21 `u21-reputation.ts`. Když to grémium odhlasuje, rozdělí se k tomu
 * prémie (`u21_minutes_pot`) podle toho, kolik minut dal který klub v U21 hráčům do 18 let.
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

/** Do kolika let se hráči počítají minuty do prémie. */
const YOUNG_MAX_AGE = 18;

/** Prémie rozdělená podle podílu minut. Zaokrouhluje se dolů, součet ji tedy nikdy nepřekročí. */
export function splitMinutesPot(pot: number, minutes: Map<string, number>): Map<string, number> {
  const total = [...minutes.values()].reduce((sum, m) => sum + m, 0);
  if (pot <= 0 || total <= 0) return new Map();
  return new Map([...minutes].map(([teamId, own]) => [teamId, Math.floor(pot * own / total)]));
}

/**
 * Minuty hráčů do 18 let v téhle sezóně U21 podle klubu (klíč = áčko), za který je odehráli.
 *
 * Rozhoduje věk v sezóně. Hráč, který mezitím přestoupil do áčka v jiné soutěži, tam už mohl zestárnout:
 * konec sezóny se dělá soutěž po soutěži a dospělí stárnou v kroku `departures`. Propuštěný hráč už
 * v `players` není, jeho minuty ale klubu zůstávají a věk drží `departed_players`.
 */
export async function youngMinutes(db: D1Database, u21LeagueId: string, seasonNumber: number): Promise<Map<string, number>> {
  const rows = await db.prepare(
    `SELECT t.parent_team_id AS club, SUM(mps.minutes_played) AS minutes
       FROM season_calendar sc JOIN matches m ON m.calendar_id = sc.id
       JOIN match_player_stats mps ON mps.match_id = m.id
       JOIN teams t ON t.id = mps.team_id AND t.team_type = 'u21' AND t.parent_team_id IS NOT NULL
       LEFT JOIN players p ON p.id = mps.player_id
       LEFT JOIN departed_players dp ON dp.id = mps.player_id
       LEFT JOIN teams now ON now.id = p.team_id AND now.team_type = 'senior'
       LEFT JOIN season_end_progress aged ON aged.league_id = now.league_id AND aged.season_number = sc.season_number
        AND aged.phase = 'departures' AND aged.status = 'done'
      WHERE sc.league_id = ? AND sc.season_number = ? AND COALESCE(p.age - (aged.league_id IS NOT NULL), dp.age) <= ?
      GROUP BY t.parent_team_id`,
  ).bind(u21LeagueId, seasonNumber, YOUNG_MAX_AGE).all<{ club: string; minutes: number }>();
  return new Map(rows.results.map((r) => [r.club, r.minutes]));
}

/** Prémie za minuty mladých. Bez odhlasované částky, tedy i v soutěži bez pokladny, se nic neděje. */
export async function applyU21MinutesBonus(db: D1Database, input: U21PayoutInput): Promise<number> {
  const rules = await loadTreasuryRules(db, input.leagueId, input.seasonNumber);
  if (!rules || rules.u21_minutes_pot <= 0) return 0;
  const split = splitMinutesPot(rules.u21_minutes_pot, await youngMinutes(db, input.u21LeagueId, input.seasonNumber));
  const text = `Prémie U21 za minuty hráčů do ${YOUNG_MAX_AGE} let`;
  return payShares(db, input, {
    type: "u21_minutes_bonus", key: "u21min", fromTreasury: true,
    shares: [...split].map(([teamId, amount]) => ({ teamId, amount, clubText: text, ledgerText: text })),
  });
}

export interface U21SeasonReward {
  position: number;
  /** Odměna za dnešní místo. */
  amount: number;
  /** Podíl na prémii za minuty mladých, `null` = grémium ji neodhlasovalo. */
  minutesBonus: number | null;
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
  const minutesBonus = rules.u21_minutes_pot > 0
    ? splitMinutesPot(rules.u21_minutes_pot, await youngMinutes(db, youth.league_id, youth.season_number)).get(teamId) ?? 0
    : null;
  return amount > 0 || minutesBonus !== null ? { position: own.pos, amount, minutesBonus } : null;
}
