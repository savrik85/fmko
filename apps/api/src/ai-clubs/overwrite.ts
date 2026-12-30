/**
 * Nová registrace přepíše AI klub (spec 3.9).
 *
 * Nový hráč dostane místo AI klubu v nejvyšší lize okresu, kde ještě AI kluby jsou. Zůstává jen
 * místo v lize: id týmu, odehrané zápasy, tabulka a místo v poháru. Všechno ostatní z AI klubu
 * zmizí, aby si hráč všechno rozjel podle sebe: hráči (i jejich statistiky, vztahy, zranění),
 * zaměstnanci (vrací se do poolu), sponzoři, rozjednané přestupy a nabídky, inzeráty, poptávky,
 * přáteláky, deník AI trenéra, incidenty v klubu, stadion a vybavení (založí se nové).
 *
 * Peníze se nikomu nestrhnou ani nepřipíšou: rozjednané přestupy se stáhnou, splátky a procenta
 * z přestupů s AI klubem propadnou, složené sázky přáteláků se vrátí. Hráč, kterého si mezitím
 * koupil jiný klub, už AI klubu nepatří a zůstane, kde je. Hráč na hostování v AI klubu se vrací
 * domů, hráč AI klubu na hostování jinde jde mezi volné hráče.
 *
 * Kterou přednost má který AI klub: původní AI klub dřív než převzatý lidský. Převzatý klub smí
 * nová registrace přepsat, až když je jeho bývalý vlastník 45 dní neaktivní, do té doby se k němu
 * může vrátit (ai-clubs/reclaim.ts). Stejné pravidlo počítá i výběr ligy (league/district-leagues.ts).
 *
 * První člověk v rozjeté lize AI klubů (předem založený přebor nového okresu) dostane klub ze
 * středu tabulky, protože s místem v lize přebírá i jeho body. Jinak rozhoduje los.
 */

import type { PushEnv } from "../community/web-push";
import { logger } from "../lib/logger";
import { sendSystemSMS } from "../messaging/system-sms";
import { recordTransaction } from "../season/finance-processor";
import { STAFF_LISTED_WEEKS } from "../staff/staff-generator";
import { leaguePositions, toRankedMatch } from "../stats/standings-order";
import { closeLoanContractStmt, returnLoanedPlayerStmt } from "../transfers/loan-return";
import { removePlayer } from "../transfers/remove-player";
import { overwritableAiTeamSql } from "./owner-activity";

const M = "ai-club-overwrite";
const SMS_ROLE = "Sportovní ředitel";

/**
 * Původní AI klub nejblíž středu tabulky, když v lize ještě není žádný člověk a v téhle sezóně
 * už se hrálo. Jinak null a rozhodne los.
 */
async function middleClubForFirstHuman(
  db: D1Database, leagueId: string, overwritable: { sql: string; bind: string },
): Promise<string | null> {
  const clubs = (await db.prepare(
    `SELECT t.id, t.user_id, CASE WHEN ${overwritable.sql} AND t.ai_former_user_id IS NULL THEN 1 ELSE 0 END AS available
       FROM teams t WHERE t.league_id = ? ORDER BY t.id`,
  ).bind(overwritable.bind, leagueId).all<{ id: string; user_id: string | null; available: number }>()).results;
  if (clubs.some((c) => c.user_id && c.user_id !== "ai")) return null;
  const played = (await db.prepare(
    `SELECT m.home_team_id, m.away_team_id, m.home_score, m.away_score
       FROM season_calendar sc JOIN matches m ON m.calendar_id = sc.id
      WHERE sc.league_id = ? AND m.status = 'simulated'
        AND sc.season_number = (SELECT number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1)`,
  ).bind(leagueId).all<Parameters<typeof toRankedMatch>[0]>()).results;
  if (played.length === 0) return null;
  const positions = leaguePositions(clubs.map((c) => c.id), played.map(toRankedMatch));
  const middle = (clubs.length + 1) / 2;
  const fromMiddle = (id: string) => Math.abs(positions.get(id)! - middle);
  const [nearest] = clubs.filter((c) => c.available === 1)
    .sort((a, b) => fromMiddle(a.id) - fromMiddle(b.id) || positions.get(a.id)! - positions.get(b.id)!);
  return nearest?.id ?? null;
}

