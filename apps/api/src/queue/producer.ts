/**
 * Producent zpráv pro zápasový tick.
 *
 * Cron už nic nezpracovává — jen zjistí, co je potřeba udělat, a rozešle zprávy.
 * Je to pár D1 dotazů, takže doběhne nezávisle na počtu lig.
 */

import type { Bindings } from "../index";
import type { MatchQueueMessage, ReportQueueMessage } from "./messages";
import { findLeaguesWithDueRound, findLeaguesWithOpenAgenda } from "../season/league-round";
import { logger } from "../lib/logger";
import type { MatchTickScope } from "../lib/match-tick-schedule";

/** sendBatch bere najednou nejvýš 100 zpráv. */
const MAX_BATCH = 100;

/** O kolik později než kola mužů jde v 18:00 do fronty kolo U21, které v 17:00 nevyšlo. */
export const U21_ROUND_DELAY_SECONDS = 8 * 60;
/** Údržba lig (celebrity, AI inzeráty) se zařadí až po kolech. */
export const MAINTENANCE_DELAY_SECONDS = 15 * 60;

async function sendChunked<T>(queue: Queue<T>, bodies: T[], label: string, delaySeconds?: number): Promise<number> {
  let sent = 0;
  for (let i = 0; i < bodies.length; i += MAX_BATCH) {
    const chunk = bodies.slice(i, i + MAX_BATCH).map((body) => (delaySeconds ? { body, delaySeconds } : { body }));
    try {
      await queue.sendBatch(chunk);
      sent += chunk.length;
    } catch (e) {
      logger.error({ module: "queue-producer" }, `sendBatch ${label} selhal (${chunk.length} zpráv)`, e);
    }
  }
  return sent;
}

export interface EnqueueResult {
  rounds: number;
  maintenance: number;
  leagues: string[];
}

/**
 * Zařadí zápasový tick: jedna zpráva na ligu se splatným kolem + jedna údržbová
 * zpráva na každou ligu s lidským týmem. V 17:00 (`scope: "u21"`) jen ligy U21 a žádnou údržbu.
 */
export async function enqueueMatchTick(
  env: Bindings, options: { retryOnly?: boolean; scope?: MatchTickScope } = {},
): Promise<EnqueueResult> {
  const queue = env.MATCH_QUEUE;
  if (!queue) {
    logger.error({ module: "queue-producer" }, "MATCH_QUEUE binding chybí, nic nezařazeno");
    return { rounds: 0, maintenance: 0, leagues: [] };
  }

  const enqueuedAt = new Date().toISOString();
  let due = await findLeaguesWithDueRound(env.DB);
  if (options.scope === "u21") due = due.filter((d) => d.isU21);
  if (options.retryOnly) {
    // Pojistný tick: jen ligy, jejichž splatné kolo je pořád 'scheduled' (první tick ho
    // nezařadil nebo se zpráva ztratila). Zamčená a odehraná kola nechává být.
    const pending = await leaguesWithUnlockedDueRound(env.DB, due.map((d) => d.gameDate));
    due = due.filter((d) => pending.has(d.leagueId));
    const rounds = await sendChunked(queue, due.map((d): MatchQueueMessage => ({
      kind: "league_round", leagueId: d.leagueId, gameDate: d.gameDate, enqueuedAt,
    })), "league_round_retry");
    logger.info({ module: "queue-producer" }, `pojistný zápasový tick: ${rounds} kol znovu zařazeno`);
    return { rounds, maintenance: 0, leagues: due.map((d) => d.leagueId) };
  }

  const toMessage = (d: { leagueId: string; gameDate: string }): MatchQueueMessage => ({
    kind: "league_round", leagueId: d.leagueId, gameDate: d.gameDate, enqueuedAt,
  });
  if (options.scope === "u21") {
    const rounds = await sendChunked(queue, due.map(toMessage), "league_round_u21");
    logger.info({ module: "queue-producer" }, `zápasový tick U21 zařazen: ${rounds} kol`);
    return { rounds, maintenance: 0, leagues: due.map((d) => d.leagueId) };
  }

  // U21 hrála v 17:00, sem patří jen kolo, které nikdo nezamkl (výpadek cronu, ztracená zpráva).
  // Mužské soutěže první, U21 až po nich: 2026-11-09 dostala U21 III. třídy slot dřív
  // a spadla spolu s Prachaticemi a ČB, zatímco Praha čekala. U21 dorazí o pár minut
  // později, kdy už mají áčka zápasy za sebou a instance volnější paměť.
  const lateU21 = due.filter((d) => d.isU21);
  if (lateU21.length > 0) {
    const pending = await leaguesWithUnlockedDueRound(env.DB, lateU21.map((d) => d.gameDate));
    due = due.filter((d) => !d.isU21 || pending.has(d.leagueId));
  }
  const rounds = await sendChunked(queue, due.filter((d) => !d.isU21).map(toMessage), "league_round")
    + await sendChunked(queue, due.filter((d) => d.isU21).map(toMessage), "league_round_u21", U21_ROUND_DELAY_SECONDS);

  // Údržba (celebrity, AI inzeráty) běží pro ligy s lidským týmem nezávisle na tom,
  // jestli se dnes hraje — stejně jako to dělaly původní globální smyčky v index.ts.
  const humanLeagues = await env.DB.prepare(
    "SELECT DISTINCT t.league_id AS league_id, MAX(t.game_date) AS game_date FROM teams t WHERE t.user_id != 'ai' AND t.league_id IS NOT NULL GROUP BY t.league_id",
  )
    .all<{ league_id: string; game_date: string | null }>()
    .catch((e) => {
      logger.error({ module: "queue-producer" }, "fetch human leagues failed", e);
      return { results: [] as Array<{ league_id: string; game_date: string | null }> };
    });

  const maintenanceMessages: MatchQueueMessage[] = humanLeagues.results.map((r) => ({
    kind: "league_maintenance",
    leagueId: r.league_id,
    gameDate: r.game_date ?? "",
    enqueuedAt,
  }));
  // Údržba až po kolech: dávka 16 zpráv v 18:05 přišla do instance s běžícími koly
  // a ta spadla (2026-11-09). Celebrity a AI inzeráty počkají čtvrt hodiny.
  const maintenance = await sendChunked(queue, maintenanceMessages, "league_maintenance", MAINTENANCE_DELAY_SECONDS);

  logger.info(
    { module: "queue-producer" },
    `zápasový tick zařazen: ${rounds} kol, ${maintenance} údržeb (${due.length} lig se splatným kolem)`,
  );
  return { rounds, maintenance, leagues: due.map((d) => d.leagueId) };
}

