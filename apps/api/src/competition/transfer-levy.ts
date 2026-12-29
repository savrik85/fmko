/**
 * Poplatky a odvody z přestupů, které plynou do pokladny soutěže.
 *
 * Dvě různé věci:
 *  - **meziligový poplatek** platí KUPUJÍCÍ, když bere hráče z jiné soutěže.
 *    Existoval už dřív jako pevných 20 %, jen mizel do vzduchu; nově má sazbu
 *    v sazebníku a přitéká soutěži kupujícího, která si tím chrání vlastní trh.
 *  - **odvod z přestupu uvnitř soutěže** platí PRODÁVAJÍCÍ z utržené částky.
 *    Výchozí sazba je nula, takže dokud si ho kluby neodhlasují, nic se neděje.
 *
 * Hostování samo se nezpoplatňuje. Aby se tím poplatky nedaly obejít (hostování za
 * skutečnou cenu a odkup za korunu), počítá se u odkupu z hostování základ jako cena
 * odkupu plus poplatek zaplacený za hostování (`buyoutLoanFee`).
 */

import { marketValue } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { DEFAULT_RULES } from "./defaults";
import { recordCompetitionEntry } from "./ledger";
import { governingLeagueId, loadRules } from "./rules";

const M = "competition-transfer";

export interface TransferLevies {
  /** Sazba meziligového poplatku v procentech (výchozí 20). */
  adminFeePct: number;
  adminFee: number;
  /** Sazba odvodu z přestupu uvnitř soutěže v procentech (výchozí 0). */
  levyPct: number;
  levy: number;
}

async function seasonOf(db: D1Database, leagueId: string): Promise<number | null> {
  const row = await db.prepare(
    "SELECT MAX(season_number) AS n FROM season_calendar WHERE league_id = ?"
  ).bind(leagueId).first<{ n: number | null }>()
    .catch((e) => { logger.warn({ module: M }, `sezóna ligy ${leagueId}`, e); return null; });
  return row?.n ?? null;
}