/**
 * AI klub ligy, který převezme nová registrace, nebo null. Přednost má původní AI klub
 * (`ai_former_user_id IS NULL`), mezi rovnými rozhoduje los, v lize bez člověka střed tabulky.
 */
export async function pickOverwritableAiTeam(db: D1Database, leagueId: string, now: Date): Promise<string | null> {
  const filter = await overwritableAiTeamSql(db, "t", now);
  const middle = await middleClubForFirstHuman(db, leagueId, filter);
  if (middle) return middle;
  const row = await db.prepare(
    `SELECT t.id FROM teams t
      WHERE t.league_id = ? AND ${filter.sql}
      ORDER BY CASE WHEN t.ai_former_user_id IS NULL THEN 0 ELSE 1 END, RANDOM()
      LIMIT 1`,
  ).bind(leagueId, filter.bind).first<{ id: string }>();
  return row?.id ?? null;
}

export interface OverwriteSummary {
  playersDeleted: number;
  loansReturned: number;
  loansReleased: number;
  staffReleased: number;
  offersWithdrawn: number;
  friendliesCancelled: number;
}

interface OverwriteOpts {
  /** Jméno AI klubu před přepsáním (do zpráv lidským klubům, kterých se to týká). */
  previousName: string;
  now: Date;
  push?: PushEnv | null;
}

/** Spustí příkaz, chybu zaloguje a vrátí počet změněných řádků (0 při chybě). */
async function runStatement(db: D1Database, label: string, sql: string, ...binds: unknown[]): Promise<number> {
  const res = await db.prepare(sql).bind(...binds).run()
    .catch((e) => { logger.warn({ module: M }, label, e); return null; });
  return res?.meta?.changes ?? 0;
}

/** Všechny odehrané zápasy klubu (liga, pohár, turnaj) označí jako viděné jeho stranou. */
export async function markPlayedMatchesSeen(db: D1Database, teamId: string, nowIso: string): Promise<void> {
  for (const table of ["matches", "tournament_matches"]) {
    await runStatement(db, `viděné zápasy (${table}, domácí)`,
      `UPDATE ${table} SET home_seen_at = ? WHERE home_team_id = ? AND home_seen_at IS NULL AND status = 'simulated'`, nowIso, teamId);
    await runStatement(db, `viděné zápasy (${table}, hosté)`,
      `UPDATE ${table} SET away_seen_at = ? WHERE away_team_id = ? AND away_seen_at IS NULL AND status = 'simulated'`, nowIso, teamId);
  }
  await runStatement(db, "viděné pohárové zápasy (domácí)",
    `UPDATE cup_matches SET home_seen_at = ? WHERE home_seen_at IS NULL AND status = 'simulated'
      AND home_cup_team_id IN (SELECT id FROM cup_teams WHERE team_id = ?)`, nowIso, teamId);
  await runStatement(db, "viděné pohárové zápasy (hosté)",
    `UPDATE cup_matches SET away_seen_at = ? WHERE away_seen_at IS NULL AND status = 'simulated'
      AND away_cup_team_id IN (SELECT id FROM cup_teams WHERE team_id = ?)`, nowIso, teamId);
}

/** SMS lidskému klubu (u U21 jeho áčku, schránku má klub). AI klubu se nepíše. */
async function smsHuman(db: D1Database, teamId: string, body: string): Promise<void> {
  const club = await db.prepare(
    "SELECT club.id, club.user_id FROM teams t JOIN teams club ON club.id = COALESCE(t.parent_team_id, t.id) WHERE t.id = ?",
  ).bind(teamId).first<{ id: string; user_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "majitel klubu pro zprávu", e); return null; });
  if (!club?.user_id || club.user_id === "ai") return;
  await sendSystemSMS(db, club.id, SMS_ROLE, body)
    .catch((e) => logger.warn({ module: M }, "zpráva klubu o přepsaném AI klubu", e));
}