/** Ligy, které mají v aktuální sezóně splatné kolo, které ještě nikdo nezamkl. */
async function leaguesWithUnlockedDueRound(db: D1Database, gameDates: string[]): Promise<Set<string>> {
  if (gameDates.length === 0) return new Set();
  const dayEnd = new Date(gameDates.reduce((a, b) => (a > b ? a : b)));
  dayEnd.setUTCHours(23, 59, 59, 999);
  const rows = await db.prepare(
    `SELECT DISTINCT sc.league_id AS league_id FROM season_calendar sc
      WHERE sc.status = 'scheduled' AND sc.scheduled_at <= ?
        AND sc.season_number = (SELECT MAX(season_number) FROM season_calendar x WHERE x.league_id = sc.league_id)`,
  ).bind(dayEnd.toISOString()).all<{ league_id: string }>()
    .catch((e) => {
      logger.error({ module: "queue-producer" }, "ligy s nezamčeným kolem", e);
      return { results: [] as Array<{ league_id: string }> };
    });
  return new Set(rows.results.map((r) => r.league_id));
}

/**
 * Zaseklá kola (zamčená, bez pulsu) pošle znovu do fronty: každé dostane vlastní
 * invokaci, která ho převezme (claimStaleRound) a dohraje i s agendou. Dřív pojistka
 * dohrála v cronu jediné kolo a jen zápasy; 2026-11-09 spadla tři kola naráz.
 */
export async function enqueueStuckRounds(env: Bindings, staleMinutes: number): Promise<number> {
  const queue = env.MATCH_QUEUE;
  if (!queue) return 0;
  const cutoff = new Date(Date.now() - staleMinutes * 60_000).toISOString();
  const rows = await env.DB.prepare(
    `SELECT sc.league_id AS league_id, MAX(t.game_date) AS game_date
       FROM season_calendar sc JOIN teams t ON t.league_id = sc.league_id AND t.game_date IS NOT NULL
      WHERE sc.status = 'lineup_locked' AND (sc.locked_at IS NULL OR sc.locked_at <= ?)
      GROUP BY sc.league_id`,
  ).bind(cutoff).all<{ league_id: string; game_date: string | null }>()
    .catch((e) => {
      logger.error({ module: "queue-producer" }, "hledání zaseklých kol", e);
      return { results: [] as Array<{ league_id: string; game_date: string | null }> };
    });
  const enqueuedAt = new Date().toISOString();
  const messages = rows.results.filter((r) => !!r.game_date).map((r): MatchQueueMessage => ({
    kind: "league_round", leagueId: r.league_id, gameDate: r.game_date as string, enqueuedAt,
  }));
  const sent = await sendChunked(queue, messages, "league_round_stuck");
  if (sent > 0) logger.warn({ module: "queue-producer" }, `zaseklá kola zpět do fronty: ${sent}`);
  return sent;
}