/** Je některá strana obchodu v mládežnické soutěži? */
async function jeMladeznicka(
  db: D1Database, a: string | null | undefined, b: string | null | undefined,
): Promise<boolean> {
  const ids = [a, b].filter(Boolean) as string[];
  if (ids.length === 0) return false;
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM leagues
      WHERE id IN (${ids.map(() => "?").join(",")}) AND league_type = 'u21'`
  ).bind(...ids).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "typ soutěže u přestupu", e); return null; });
  return (row?.n ?? 0) > 0;
}

/**
 * Spočítá oba poplatky. Nezapisuje nic — slouží i pro náhled nabídky,
 * aby kupující viděl přesně tu částku, která se mu pak strhne.
 */
export async function computeTransferLevies(db: D1Database, opts: {
  buyerLeagueId: string | null | undefined;
  sellerLeagueId: string | null | undefined;
  amount: number;
  isLoan: boolean;
}): Promise<TransferLevies> {
  const none: TransferLevies = {
    adminFeePct: DEFAULT_RULES.interleague_fee_pct, adminFee: 0,
    levyPct: DEFAULT_RULES.levy_transfer_pct, levy: 0,
  };
  if (opts.isLoan || opts.amount <= 0) return none;

  // Mládežnická soutěž se nepočítá. Meziligový poplatek je od toho, aby se
  // platil přestup mezi SOUTĚŽEMI dospělých — přesun do rezervy nebo z ní je
  // interní věc klubu a soutěž z něj nemá co brát. Bez tohohle se dvacet procent
  // strhávalo i za vlastní odchovance, protože U21 má vlastní ligu.
  const mladez = await jeMladeznicka(db, opts.buyerLeagueId, opts.sellerLeagueId);
  if (mladez) return none;

  // Přebor a III. třída téhož okresu mají jedno grémium, přestup mezi nimi je
  // proto přestup UVNITŘ soutěže: meziligový poplatek se neplatí, odvod ano
  // (do pokladny soutěže prodávajícího, viz recordTransferLevies).
  const crossLeague = !!(opts.buyerLeagueId && opts.sellerLeagueId
    && opts.buyerLeagueId !== opts.sellerLeagueId
    && (await governingLeagueId(db, opts.buyerLeagueId)) !== (await governingLeagueId(db, opts.sellerLeagueId)));

  if (crossLeague) {
    const season = opts.buyerLeagueId ? await seasonOf(db, opts.buyerLeagueId) : null;
    const rules = opts.buyerLeagueId && season ? await loadRules(db, opts.buyerLeagueId, season) : null;
    const pct = rules?.interleague_fee_pct ?? DEFAULT_RULES.interleague_fee_pct;
    return { ...none, adminFeePct: pct, adminFee: Math.round(opts.amount * pct / 100) };
  }

  // Stejná soutěž — meziligový poplatek se neplatí, může se ale platit odvod.
  const season = opts.sellerLeagueId ? await seasonOf(db, opts.sellerLeagueId) : null;
  const rules = opts.sellerLeagueId && season ? await loadRules(db, opts.sellerLeagueId, season) : null;
  const pct = rules?.levy_transfer_pct ?? DEFAULT_RULES.levy_transfer_pct;
  return { ...none, levyPct: pct, levy: Math.round(opts.amount * pct / 100) };
}

/**
 * Zapíše výnos do pokladny. Klubovou stranu (stržení kupujícímu / prodávajícímu)
 * řeší volající, aby zůstala uvnitř své dávky transakcí.
 *
 * `offerId` v reference_id drží idempotenci — jedna nabídka se přijímá jednou.
 */
export async function recordTransferLevies(db: D1Database, opts: {
  levies: TransferLevies;
  buyerLeagueId: string | null | undefined;
  sellerLeagueId: string | null | undefined;
  buyerTeamId: string;
  sellerTeamId: string;
  offerId: string;
  gameDate: string;
}): Promise<void> {
  const { levies } = opts;

  if (levies.adminFee > 0 && opts.buyerLeagueId) {
    const season = await seasonOf(db, opts.buyerLeagueId);
    if (season) {
      await recordCompetitionEntry(db, {
        leagueId: opts.buyerLeagueId, seasonNumber: season, type: "interleague_fee",
        amount: levies.adminFee, description: "Meziligový přestupní poplatek",
        teamId: opts.buyerTeamId, gameDate: opts.gameDate, referenceId: `ilf-${opts.offerId}`,
      });
    }
  }

  if (levies.levy > 0 && opts.sellerLeagueId) {
    const season = await seasonOf(db, opts.sellerLeagueId);
    if (season) {
      await recordCompetitionEntry(db, {
        leagueId: opts.sellerLeagueId, seasonNumber: season, type: "levy_transfer",
        amount: levies.levy, description: "Odvod z přestupu uvnitř soutěže",
        teamId: opts.sellerTeamId, gameDate: opts.gameDate, referenceId: `ilt-${opts.offerId}`,
      });
    }
  }
}

/**
 * Přestup s pozdějším příchodem padl: pokladna soutěže vrátí meziligový poplatek i odvod, které
 * z něj dostala. Klubům peníze posílá volající (transfers/delayed-arrival.ts). Opakovat jde bezpečně.
 */
export async function refundTransferLevies(db: D1Database, offerId: string, gameDate: string): Promise<void> {
  const paid = await db.prepare(
    "SELECT league_id, season_number, type, amount, team_id, reference_id FROM competition_ledger WHERE reference_id IN (?, ?)",
  ).bind(`ilf-${offerId}`, `ilt-${offerId}`)
    .all<{ league_id: string; season_number: number; type: "interleague_fee" | "levy_transfer"; amount: number; team_id: string | null; reference_id: string }>();
  for (const row of paid.results) {
    await recordCompetitionEntry(db, {
      leagueId: row.league_id, seasonNumber: row.season_number, type: row.type, amount: -row.amount,
      description: "Vrácený poplatek, přestup padl", teamId: row.team_id, gameDate, referenceId: `${row.reference_id}-refund`,
    });
  }
}

/**
 * Poplatek, který klub kupujícího zaplatil za běžící hostování hráče. U odkupu z hostování
 * se přičítá k ceně odkupu jako základ pro poplatky. Když hráč u kupujícího nehostuje, nula.
 * `buyerTeamId` smí být áčko i U21 kupujícího.
 */
export async function buyoutLoanFee(db: D1Database, playerId: string, buyerTeamId: string): Promise<number> {
  const row = await db.prepare(
    `SELECT pc.fee FROM player_contracts pc
       JOIN players p ON p.id = pc.player_id
       JOIN teams holder ON holder.id = p.team_id
       JOIN teams buyer ON buyer.id = ?
      WHERE pc.player_id = ? AND pc.join_type = 'loan' AND pc.is_active = 1 AND p.loan_from_team_id IS NOT NULL
        AND COALESCE(holder.parent_team_id, holder.id) = COALESCE(buyer.parent_team_id, buyer.id)
      LIMIT 1`,
  ).bind(buyerTeamId, playerId).first<{ fee: number | null }>()
    .catch((e) => { logger.warn({ module: M }, `poplatek za hostování hráče ${playerId}`, e); return null; });
  return Math.max(0, row?.fee ?? 0);
}

/**
 * Soutěž klubu, ke kterému tým patří (u U21 soutěž áčka). Poplatek se platí za přestup mezi
 * kluby, ne mezi soupiskami: dřív se u hráče z U21 prodávajícího vzala mládežnická liga a poplatek
 * vypadl, i když šel do áčka jiného klubu z jiné soutěže (audit 2026-11-29).
 */
export async function clubLeagueId(db: D1Database, teamId: string | null | undefined): Promise<string | null> {
  if (!teamId || teamId === "virtual_ai") return null;
  const row = await db.prepare(
    "SELECT club.league_id FROM teams t JOIN teams club ON club.id = COALESCE(t.parent_team_id, t.id) WHERE t.id = ?",
  ).bind(teamId).first<{ league_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `soutěž klubu týmu ${teamId}`, e); return null; });
  return row?.league_id ?? null;
}

/**
 * Tržní hodnota hráčů na výměnu: patří do základu poplatku jako peníze. Dřív výměna bez
 * doplatku neplatila nic (audit 2026-11-29). Hráč mezitím smazaný se nepočítá.
 */
export async function swapLevyValue(db: D1Database, playerIds: string[]): Promise<number> {
  if (playerIds.length === 0) return 0;
  const rows = await db.prepare(
    `SELECT overall_rating, age, position FROM players WHERE id IN (${playerIds.map(() => "?").join(",")})`,
  ).bind(...playerIds).all<{ overall_rating: number; age: number; position: string | null }>();
  return rows.results.reduce((sum, r) => sum + marketValue(r.overall_rating, r.age, r.position), 0);
}

/** Hráči na výměnu u nabídky (pro náhled poplatku). */
export async function offerSwapLevyValue(db: D1Database, offerId: string): Promise<number> {
  const rows = await db.prepare("SELECT player_id FROM transfer_offer_swap_players WHERE offer_id = ?").bind(offerId)
    .all<{ player_id: string }>()
    .catch((e) => { logger.warn({ module: M }, `hráči na výměnu u nabídky ${offerId}`, e); return { results: [] as { player_id: string }[] }; });
  return swapLevyValue(db, rows.results.map((r) => r.player_id));
}