/** Hostování v obou směrech: cizí hráč jde domů, hráč AI klubu mezi volné hráče. */
async function settleLoans(db: D1Database, teamId: string, opts: OverwriteOpts, summary: OverwriteSummary): Promise<void> {
  const nowIso = opts.now.toISOString();

  const loanedIn = await db.prepare(
    "SELECT id, first_name, last_name, loan_from_team_id FROM players WHERE team_id = ? AND loan_from_team_id IS NOT NULL AND loan_from_team_id <> ?",
  ).bind(teamId, teamId).all<{ id: string; first_name: string; last_name: string; loan_from_team_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "hostující hráči AI klubu", e); return { results: [] as Array<{ id: string; first_name: string; last_name: string; loan_from_team_id: string }> }; });
  for (const p of loanedIn.results) {
    const ok = await db.batch([
      closeLoanContractStmt(db, p.id, nowIso, "loan_end"),
      returnLoanedPlayerStmt(db, p.id, p.loan_from_team_id),
    ]).then(() => true).catch((e) => { logger.warn({ module: M }, `návrat hostujícího hráče ${p.id}`, e); return false; });
    if (!ok) continue;
    summary.loansReturned++;
    await smsHuman(db, p.loan_from_team_id,
      `↩️ ${p.first_name} ${p.last_name} se vrátil z hostování. Klub ${opts.previousName} převzal nový trenér a hostování skončilo.`);
  }

  const loanedOut = await db.prepare(
    "SELECT id, first_name, last_name, team_id FROM players WHERE loan_from_team_id = ? AND team_id <> ?",
  ).bind(teamId, teamId).all<{ id: string; first_name: string; last_name: string; team_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "hráči AI klubu na hostování", e); return { results: [] as Array<{ id: string; first_name: string; last_name: string; team_id: string }> }; });
  for (const p of loanedOut.results) {
    const removed = await removePlayer(db, p.id, "released", { toFreeAgent: true, teamId: p.team_id })
      .catch((e) => { logger.warn({ module: M }, `uvolnění hráče AI klubu z hostování ${p.id}`, e); return null; });
    if (!removed?.ok) continue;
    await runStatement(db, "smlouva hráče z hostování", "DELETE FROM player_contracts WHERE player_id = ? AND team_id = ?", p.id, teamId);
    summary.loansReleased++;
    await smsHuman(db, p.team_id,
      `⚠️ ${p.first_name} ${p.last_name} u vás dál hostovat nebude. Klub ${opts.previousName}, kterému patřil, převzal nový trenér a hráč je teď mezi volnými hráči.`);
  }
}

/** Hráči, kteří AI klubu patří a jsou u něj (ne cizí hráči na hostování). */
const OWN_PLAYERS = "SELECT id FROM players WHERE team_id = ?1 AND loan_from_team_id IS NULL";