/** Odehraná kola s nedokončenou agendou (běh spadl před Zpravodajem) pošle znovu do fronty. */
export async function enqueueOpenAgendas(env: Bindings): Promise<number> {
  const queue = env.MATCH_QUEUE;
  if (!queue) return 0;
  const enqueuedAt = new Date().toISOString();
  const open = await findLeaguesWithOpenAgenda(env);
  const sent = await sendChunked(queue, open.map((r): MatchQueueMessage => ({
    kind: "league_round", leagueId: r.leagueId, gameDate: r.gameDate, enqueuedAt,
  })), "league_round_agenda");
  if (sent > 0) logger.warn({ module: "queue-producer" }, `kola s nedokončenou agendou zpět do fronty: ${sent}`);
  return sent;
}

/**
 * Zařadí per-team zpracování herního dne — jedna zpráva na ligu.
 *
 * Týmy bez ligy se zpracují rovnou tady: je jich pár a nedá se pro ně sestavit
 * rozumný klíč zprávy. Kdyby jich přibylo, ukáže to log níž.
 */
export async function enqueueTeamDays(
  env: Bindings,
  gameDate: string,
  teams: Array<Record<string, unknown>>,
): Promise<{ leagues: number; looseTeams: number }> {
  const queue = env.MATCH_QUEUE;
  if (!queue) {
    logger.error({ module: "queue-producer" }, "MATCH_QUEUE binding chybí, denní tick nezařazen");
    return { leagues: 0, looseTeams: 0 };
  }

  const leagueIds = new Set<string>();
  const loose: Array<Record<string, unknown>> = [];
  for (const team of teams) {
    const leagueId = team.league_id as string | null;
    if (leagueId) leagueIds.add(leagueId);
    else loose.push(team);
  }

  const enqueuedAt = new Date().toISOString();
  const messages: MatchQueueMessage[] = [...leagueIds].map((leagueId) => ({
    kind: "league_day",
    leagueId,
    gameDate,
    enqueuedAt,
  }));
  const sent = await sendChunked(queue, messages, "league_day");

  if (loose.length > 0) {
    if (loose.length > 50) {
      logger.warn(
        { module: "queue-producer" },
        `${loose.length} týmů bez ligy se zpracovává v jedné invokaci, zvážit vlastní typ zprávy`,
      );
    }
    const { processTeamDay } = await import("../season/team-day");
    for (const team of loose) {
      await processTeamDay(env, team, gameDate, { claim: true }).catch((e) =>
        logger.error({ module: "queue-producer" }, `tým bez ligy ${String(team.id)} selhal`, e),
      );
    }
  }

  return { leagues: sent, looseTeams: loose.length };
}

/**
 * Zařadí předzápasové články (matchday preview) — dřív sériová smyčka s jedním
 * voláním Gemini na ligu v jedné invokaci (index.ts).
 */
export async function enqueueMatchdayPreviews(env: Bindings): Promise<number> {
  const queue = env.REPORTS_QUEUE;
  if (!queue) {
    logger.error({ module: "queue-producer" }, "REPORTS_QUEUE binding chybí, preview nezařazeno");
    return 0;
  }
  // Konzument si providera stejně ověřuje sám (`aiCtxOrSkip`), tady jde jen
  // o to nezaplnit frontu prací, kterou nikdo nezpracuje. Rozhoduje přepínač,
  // ne gemini klíč: přes Workers AI se článek napíše i bez něj.
  const { isAiEnabled } = await import("../lib/ai-provider");
  if (!(await isAiEnabled(env))) {
    logger.warn({ module: "queue-producer" }, "skip matchday preview, generování textu je vypnuté");
    return 0;
  }

  const enqueuedAt = new Date().toISOString();
  const { PREVIEW_LEAGUES_SQL } = await import("../news/matchday-preview");
  const leagues = await env.DB.prepare(PREVIEW_LEAGUES_SQL).all<{ league_id: string; game_date: string }>();

  const messages: ReportQueueMessage[] = [];
  for (const lg of leagues.results) {
    if (!lg.league_id || !lg.game_date) continue;
    const gd = new Date(lg.game_date);
    const dayStart = new Date(gd);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(gd);
    dayEnd.setUTCHours(23, 59, 59, 999);
    const todayCal = await env.DB.prepare(
      "SELECT id FROM season_calendar WHERE league_id = ? AND status = 'scheduled' AND scheduled_at BETWEEN ? AND ? LIMIT 1",
    )
      .bind(lg.league_id, dayStart.toISOString(), dayEnd.toISOString())
      .first<{ id: string }>()
      .catch((e) => {
        logger.warn({ module: "queue-producer" }, `preview cal lookup ${lg.league_id}`, e);
        return null;
      });
    if (!todayCal) continue;
    messages.push({ kind: "matchday_preview", leagueId: lg.league_id, calendarId: todayCal.id, enqueuedAt });
  }

  const sent = await sendChunked(queue, messages, "matchday_preview");
  logger.info({ module: "queue-producer" }, `matchday preview zařazeno: ${sent} článků`);
  return sent;
}