/** Smaže hráče AI klubu i se vším, co na ně ukazuje. Pořadí drží cizí klíče na players(id). */
async function deleteOwnPlayers(db: D1Database, teamId: string, nowIso: string): Promise<number> {
  const steps: Array<[string, string]> = [
    ["kapitán", `UPDATE teams SET captain_id = NULL WHERE captain_id IN (${OWN_PLAYERS})`],
    ["exekutor penalt", `UPDATE teams SET penalty_taker_id = NULL WHERE penalty_taker_id IN (${OWN_PLAYERS})`],
    ["exekutor standardek", `UPDATE teams SET freekick_taker_id = NULL WHERE freekick_taker_id IN (${OWN_PLAYERS})`],
    ["hráči nabídnutí k výměně",
      `UPDATE transfer_offers SET status = CASE WHEN status IN ('pending','countered') THEN 'withdrawn' ELSE status END, offered_player_id = NULL
        WHERE offered_player_id IN (${OWN_PLAYERS})`],
    ["nabídky na hráče",
      `UPDATE transfer_offers SET status = 'withdrawn', resolved_at = ?2
        WHERE status IN ('pending','countered')
          AND (player_id IN (${OWN_PLAYERS}) OR id IN (SELECT offer_id FROM transfer_offer_swap_players WHERE player_id IN (${OWN_PLAYERS})))`],
    ["inzeráty hráčů", `UPDATE transfer_listings SET status = 'withdrawn' WHERE status = 'active' AND player_id IN (${OWN_PLAYERS})`],
    ["procenta z přestupu hráčů", `UPDATE sell_on_clauses SET status = 'lapsed', resolved_at = ?2 WHERE status = 'active' AND player_id IN (${OWN_PLAYERS})`],
    ["vztahy", `DELETE FROM relationships WHERE player_a_id IN (${OWN_PLAYERS}) OR player_b_id IN (${OWN_PLAYERS})`],
    ["zranění", `DELETE FROM injuries WHERE player_id IN (${OWN_PLAYERS})`],
    ["sezónní statistiky", `DELETE FROM player_stats WHERE player_id IN (${OWN_PLAYERS})`],
    ["zápasové statistiky", `DELETE FROM match_player_stats WHERE player_id IN (${OWN_PLAYERS})`],
    ["tréninkový deník", `DELETE FROM training_log WHERE player_id IN (${OWN_PLAYERS})`],
    ["deník váhy", `DELETE FROM weight_log WHERE player_id IN (${OWN_PLAYERS})`],
    ["deník kondice", `DELETE FROM condition_log WHERE player_id IN (${OWN_PLAYERS})`],
    ["sledování hráčů", `DELETE FROM player_watchlist WHERE player_id IN (${OWN_PLAYERS})`],
    ["smlouvy hráčů", `DELETE FROM player_contracts WHERE player_id IN (${OWN_PLAYERS})`],
    ["hráč zápasu", `UPDATE matches SET mom_player_id = NULL WHERE mom_player_id IN (${OWN_PLAYERS})`],
    ["hráči nabídnutí k poptávkám", `DELETE FROM transfer_demand_pitches WHERE player_id IN (${OWN_PLAYERS})`],
    ["sliby hráčům", `DELETE FROM player_promises WHERE player_id IN (${OWN_PLAYERS})`],
  ];
  for (const [label, sql] of steps) {
    // ?2 jen tam, kde ho příkaz čte; nadbytečný parametr D1 odmítne, proto se váže podle potřeby.
    if (sql.includes("?2")) await runStatement(db, label, sql, teamId, nowIso);
    else await runStatement(db, label, sql, teamId);
  }
  const deleted = await db.prepare("DELETE FROM players WHERE team_id = ? AND loan_from_team_id IS NULL").bind(teamId).run()
    .catch((e) => { logger.error({ module: M, teamId }, "smazání hráčů přepsaného AI klubu", e); return null; });
  return deleted?.meta?.changes ?? 0;
}

/** Proč se přáteláky AI klubu ruší: do výzvy (`cancel_reason`) a do SMS lidskému soupeři. */
export interface FriendlyCancelTexts {
  /** Jméno AI klubu, jak ho zná soupeř. */
  clubName: string;
  /** Celá věta do `challenges.cancel_reason`. */
  reason: string;
  /** Důvod do SMS za dvojtečkou („klub převzal nový trenér“). */
  smsReason: string;
}

/**
 * Domluvené a čekající přáteláky AI klubu: zrušit, sázky vrátit, lidskému soupeři napsat.
 * Volá převzetí klubu i zavření čekající ligy (league/waiting-league.ts).
 */
export async function cancelAiClubFriendlies(db: D1Database, teamId: string, texts: FriendlyCancelTexts, now: Date): Promise<number> {
  const { reason } = texts;
  const opts = { previousName: texts.clubName };
  const nowIso = now.toISOString();
  const accepted = await db.prepare(
    `SELECT c.id, c.challenger_team_id, c.challenged_team_id, c.stake, c.stake_status, c.match_id
       FROM challenges c JOIN matches m ON m.id = c.match_id
      WHERE c.status = 'accepted' AND ?1 IN (c.challenger_team_id, c.challenged_team_id)
        AND m.status IN ('scheduled', 'lineups_open')`,
  ).bind(teamId).all<{ id: string; challenger_team_id: string; challenged_team_id: string; stake: number | null; stake_status: string | null; match_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "domluvené přáteláky AI klubu", e); return { results: [] as Array<{ id: string; challenger_team_id: string; challenged_team_id: string; stake: number | null; stake_status: string | null; match_id: string }> }; });

  let cancelled = 0;
  for (const ch of accepted.results) {
    const opponentId = ch.challenger_team_id === teamId ? ch.challenged_team_id : ch.challenger_team_id;
    // Složená sázka se vrátí jen soupeři. Podíl AI klubu by připadl novému majiteli týmu.
    if (ch.stake && ch.stake_status === "held") {
      const claimed = await db.prepare("UPDATE challenges SET stake_status = 'refunded' WHERE id = ? AND stake_status = 'held' RETURNING id")
        .bind(ch.id).first<{ id: string }>()
        .catch((e) => { logger.warn({ module: M }, `zabrání sázky přáteláku ${ch.id}`, e); return null; });
      if (claimed) {
        await recordTransaction(db, opponentId, "friendly_stake_payout", ch.stake,
          `Vrácená sázka, přátelák s ${opts.previousName} se nehrál`, nowIso, ch.id)
          .catch((e) => logger.warn({ module: M }, `vrácení sázky přáteláku ${ch.id}`, e));
      }
    }
    const ok = await db.batch([
      db.prepare(`UPDATE challenges SET status = 'expired', cancel_reason = ?, match_id = NULL, resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`)
        .bind(reason, ch.id),
      db.prepare("DELETE FROM lineups WHERE calendar_id = ?").bind(ch.match_id),
      db.prepare("DELETE FROM matches WHERE id = ? AND status IN ('scheduled', 'lineups_open')").bind(ch.match_id),
    ]).then(() => true).catch((e) => { logger.warn({ module: M }, `zrušení přáteláku ${ch.id}`, e); return false; });
    if (!ok) continue;
    cancelled++;
    await smsHuman(db, opponentId,
      `↩️ Přátelák s ${opts.previousName} se nehraje: ${texts.smsReason}.${ch.stake && ch.stake_status === "held" ? " Sázka se vrátila." : ""}`);
  }

  cancelled += await runStatement(db, "čekající výzvy",
    `UPDATE challenges SET status = 'expired', cancel_reason = ?, resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE status = 'pending' AND ? IN (challenger_team_id, challenged_team_id)`, reason, teamId);
  await runStatement(db, "nabídky termínů",
    "UPDATE friendly_offers SET status = 'withdrawn', resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE status = 'open' AND team_id = ?", teamId);
  return cancelled;
}

/**
 * Smaže všechno, co AI klubu patřilo, kromě místa v lize (řádek týmu, zápasy, tabulka, pohár).
 * Volá se při nové registraci PŘED přesunem nových hráčů a trenéra do týmu. Trenéra
 * AI klubu maže routa (smaže všechny trenéry týmu a připojí nového).
 */
export async function wipeAiClubForNewcomer(db: D1Database, teamId: string, opts: OverwriteOpts): Promise<OverwriteSummary> {
  const summary: OverwriteSummary = {
    playersDeleted: 0, loansReturned: 0, loansReleased: 0, staffReleased: 0, offersWithdrawn: 0, friendliesCancelled: 0,
  };
  const nowIso = opts.now.toISOString();

  // ── Hráči ──
  // Domluvené přestupy s pozdějším příchodem nejsou hostování: koho klub už prodal, odejde hned,
  // koho koupil a ještě nepřišel, zůstane prodávajícímu a peníze se vrátí (transfers/delayed-arrival.ts).
  const { cancelDelayedDeals, completeDelayedDeals } = await import("../transfers/delayed-arrival");
  await completeDelayedDeals({ DB: db }, teamId, opts.now)
    .catch((e) => logger.error({ module: M, teamId }, "odchod prodaných hráčů přepsaného klubu", e));
  await cancelDelayedDeals({ DB: db }, teamId, opts.now)
    .catch((e) => logger.error({ module: M, teamId }, "zrušení nákupů přepsaného klubu", e));
  await settleLoans(db, teamId, opts, summary);
  summary.playersDeleted = await deleteOwnPlayers(db, teamId, nowIso);

  // ── Odehrané zápasy AI klubu nový trenér „viděl“ ──
  // AI klub zápasy nikdy neotvírá, takže by novému trenérovi hned po registraci naskočil
  // zápasový den k zápasu, který neodehrál on (test 2026-10-28, pohár SK Čkyně).
  await markPlayedMatchesSeen(db, teamId, nowIso);

  // ── Přestupy: nikomu se nic nestrhne ani nepřipíše ──
  summary.offersWithdrawn = await runStatement(db, "rozjednané přestupy",
    `UPDATE transfer_offers SET status = 'withdrawn', resolved_at = ?
      WHERE status IN ('pending','countered') AND ? IN (from_team_id, to_team_id)`, nowIso, teamId);
  await runStatement(db, "příhozy", `UPDATE transfer_bids SET status = 'withdrawn'
      WHERE status = 'pending' AND (team_id = ? OR listing_id IN (SELECT id FROM transfer_listings WHERE team_id = ?))`, teamId, teamId);
  await runStatement(db, "inzeráty", "UPDATE transfer_listings SET status = 'withdrawn' WHERE status = 'active' AND team_id = ?", teamId);
  await runStatement(db, "poptávky", "UPDATE transfer_demands SET status = 'withdrawn' WHERE status = 'active' AND team_id = ?", teamId);
  // Místní hráči nabídnutí AI klubu (hospodský, starosta…) nový klub nezdědí.
  await runStatement(db, "nabídky místních hráčů", "UPDATE player_offers SET status = 'expired' WHERE status = 'pending' AND team_id = ?", teamId);
  await runStatement(db, "nabídnutí k poptávkám", "DELETE FROM transfer_demand_pitches WHERE team_id = ?", teamId);
  await runStatement(db, "splátky", `UPDATE transfer_installments SET status = 'settled', closed_at = ?
      WHERE status = 'active' AND ? IN (buyer_team_id, seller_team_id)`, nowIso, teamId);
  await runStatement(db, "procenta z přestupů", `UPDATE sell_on_clauses SET status = 'lapsed', resolved_at = ?
      WHERE status = 'active' AND ? IN (beneficiary_team_id, owner_team_id)`, nowIso, teamId);
  await runStatement(db, "události jednání s cizími kluby",
    "DELETE FROM ai_negotiation_events WHERE negotiation_id IN (SELECT id FROM ai_negotiations WHERE team_id = ?)", teamId);
  await runStatement(db, "jednání s cizími kluby", "DELETE FROM ai_negotiations WHERE team_id = ?", teamId);
  await runStatement(db, "sledovaní hráči", "DELETE FROM player_watchlist WHERE team_id = ?", teamId);

  // ── Přáteláky ──
  summary.friendliesCancelled = await cancelAiClubFriendlies(db, teamId, {
    clubName: opts.previousName, reason: `Klub ${opts.previousName} převzal nový trenér.`, smsReason: "klub převzal nový trenér",
  }, opts.now);

  // ── Zaměstnanci zpět do poolu, jejich úkoly končí bez vracení peněz ──
  await runStatement(db, "úkoly zaměstnanců", "DELETE FROM staff_tasks WHERE team_id = ?", teamId);
  await runStatement(db, "hlášení skautů", "DELETE FROM scout_reports WHERE team_id = ?", teamId);
  await runStatement(db, "úkoly skautů", "DELETE FROM scout_assignments WHERE team_id = ?", teamId);
  const listedUntil = new Date(opts.now.getTime() + STAFF_LISTED_WEEKS * 7 * 86_400_000).toISOString();
  summary.staffReleased = await runStatement(db, "zaměstnanci zpět do poolu",
    `UPDATE staff_members SET team_id = NULL, role = NULL, extra_role = NULL, hired_at = NULL, listed_until = ?,
            course_attribute = NULL, course_points = NULL, course_weeks_remaining = NULL, task_cooldown_until = NULL
      WHERE team_id = ?`, listedUntil, teamId);

  // ── Sponzoři: sliby a jednání dřív než smlouvy (cizí klíč sponsor_promises → sponsor_contracts) ──
  await runStatement(db, "sliby sponzorům",
    "DELETE FROM sponsor_promises WHERE team_id = ? OR contract_id IN (SELECT id FROM sponsor_contracts WHERE team_id = ?)", teamId, teamId);
  await runStatement(db, "jednání se sponzory", "DELETE FROM sponsor_negotiations WHERE team_id = ?", teamId);
  // sponsor_favor_log před sponsor_team_favor — deník popisuje změny náklonnosti.
  for (const table of ["sponsor_requests", "sponsor_owner_sms", "sponsor_favor_log", "sponsor_team_favor", "sponsor_invitations", "sponsor_pub_encounters", "sponsor_contracts"]) {
    await runStatement(db, table, `DELETE FROM ${table} WHERE team_id = ?`, teamId);
  }

  // ── Deník a nároky AI trenéra ──
  await runStatement(db, "deník AI trenéra", "DELETE FROM ai_coach_decisions WHERE team_id = ?", teamId);
  await runStatement(db, "nároky AI trenéra", "DELETE FROM ai_coach_claims WHERE team_id = ?", teamId);

  // ── Incidenty AI klubu (krádeže, škody, situace hráčů): nový klub je nezdědí ──
  // Id týmu zůstává, bez úklidu by nový trenér viděl otevřené případy hráčů, kteří už nejsou.
  // Svatby hráčů (weddings/) visí na situaci svatba_spoluhrace, mizí s ní.
  for (const table of ["club_incident_absences", "club_incident_knowledge", "club_incident_clues", "weddings", "club_incidents"]) {
    await runStatement(db, table, `DELETE FROM ${table} WHERE team_id = ?`, teamId);
  }

  // ── Stadion, vybavení, sestavy: nový klub začíná od nuly ──
  await runStatement(db, "inzeráty vybavení",
    "UPDATE equipment_listings SET status = 'withdrawn', resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE status = 'active' AND team_id = ?", teamId);
  for (const table of ["equipment", "stadium_extensions", "stadium_damage", "stadiums", "lineup_presets"]) {
    await runStatement(db, table, `DELETE FROM ${table} WHERE team_id = ?`, teamId);
  }
  await runStatement(db, "vybavení U21", "DELETE FROM equipment WHERE team_id IN (SELECT id FROM teams WHERE parent_team_id = ?)", teamId);
  // Odehrané sestavy drží zápasy (cizí klíč), ty zůstávají. Čekající sestavy s hráči AI pryč.
  await runStatement(db, "sestavy",
    `DELETE FROM lineups WHERE team_id = ?
        AND id NOT IN (SELECT home_lineup_id FROM matches WHERE home_lineup_id IS NOT NULL)
        AND id NOT IN (SELECT away_lineup_id FROM matches WHERE away_lineup_id IS NOT NULL)`, teamId);
  // Přání předchůdce k sestavě U21: rezerva přechází na nového trenéra i s kádrem.
  await runStatement(db, "přání k sestavě U21",
    "DELETE FROM u21_lineup_rules WHERE team_id IN (SELECT id FROM teams WHERE parent_team_id = ?)", teamId);
  await runStatement(db, "rozvrh trenéra U21",
    "DELETE FROM u21_coach_weeks WHERE team_id IN (SELECT id FROM teams WHERE parent_team_id = ?)", teamId);
  // Kluci z rezervy zůstávají. Co chtěli po předchůdci a proč trucují, za to nový trenér nemůže (multiplayer/wants-first-team.ts).
  await runStatement(db, "přání a truc hráčů z U21",
    `UPDATE players SET life_context = json_remove(life_context, '$.firstTeamPlea', '$.leftOutSulk')
      WHERE team_id IN (SELECT id FROM teams WHERE parent_team_id = ?)`, teamId);
  await runStatement(db, "kampaně fanoušků", `UPDATE fan_campaigns SET status = 'vyresena', updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
      WHERE team_id = ? AND status IN ('sbira','splnena')`, teamId);

  // ── Telefon, notifikace a zařízení: u převzatého lidského klubu patřily bývalému vlastníkovi ──
  await runStatement(db, "odložené zprávy hráčů", "DELETE FROM player_follow_ups WHERE team_id = ?", teamId);
  // Pouť a ples visí na smazaném vlákně a drží volbu předchůdce. Bez řádku a bez kroku pozvánky pošle ples novou.
  await runStatement(db, "okresní akce", "DELETE FROM district_event_teams WHERE team_id = ?", teamId);
  await runStatement(db, "pozvánky na ples", "DELETE FROM district_event_steps WHERE step = 'invite:' || ?", teamId);
  await runStatement(db, "zprávy", "DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE team_id = ?)", teamId);
  for (const table of ["conversations", "notifications", "push_subscriptions", "notification_preferences", "player_promises", "coach_commitments"]) {
    await runStatement(db, table, `DELETE FROM ${table} WHERE team_id = ?`, teamId);
  }

  // ── Trenér, peníze, nastavení ──
  await runStatement(db, "deník vlastností trenéra", "DELETE FROM manager_attr_log WHERE team_id = ?", teamId);
  await runStatement(db, "trenérské kurzy", "DELETE FROM coach_exam_attempts WHERE team_id = ?", teamId);
  await runStatement(db, "trenérské kurzy", "DELETE FROM coach_courses WHERE team_id = ?", teamId);
  await runStatement(db, "půjčky", "UPDATE cash_loans SET status = 'defaulted' WHERE status = 'active' AND team_id = ?", teamId);
  await runStatement(db, "transakce", "DELETE FROM transactions WHERE team_id = ?", teamId);
  await runStatement(db, "příznak AI klubu",
    `UPDATE teams SET ai_since = NULL, ai_former_user_id = NULL, sleeve_sponsor_id = NULL,
            captain_id = NULL, penalty_taker_id = NULL, freekick_taker_id = NULL
      WHERE id = ?`, teamId);
  await runStatement(db, "nastavení klubu",
    `UPDATE teams SET training_type = 'conditioning', training_approach = 'balanced', training_sessions = 2,
            training_plan = NULL, last_training_at = NULL, last_training_result = NULL,
            training_attendance = '{}', formation_familiarity = '{}', tactic_familiarity = '{}',
            youth_investment = 'none', youth_paid_base = 0, youth_paid_weeks = 0,
            academy_upkeep = 0, academy_coach_type = NULL, academy_coach_player_id = NULL, academy_coach_name = NULL,
            academy_coach_prospect_id = NULL, academy_founded_season = NULL, academy_recruit_day_season = NULL, academy_recruit_day_on = NULL, academy_open_day_season = NULL
      WHERE id = ?`, teamId);
  // Akademie AI klubu: nový majitel si ji založí sám (kluci končí, lákání a nabídky z žáků propadají)
  await runStatement(db, "žáci", "UPDATE youth_prospects SET status = 'quit', next_offer_on = NULL WHERE team_id = ? AND status IN ('active', 'leaving')", teamId);
  await runStatement(db, "lákání žáků", "UPDATE youth_poach SET status = 'failed' WHERE status = 'active' AND (from_team_id = ? OR to_team_id = ?)", teamId, teamId);
  // Zvlášť: sloupec training_days je na produkci (přidaný ručně), v migracích chybí.
  await runStatement(db, "tréninkové dny", "UPDATE teams SET training_days = NULL WHERE id = ?", teamId);

  logger.info({ module: M, teamId }, `AI klub přepsán: ${JSON.stringify(summary)}`);
  return summary;
}
