/**
 * Zpracování JEDNOHO kola JEDNÉ ligy.
 *
 * Vytaženo z index.ts (match tick), aby tutéž práci dělaly všechny tři cesty:
 *   1. cron — stará smyčka přes ligy (režim "loop")
 *   2. HTTP endpoint /api/game/run-matches?leagueId=
 *   3. konzumer fronty MATCH_QUEUE (režim "queue")
 *
 * Díky tomu je ruční test na testingu bit po bitu totéž co produkční fronta.
 * Viz docs/analyza-fronty-2026-08-16.md.
 */

import type { Bindings } from "../index";
import type { StandingEntry } from "../stats/standings";
import type { MatchQueueMessage, ReportQueueMessage, RoundHandover } from "../queue/messages";
import { logger } from "../lib/logger";
import { clearMeLeagueCache } from "../lib/me-league-cache";
import { typZraneniZPopisu, zavaznostZeDnu } from "../injuries/injury-types";
import { injuryPronenessOf } from "../injuries/proneness";
import { isBodyType } from "../generators/physicals";

/** Truc hráče, který mezi koly prohlásí, že přemýšlí o odchodu. */
const WANTS_TO_LEAVE_UNREST = 55;

export type LeagueRoundStatus =
  /** Kolo odsimulováno. */
  | "done"
  /** Odehrán jeden zápas, zbytek kola hraje další zpráva. */
  | "partial"
  /** Jiný trigger už drží lock — typicky duplicitní doručení zprávy. */
  | "skipped"
  /** Liga dnes žádné kolo nemá. */
  | "no-round"
  /** Zpráva je zastaralá — herní den se mezitím posunul. */
  | "stale"
  /** Kolo je rozehrané a má puls: pořád ho někdo hraje, zkusit znovu za chvíli. */
  | "busy";

export interface LeagueRoundResult {
  status: LeagueRoundStatus;
  leagueId: string;
  calendarId?: string;
  matches: number;
  /** Doba běhu v ms — podklad pro důkaz, že zátěž na ligu je konstantní. */
  durationMs: number;
  /** Počet D1 dotazů — totéž. */
  queries: number;
  /** Rozpad na fáze — kde se těch ~2000 dotazů na kolo reálně utratí. */
  phases: PhaseMark[];
  /** Nejčastější dotazy — který příkaz se opakuje stokrát. */
  topQueries: Array<{ sql: string; count: number }>;
}

export interface PhaseMark {
  name: string;
  ms: number;
  queries: number;
}

/**
 * Měří dobu a počet dotazů mezi značkami. Existuje proto, že celkové číslo
 * (2000 dotazů / kolo) říká, že je to moc, ale ne kde. Bez rozpadu by se
 * optimalizovalo poslepu.
 */
function makeProfiler(counter: { n: number }) {
  const marks: PhaseMark[] = [];
  let lastMs = Date.now();
  let lastQueries = 0;
  return {
    marks,
    mark(name: string): void {
      const now = Date.now();
      marks.push({ name, ms: now - lastMs, queries: counter.n - lastQueries });
      lastMs = now;
      lastQueries = counter.n;
    },
  };
}

export interface LeagueRoundOpts {
  /**
   * Herní datum v okamžiku zařazení zprávy. Když se mezitím posunul den,
   * kolo se NEODSIMULUJE (vrátí "stale"). Chrání před zaseknutou frontou,
   * která by dohnala kolo proti špatnému datu. Riziko 4.2 v analýze.
   */
  expectedGameDate?: string;
  /**
   * Kam poslat AI články. Když chybí, použije se ctx.waitUntil (stará cesta).
   * Ve frontě mají články vlastní rozpočet i retry, takže pád Gemini neohrozí zápas.
   */
  reportsQueue?: Queue<ReportQueueMessage>;
  /**
   * Fronta kol: běh odehraje jediný zápas a kolo předá další zprávě, takže utnutý běh vezme
   * nanejvýš jeden zápas. Bez ní (smyčka, ruční endpointy) se kolo hraje celé najednou.
   */
  matchQueue?: Queue<MatchQueueMessage>;
  /** Předané rozehrané kolo (viz matchQueue). */
  resume?: RoundHandover;
  /** Pro starou cestu — waitUntil na AI články. */
  ctx?: ExecutionContext;
}

/**
 * Obalí D1 a počítá `prepare()` volání. Slouží jen k měření — bez něj není
 * jak doložit, že zpracování jedné ligy nezávisí na počtu lig (test T6).
 */
function countingDb(db: D1Database, counter: { n: number; hist: Map<string, number> }): D1Database {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (query: string) => {
          counter.n++;
          // Histogram podle normalizovaného tvaru dotazu — ukáže, který příkaz
          // se opakuje stokrát. Bez toho se dá jen hádat, kde se dotazy utrácí.
          const key = query.replace(/\s+/g, " ").trim().slice(0, 70);
          counter.hist.set(key, (counter.hist.get(key) ?? 0) + 1);
          return target.prepare(query);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1Database;
}

/** Herní datum ligy = max(game_date) jejích týmů (stejně jako to počítal cron). */
export async function readLeagueGameDate(db: D1Database, leagueId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT MAX(game_date) AS game_date FROM teams WHERE league_id = ? AND game_date IS NOT NULL")
    .bind(leagueId)
    .first<{ game_date: string | null }>()
    .catch((e) => {
      logger.warn({ module: "league-round" }, `read game_date for league ${leagueId}`, e);
      return null;
    });
  return row?.game_date ?? null;
}

/**
 * Ligy, které mají dnes naplánované kolo. Používá producent fronty i stará smyčka.
 *
 * Žádná liga se nevylučuje. Stará smyčka (režim "loop") dřív natvrdo vynechávala České
 * Budějovice, protože 6 lig v jedné invokaci přeteklo limit workeru; od spuštění ligy ČB
 * (2026-10-25) se ČB hraje v obou režimech. Produkce jede frontou, kde má každá liga
 * vlastní invokaci.
 */
export async function findLeaguesWithDueRound(
  db: D1Database,
): Promise<Array<{ leagueId: string; gameDate: string; isU21: boolean }>> {
  const rows = await db.prepare(
    `SELECT t.league_id AS league_id, MAX(t.game_date) AS max_game_date, MAX(l.league_type = 'u21') AS is_u21
       FROM teams t JOIN leagues l ON t.league_id = l.id
      WHERE t.league_id IS NOT NULL AND t.game_date IS NOT NULL
      GROUP BY t.league_id`,
  ).all<{
    league_id: string | null;
    max_game_date: string | null;
    is_u21: number | null;
  }>();

  const out: Array<{ leagueId: string; gameDate: string; isU21: boolean }> = [];
  for (const row of rows.results) {
    if (!row.league_id || !row.max_game_date) continue;
    out.push({ leagueId: row.league_id, gameDate: row.max_game_date, isU21: row.is_u21 === 1 });
  }
  // Mužské soutěže první (viz enqueueMatchTick).
  return out.sort((a, b) => Number(a.isU21) - Number(b.isU21));
}

/**
 * Odsimuluje nejbližší splatné kolo dané ligy včetně veškeré návazné agendy
 * (zpravodaj, notifikace, události mezi koly, ad-hoc události, úklid).
 *
 * IDEMPOTENTNÍ: kolo se zamyká atomickým UPDATE `WHERE status = 'scheduled'`.
 * Druhé (duplicitní) doručení dostane changes === 0 a skončí jako "skipped".
 */
export async function processLeagueRound(
  env: Bindings,
  leagueId: string,
  opts: LeagueRoundOpts = {},
): Promise<LeagueRoundResult> {
  const startedAt = Date.now();
  const counter = { n: 0, hist: new Map<string, number>() };
  const db = countingDb(env.DB, counter);

  const prof = makeProfiler(counter);
  const done = (status: LeagueRoundStatus, matches: number, calendarId?: string): LeagueRoundResult => ({
    status,
    leagueId,
    calendarId,
    matches,
    durationMs: Date.now() - startedAt,
    queries: counter.n,
    phases: prof.marks,
    topQueries: [...counter.hist.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([sql, count]) => ({ sql, count })),
  });

  const gameDate = await readLeagueGameDate(db, leagueId);
  if (!gameDate) return done("no-round", 0);

  // Zastaralá zpráva — herní den se posunul, než se konzumer dostal ke slovu.
  if (opts.expectedGameDate && opts.expectedGameDate !== gameDate) {
    logger.warn(
      { module: "league-round" },
      `stale zpráva pro ligu ${leagueId}: zařazeno pro ${opts.expectedGameDate}, teď je ${gameDate}, zahazuji`,
    );
    return done("stale", 0);
  }

  const dayEnd = new Date(gameDate);
  dayEnd.setUTCHours(23, 59, 59, 999);

  // Přesně JEDNO kolo na invokaci a jen z AKTUÁLNÍ sezóny — staré neodehrané
  // zápasy z minulých sezón se nikdy nepálí.
  // Předané kolo jde přednostně a jiné se místo něj nezačne, ani když zpráva přijde dvakrát.
  const handed = opts.resume ? await claimHandedRound(db, leagueId, opts.resume.pulse) : null;
  const matchCal = opts.resume ? null : await db
    .prepare(
      "SELECT id FROM season_calendar WHERE league_id = ? AND scheduled_at <= ? AND status = 'scheduled' AND season_number = (SELECT MAX(season_number) FROM season_calendar WHERE league_id = ?) ORDER BY scheduled_at ASC LIMIT 1",
    )
    .bind(leagueId, dayEnd.toISOString(), leagueId)
    .first<{ id: string }>();

  let calendarId: string;
  if (handed) {
    calendarId = handed;
  } else if (matchCal) {
    calendarId = matchCal.id;
    // ── Atomický lock ──
    // Zabrání souběžnému cronu / endpointu / duplicitní zprávě zpracovat stejné kolo
    // a tím zdvojit finance (concession, vstupné, prémie) — viz incident 2026-04.
    // locked_at říká recovery, jestli kolo pořád někdo hraje (viz recoverStuckRounds).
    const lockResult = await db
      .prepare("UPDATE season_calendar SET status = 'lineup_locked', locked_at = ? WHERE id = ? AND status = 'scheduled'")
      .bind(new Date().toISOString(), calendarId)
      .run();
    if (lockResult.meta.changes === 0) {
      logger.info({ module: "league-round" }, `skip ${calendarId}: jiný trigger už drží lock`);
      return done("skipped", 0, calendarId);
    }
  } else {
    // Kolo spadlo uprostřed (2026-11-09: běh zmizel po 5 ze 7 zápasů) a fronta
    // zprávu doručila znovu. Dřív tu skončila s „no-round“ a kolo viselo do
    // pojistky v 16:20/17:20. Teď ho převezme, když už nemá puls.
    const resumed = await claimStaleRound(db, leagueId, dayEnd.toISOString());
    if (resumed === "busy") return done("busy", 0);
    if (!resumed) {
      // Zápasy dnešního kola jsou odehrané, ale běh mohl spadnout až v agendě po kole
      // (oznámení, články, události mezi koly). Opakovaná zpráva ji doběhne.
      const unfinished = await findRoundWithOpenAgenda(env, db, leagueId, gameDate);
      if (!unfinished) return done("no-round", 0);
      const finished = await finishRecoveredRound(env, unfinished);
      if (finished.reason === AGENDA_BUSY) return done("busy", 0, unfinished);
      return done(finished.ok ? "done" : "no-round", finished.matches ?? 0, unfinished);
    }
    calendarId = resumed;
    logger.warn({ module: "league-round" }, `liga ${leagueId}: dohrávám rozehrané kolo ${calendarId} (běh spadl)`);
  }

  prof.mark("lock");

  const standingsBefore = await loadStandingsBeforeRound(env, db, leagueId, calendarId, !!matchCal);

  await db
    .prepare("UPDATE matches SET status = 'lineups_open' WHERE calendar_id = ? AND status = 'scheduled'")
    .bind(calendarId)
    .run();

  prof.mark("tabulka");

  const { playRoundMatches, closePlayedRound, countRoundMatches } = await import("../multiplayer/match-runner");
  let results: RoundMatchResult[] = [];
  if (opts.matchQueue) {
    const failed = opts.resume?.failed ?? [];
    const matchId = await findNextRoundMatch(db, calendarId, failed);
    if (matchId) {
      const pulse = await roundPulse(db, calendarId);
      results = await playRoundMatches(db, calendarId, { matchId });
      await clearMeLeagueCache(env, leagueId);
      prof.mark("simulace");
      await handOverRound(db, opts.matchQueue, {
        leagueId, calendarId, gameDate, pulse,
        failed: results.length > 0 ? failed : [...failed, matchId],
      });
      return done("partial", results.length, calendarId);
    }
  } else {
    results = await playRoundMatches(db, calendarId);
    await clearMeLeagueCache(env, leagueId);
  }
  await closePlayedRound(db, calendarId, env.GEMINI_API_KEY, !!handed || results.length > 0);
  // locked_at od teď slouží jako puls agendy po kole (viz claimRoundAgenda).
  await db.prepare("UPDATE season_calendar SET status = 'simulated', locked_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), calendarId).run();
  const unplayed = await countRoundMatches(db, calendarId, "unplayed");
  if (unplayed > 0) {
    logger.error({ module: "league-round" }, `kolo ${calendarId}: ${unplayed} zápasů zůstalo neodehraných, dohraje je replayUnplayedMatches`);
  }

  prof.mark("simulace");

  const isU21Round = await isU21League(db, leagueId);
  const calRow = await db.prepare("SELECT game_week FROM season_calendar WHERE id = ?").bind(calendarId).first<{ game_week: number }>();
  const agendaMatches = await runRoundAgenda(env, db, {
    leagueId, calendarId, gameWeek: calRow?.game_week ?? 0, isU21: isU21Round, standingsBefore, opts,
    mark: (name) => prof.mark(name),
  });

  // Počet zápasů kola, ne jen těch z tohoto běhu: převzaté kolo má část odehranou dřív.
  const result = done("done", Math.max(results.length, agendaMatches), calendarId);
  logger.info(
    { module: "league-round" },
    `liga ${leagueId}: ${result.matches} zápasů, ${result.queries} dotazů, ${result.durationMs} ms | ` +
      result.phases.map((p) => `${p.name}=${p.queries}q/${p.ms}ms`).join(" "),
  );
  return result;
}

/**
 * Tabulka před kolem pro reportéra. Uloží ji běh, který kolo začíná (`fresh`), protože článek
 * zařazuje až poslední běh. Když chybí, vrátí null: tabulka rozehraného kola by byla zavádějící.
 */
export async function loadStandingsBeforeRound(
  env: Bindings, db: D1Database, leagueId: string, calendarId: string, fresh: boolean,
): Promise<StandingEntry[] | null> {
  const key = `round-standings:${calendarId}`;
  if (!fresh) {
    return (await env.CACHE_KV?.get(key, "json")
      .catch((e) => { logger.warn({ module: "league-round" }, `tabulka před kolem ${calendarId}`, e); return null; }) ?? null) as StandingEntry[] | null;
  }
  const { calculateStandings } = await import("../stats/standings");
  const standings = await calculateStandings(db, leagueId);
  await env.CACHE_KV?.put(key, JSON.stringify(standings), { expirationTtl: 60 * 60 * 24 * 3 })
    .catch((e) => logger.warn({ module: "league-round" }, `uložení tabulky před kolem ${calendarId}`, e));
  return standings;
}

/** První neodehraný zápas kola, který ještě nespadl na chybě. */
async function findNextRoundMatch(db: D1Database, calendarId: string, failed: string[]): Promise<string | null> {
  const rows = await db.prepare("SELECT id FROM matches WHERE calendar_id = ? AND status = 'lineups_open' ORDER BY id")
    .bind(calendarId).all<{ id: string }>();
  return rows.results.find((r) => !failed.includes(r.id))?.id ?? null;
}

async function roundPulse(db: D1Database, calendarId: string): Promise<string | null> {
  return (await db.prepare("SELECT locked_at FROM season_calendar WHERE id = ?").bind(calendarId).first<{ locked_at: string | null }>())?.locked_at ?? null;
}

/**
 * Předá rozehrané kolo další zprávě. Když kolo mezitím převzal jiný běh (puls se změnil),
 * nepošle nic: pokračuje ten druhý.
 */
async function handOverRound(
  db: D1Database, queue: Queue<MatchQueueMessage>,
  round: { leagueId: string; calendarId: string; gameDate: string; pulse: string | null; failed: string[] },
): Promise<void> {
  const pulse = new Date().toISOString();
  const handover = await db.prepare("UPDATE season_calendar SET locked_at = ? WHERE id = ? AND status = 'lineup_locked' AND locked_at = ?")
    .bind(pulse, round.calendarId, round.pulse).run();
  if ((handover.meta?.changes ?? 0) === 0) {
    logger.warn({ module: "league-round" }, `kolo ${round.calendarId} mezitím převzal jiný běh, nepředávám`);
    return;
  }
  await queue.send({
    kind: "league_round", leagueId: round.leagueId, gameDate: round.gameDate, enqueuedAt: pulse,
    resume: { pulse, failed: round.failed },
  });
}

/** Převezme kolo předané předchozím během. Druhé doručení téže zprávy už puls nenajde. */
async function claimHandedRound(db: D1Database, leagueId: string, pulse: string): Promise<string | null> {
  const round = await db.prepare("SELECT id FROM season_calendar WHERE league_id = ? AND status = 'lineup_locked' AND locked_at = ?")
    .bind(leagueId, pulse).first<{ id: string }>();
  if (!round) return null;
  const claim = await db.prepare("UPDATE season_calendar SET locked_at = ? WHERE id = ? AND status = 'lineup_locked' AND locked_at = ?")
    .bind(new Date().toISOString(), round.id, pulse).run();
  return (claim.meta?.changes ?? 0) > 0 ? round.id : null;
}

/**
 * Rozehrané kolo ligy (lineup_locked) bez pulsu převezme: vrátí jeho id. Když kolo
 * puls má, pořád ho někdo hraje: „busy“, ať to fronta zkusí za chvíli znovu.
 * null = žádné rozehrané kolo.
 */
export async function claimStaleRound(db: D1Database, leagueId: string, dayEndIso: string, now: Date = new Date()): Promise<string | "busy" | null> {
  const { ROUND_HEARTBEAT_STALE_MINUTES } = await import("../multiplayer/match-runner");
  const locked = await db
    .prepare(
      `SELECT id, locked_at FROM season_calendar
        WHERE league_id = ? AND status = 'lineup_locked' AND scheduled_at <= ?
          AND season_number = (SELECT MAX(season_number) FROM season_calendar WHERE league_id = ?)
        ORDER BY scheduled_at ASC LIMIT 1`,
    )
    .bind(leagueId, dayEndIso, leagueId)
    .first<{ id: string; locked_at: string | null }>();
  if (!locked) return null;
  const cutoff = new Date(now.getTime() - ROUND_HEARTBEAT_STALE_MINUTES * 60_000).toISOString();
  // Přezamknout jen kolo bez pulsu: souběžná zpráva nebo recovery ho pak nevezme podruhé.
  const claim = await db
    .prepare("UPDATE season_calendar SET locked_at = ? WHERE id = ? AND status = 'lineup_locked' AND (locked_at IS NULL OR locked_at <= ?)")
    .bind(now.toISOString(), locked.id, cutoff)
    .run();
  return (claim.meta?.changes ?? 0) > 0 ? locked.id : "busy";
}

async function isU21League(db: D1Database, leagueId: string): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 FROM leagues WHERE id = ? AND league_type = 'u21'").bind(leagueId).first()
    .catch((e) => { logger.warn({ module: "league-round" }, "typ ligy", e); return null; }));
}

type RoundMatchResult = { matchId: string; homeScore: number; awayScore: number; eventsCount: number; matchType: "pvp" | "pve_home" | "pve_away" | "ai_vs_ai" };

/** Všechny odehrané zápasy kola z databáze, bez ohledu na to, který běh je odehrál. */
async function loadRoundResults(db: D1Database, calendarId: string): Promise<RoundMatchResult[]> {
  const rows = await db.prepare(
    `SELECT m.id, m.home_score, m.away_score, th.user_id AS home_user, ta.user_id AS away_user
       FROM matches m JOIN teams th ON th.id = m.home_team_id JOIN teams ta ON ta.id = m.away_team_id
      WHERE m.calendar_id = ? AND m.status = 'simulated'`,
  ).bind(calendarId).all<{ id: string; home_score: number; away_score: number; home_user: string | null; away_user: string | null }>();
  const human = (u: string | null) => !!u && u !== "ai";
  return rows.results.map((r) => ({
    matchId: r.id, homeScore: r.home_score ?? 0, awayScore: r.away_score ?? 0, eventsCount: 0,
    matchType: human(r.home_user) && human(r.away_user) ? "pvp" : human(r.home_user) ? "pve_home" : human(r.away_user) ? "pve_away" : "ai_vs_ai",
  }));
}

/** Po jak dlouhé době bez pulsu se agenda po kole považuje za opuštěnou (běh spadl). */
export const AGENDA_STALE_MINUTES = 6;
/** Důvod, se kterým finishRecoveredRound odmítne kolo, jehož agendu právě dělá jiný běh. */
export const AGENDA_BUSY = "agendu kola právě dělá jiný běh";

const agendaStateKey = (calendarId: string) => `round-agenda:${calendarId}`;
const agendaFinishedKey = (calendarId: string) => `round-finished:${calendarId}`;
const AGENDA_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * Zabere agendu odehraného kola pro tenhle běh: projde jen u kola bez čerstvého pulsu.
 * Atomické v databázi, takže dva běhy agendu neudělají naráz.
 */
export async function claimRoundAgenda(db: D1Database, calendarId: string, now: Date = new Date()): Promise<boolean> {
  const cutoff = new Date(now.getTime() - AGENDA_STALE_MINUTES * 60_000).toISOString();
  const claim = await db
    .prepare("UPDATE season_calendar SET locked_at = ? WHERE id = ? AND status = 'simulated' AND (locked_at IS NULL OR locked_at <= ?)")
    .bind(now.toISOString(), calendarId, cutoff).run();
  return (claim.meta?.changes ?? 0) > 0;
}

async function touchAgendaPulse(db: D1Database, calendarId: string): Promise<void> {
  await db.prepare("UPDATE season_calendar SET locked_at = ? WHERE id = ? AND status = 'simulated'")
    .bind(new Date().toISOString(), calendarId).run()
    .catch((e) => logger.warn({ module: "league-round" }, `puls agendy kola ${calendarId}`, e));
}

interface RoundAgendaInput {
  leagueId: string;
  calendarId: string;
  gameWeek: number;
  isU21: boolean;
  /** Tabulka před kolem pro reportéra. Při dohrávání po pádu už není známá. */
  standingsBefore: StandingEntry[] | null;
  opts: LeagueRoundOpts;
  mark?: (name: string) => void;
}

/**
 * Agenda po kole: přehled výsledků, oznámení, články, události mezi koly, nahodilé
 * události, sezónní rozhodnutí a úklid. Pracuje se VŠEMI odehranými zápasy kola a každý
 * hotový krok si zapíše (CACHE_KV), takže po pádu běhu ji další běh doběhne od místa,
 * kde skončila, a hotové kroky nezopakuje. Vrací počet odehraných zápasů kola.
 */
async function runRoundAgenda(env: Bindings, db: D1Database, input: RoundAgendaInput): Promise<number> {
  const { leagueId, calendarId, gameWeek, isU21, opts } = input;
  const results = await loadRoundResults(db, calendarId);
  if (results.length === 0) return 0;

  const kv = env.CACHE_KV;
  const stored = await kv?.get(agendaStateKey(calendarId), "json")
    .catch((e) => { logger.warn({ module: "league-round" }, `stav agendy kola ${calendarId}`, e); return null; }) as { done?: string[] } | null | undefined;
  const doneSteps = new Set<string>(stored?.done ?? []);

  const step = async (name: string, run: () => Promise<void>): Promise<void> => {
    if (!doneSteps.has(name)) {
      await touchAgendaPulse(db, calendarId);
      await run();
      doneSteps.add(name);
      await kv?.put(agendaStateKey(calendarId), JSON.stringify({ done: [...doneSteps] }), { expirationTtl: AGENDA_TTL_SECONDS })
        .catch((e) => logger.warn({ module: "league-round" }, `zápis stavu agendy kola ${calendarId}`, e));
    }
    input.mark?.(name);
  };

  // Pojistka (recoverStuckRounds) si přehled výsledků píše sama: nezdvojovat.
  await step("zpravodaj", async () => {
    if (!(await hasRoundResultsNews(db, leagueId, calendarId, gameWeek))) await writeRoundSummaryNews(db, leagueId, calendarId, gameWeek);
  });
  await step("notifikace", () => sendMatchResultNotifications(env, db, results));
  // Hráči poslaní do U21 na jeden zápas se vrací do áčka. Krok agendy, aby ho udělalo i kolo
  // dohrané pojistkou (2026-12-03 v U21 zůstalo 5 hráčů).
  if (isU21) {
    await step("navrat-u21", async () => {
      const { returnNextMatchPlayers } = await import("./u21-return");
      const returned = await returnNextMatchPlayers(db, calendarId);
      if (returned > 0) logger.info({ module: "league-round" }, `U21 návrat: ${returned} hráčů zpět do A-týmu`);
    });
  }
  // U21: AI články, události mezi koly (rozpočet, morálka) a nahodilé události patří
  // klubu, tedy áčku. Výsledky, tabulka a souhrn kola U21 má.
  if (!isU21) {
    await step("reporty", () => dispatchRoundReports(env, leagueId, calendarId, gameWeek, input.standingsBefore ?? [], opts));
    await step("udalosti-mezi-koly", () => runBetweenRoundEvents(db, results, gameWeek, leagueId, calendarId));
    await step("adhoc-udalosti", () => runAdhocEvents(env, db, leagueId, gameWeek));
    await step("sezonni-rozhodnuti", () => notifySeasonalDecisions(env, db, leagueId, gameWeek));
  }
  // Úklid je bezpečné opakovat. Předzápasové rozhovory: filtr na kind je nutný, pozápasový
  // rozhovor vzniká pro tentýž calendar_id a bez filtru by ho úklid zabil hned po vzniku.
  await step("uklid-konverzaci", async () => {
    await expirePreMatchInterviews(db, calendarId);
    await cleanupMatchDayConversations(db, calendarId);
  });

  await kv?.put(agendaFinishedKey(calendarId), new Date().toISOString(), { expirationTtl: AGENDA_TTL_SECONDS })
    .catch((e) => logger.warn({ module: "league-round" }, `značka dokončeného kola ${calendarId}`, e));
  return results.length;
}

/** Má už kolo v tomto ročníku přehled výsledků (psaný pojistkou nebo dřívějším během)? */
async function hasRoundResultsNews(db: D1Database, leagueId: string, calendarId: string, gameWeek: number): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS yes FROM news n JOIN season_calendar sc ON sc.id = ?
      WHERE n.league_id = ? AND n.type = 'round_results' AND n.game_week = ?
        AND n.created_at >= datetime(sc.scheduled_at, '-1 day') LIMIT 1`,
  ).bind(calendarId, leagueId, gameWeek).first<{ yes: number }>()
    .catch((e) => { logger.warn({ module: "league-round" }, `přehled výsledků kola ${calendarId}`, e); return null; });
  return !!row;
}

/**
 * Dnešní odehrané kolo ligy, jehož agenda po kole není dokončená. Bez CACHE_KV se stav
 * agendy nedá poznat, pak se nic nedohledává.
 */
async function findRoundWithOpenAgenda(env: Bindings, db: D1Database, leagueId: string, gameDate: string): Promise<string | null> {
  if (!env.CACHE_KV) return null;
  const dayStart = new Date(gameDate);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(gameDate);
  dayEnd.setUTCHours(23, 59, 59, 999);
  const cal = await db.prepare(
    `SELECT id FROM season_calendar
      WHERE league_id = ? AND status = 'simulated' AND scheduled_at BETWEEN ? AND ?
        AND season_number = (SELECT MAX(season_number) FROM season_calendar WHERE league_id = ?)
      ORDER BY scheduled_at DESC LIMIT 1`,
  ).bind(leagueId, dayStart.toISOString(), dayEnd.toISOString(), leagueId).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: "league-round" }, `dnešní kolo ligy ${leagueId}`, e); return null; });
  if (!cal) return null;
  const finished = await env.CACHE_KV.get(agendaFinishedKey(cal.id))
    .catch((e) => { logger.warn({ module: "league-round" }, `značka dokončeného kola ${cal.id}`, e); return "unknown"; });
  return finished ? null : cal.id;
}

/**
 * Ligy s odehraným kolem z posledního dne, které nemá dokončenou agendu (články, oznámení)
 * a nikdo na ní nepracuje. Pro hlídač kola (queue/round-watch.ts).
 */
export async function findLeaguesWithOpenAgenda(env: Bindings, now: Date = new Date()): Promise<Array<{ leagueId: string; gameDate: string }>> {
  if (!env.CACHE_KV) return [];
  const rows = await env.DB.prepare(
    `SELECT sc.id, sc.league_id, (SELECT MAX(t.game_date) FROM teams t WHERE t.league_id = sc.league_id) AS game_date
       FROM season_calendar sc
      WHERE sc.status = 'simulated' AND sc.scheduled_at > ? AND sc.scheduled_at <= ?
        AND (sc.locked_at IS NULL OR sc.locked_at <= ?)`,
  ).bind(
    new Date(now.getTime() - 12 * 3_600_000).toISOString(), now.toISOString(),
    new Date(now.getTime() - AGENDA_STALE_MINUTES * 60_000).toISOString(),
  ).all<{ id: string; league_id: string; game_date: string | null }>();
  const out: Array<{ leagueId: string; gameDate: string }> = [];
  for (const r of rows.results) {
    if (r.game_date && !(await env.CACHE_KV.get(agendaFinishedKey(r.id)))) out.push({ leagueId: r.league_id, gameDate: r.game_date });
  }
  return out;
}

/**
 * Doběhne agendu odehraného kola: po pojistce (recoverStuckRounds hraje jen zápasy),
 * po běhu, který spadl uprostřed agendy, nebo ručně z administrace. Hotové kroky se
 * neopakují a kolo s dokončenou agendou se odmítne, takže volání je bezpečné opakovat
 * i na zdravém kole. `owner` = volá běh, který kolo právě sám dohrál (puls je jeho).
 */
export async function finishRecoveredRound(
  env: Bindings, calendarId: string, options: { owner?: boolean } = {},
): Promise<{ ok: boolean; reason?: string; matches?: number }> {
  const db = env.DB;
  const cal = await db.prepare("SELECT league_id, game_week, status FROM season_calendar WHERE id = ?")
    .bind(calendarId).first<{ league_id: string; game_week: number; status: string }>();
  if (!cal) return { ok: false, reason: "kolo nenalezeno" };
  if (cal.status !== "simulated") return { ok: false, reason: `kolo není odehrané (${cal.status})` };
  if (await env.CACHE_KV?.get(agendaFinishedKey(calendarId))) return { ok: false, reason: "kolo už je dokončené" };
  if (!options.owner && !(await claimRoundAgenda(db, calendarId))) return { ok: false, reason: AGENDA_BUSY };

  const matches = await runRoundAgenda(env, db, {
    leagueId: cal.league_id, calendarId, gameWeek: cal.game_week,
    isU21: await isU21League(db, cal.league_id), standingsBefore: null,
    opts: { reportsQueue: env.REPORTS_QUEUE },
  });
  if (matches === 0) return { ok: false, reason: "žádné odehrané zápasy" };
  logger.info({ module: "league-round" }, `dokončena agenda kola ${calendarId}: ${matches} zápasů`);
  return { ok: true, matches };
}

/**
 * Dohraje zápasy, které zůstaly neodehrané v kole označeném za odehrané (zápas spadl
 * na chybě i napodruhé). Bez toho by zůstal viset navždy: tick bere jen kola 'scheduled',
 * pojistka jen 'lineup_locked', a sázky kola by se nikdy nevypořádaly.
 */
export async function replayUnplayedMatches(env: Bindings, limit = 2): Promise<Array<{ calendarId: string; played: number; unplayed: number }>> {
  const db = env.DB;
  const rounds = await db.prepare(
    `SELECT DISTINCT sc.id, sc.league_id FROM season_calendar sc
       JOIN matches m ON m.calendar_id = sc.id AND m.status IN ('scheduled', 'lineups_open')
      WHERE sc.status = 'simulated'
        AND sc.season_number = (SELECT MAX(season_number) FROM season_calendar x WHERE x.league_id = sc.league_id)
      ORDER BY sc.scheduled_at ASC LIMIT ?`,
  ).bind(limit).all<{ id: string; league_id: string }>()
    .catch((e) => { logger.warn({ module: "league-round" }, "hledání neodehraných zápasů", e); return { results: [] as Array<{ id: string; league_id: string }> }; });

  const out: Array<{ calendarId: string; played: number; unplayed: number }> = [];
  const { runScheduledMatches, countRoundMatches } = await import("../multiplayer/match-runner");
  for (const round of rounds.results) {
    // Stejný zámek jako agenda: dva běhy tentýž zápas nedohrávají naráz.
    if (!(await claimRoundAgenda(db, round.id))) continue;
    await db.prepare("UPDATE matches SET status = 'lineups_open' WHERE calendar_id = ? AND status = 'scheduled'").bind(round.id).run();
    const results = await runScheduledMatches(db, round.id, env.GEMINI_API_KEY);
    const unplayed = await countRoundMatches(db, round.id, "unplayed");
    if (results.length > 0) await sendMatchResultNotifications(env, db, results);
    if (unplayed > 0) logger.error({ module: "league-round" }, `kolo ${round.id}: ${unplayed} zápasů se nepodařilo dohrát ani dodatečně`);
    else logger.info({ module: "league-round" }, `kolo ${round.id}: dodatečně dohráno ${results.length} zápasů`);
    out.push({ calendarId: round.id, played: results.length, unplayed });
  }
  return out;
}

/**
 * Smaže z telefonu trenéra žádost o rozhovor. Hledá jen v systémových konverzacích
 * jeho týmu a přes json_extract: dřív se mazalo přes `metadata LIKE '%"interviewId":"…"%'`,
 * což je 54 bajtů a D1 vzory delší než 50 bajtů odmítá, takže úklid vždy spadl.
 * Smazaná nepřečtená žádost sníží počet nepřečtených a náhled konverzace ukáže předchozí zprávu.
 */
async function removeInterviewRequest(db: D1Database, interviewId: string, teamId: string): Promise<number> {
  const found = await db.prepare(
    `SELECT m.id, m.conversation_id, m.read FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id = ? AND c.type = 'system' AND json_extract(m.metadata, '$.interviewId') = ?`,
  ).bind(teamId, interviewId).all<{ id: string; conversation_id: string; read: number }>();
  if (found.results.length === 0) return 0;

  const unreadByConv = new Map<string, number>();
  for (const m of found.results) {
    unreadByConv.set(m.conversation_id, (unreadByConv.get(m.conversation_id) ?? 0) + (m.read ? 0 : 1));
  }
  await db.batch([
    ...found.results.map((m) => db.prepare("DELETE FROM messages WHERE id = ?").bind(m.id)),
    ...[...unreadByConv].map(([convId, unread]) => db.prepare(
      `UPDATE conversations SET
         unread_count = MAX(0, unread_count - ?2),
         last_message_text = (SELECT body FROM messages WHERE conversation_id = ?1 ORDER BY sent_at DESC LIMIT 1),
         last_message_at = (SELECT sent_at FROM messages WHERE conversation_id = ?1 ORDER BY sent_at DESC LIMIT 1)
       WHERE id = ?1`,
    ).bind(convId, unread)),
  ]);
  return found.results.length;
}

/**
 * Jednorázový úklid žádostí o rozhovor, které po propadnutí zůstaly v telefonu, protože
 * úklid po kole od 3. 5. padal na délce vzoru LIKE. Bere propadlé rozhovory, jejichž
 * žádost ještě visí, po dávkách (`limit`), ať jeden běh nenarazí na limity D1.
 * `dryRun` jen spočítá, co by smazal.
 */
export async function cleanupExpiredInterviewRequests(
  db: D1Database, opts: { limit: number; dryRun: boolean },
): Promise<{ interviews: number; messages: number; unread: number; remaining: number }> {
  const pending = await db.prepare(
    `SELECT ci.id, ci.team_id, COUNT(*) AS msgs, SUM(CASE WHEN m.read = 0 THEN 1 ELSE 0 END) AS unread
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN coach_interviews ci ON ci.id = json_extract(m.metadata, '$.interviewId')
      WHERE c.type = 'system' AND c.team_id = ci.team_id
        AND json_extract(m.metadata, '$.type') = 'interview_request'
        AND ci.status = 'expired'
      GROUP BY ci.id, ci.team_id`,
  ).all<{ id: string; team_id: string; msgs: number; unread: number }>();
  const all = pending.results;
  const batch = all.slice(0, opts.limit);
  const unread = batch.reduce((s, r) => s + (r.unread ?? 0), 0);
  if (opts.dryRun) {
    return { interviews: batch.length, messages: batch.reduce((s, r) => s + r.msgs, 0), unread, remaining: all.length };
  }
  let messages = 0;
  for (const r of batch) {
    messages += await removeInterviewRequest(db, r.id, r.team_id)
      .catch((e) => { logger.warn({ module: "league-round" }, `úklid propadlé žádosti o rozhovor ${r.id}`, e); return 0; });
  }
  return { interviews: batch.length, messages, unread, remaining: all.length - batch.length };
}

/** Zruší nevyřízené žádosti o předzápasový rozhovor kola, které už je odehrané. */
export async function expirePreMatchInterviews(db: D1Database, calendarId: string): Promise<number> {
  try {
    const expired = await db
      .prepare("SELECT id, team_id FROM coach_interviews WHERE match_calendar_id = ? AND status = 'pending' AND kind = 'pre_match'")
      .bind(calendarId)
      .all<{ id: string; team_id: string }>();
    for (const ci of expired.results) {
      await removeInterviewRequest(db, ci.id, ci.team_id)
        .catch((e) => logger.warn({ module: "league-round" }, `cleanup interview msg ${ci.id}`, e));
    }
    await db
      .prepare("UPDATE coach_interviews SET status = 'expired' WHERE match_calendar_id = ? AND status = 'pending' AND kind = 'pre_match'")
      .bind(calendarId)
      .run();
    if (expired.results.length > 0) {
      logger.info({ module: "league-round" }, `expired ${expired.results.length} unanswered interviews after match`);
    }
    return expired.results.length;
  } catch (e) {
    logger.warn({ module: "league-round" }, "post-match interview cleanup", e);
    return 0;
  }
}

/**
 * Úklid odehraného kola: nevyřízené předzápasové rozhovory, zápasové chaty a hráči, kteří
 * se po kole U21 nevrátili do áčka.
 * Bezpečné opakovat. Pro kola dohraná pojistkou, která úklid vynechá.
 */
export async function cleanupPlayedRound(db: D1Database, calendarId: string): Promise<{ ok: boolean; reason?: string; interviews?: number; returned?: number }> {
  const cal = await db.prepare("SELECT status FROM season_calendar WHERE id = ?").bind(calendarId).first<{ status: string }>();
  if (!cal) return { ok: false, reason: "kolo nenalezeno" };
  if (cal.status !== "simulated") return { ok: false, reason: `kolo není odehrané (${cal.status})` };
  const interviews = await expirePreMatchInterviews(db, calendarId);
  await cleanupMatchDayConversations(db, calendarId);
  const { returnNextMatchPlayers } = await import("./u21-return");
  const returned = await returnNextMatchPlayers(db, calendarId);
  return { ok: true, interviews, returned };
}

/** Zpravodajský souhrn kola. */
async function writeRoundSummaryNews(db: D1Database, leagueId: string, calendarId: string, gameWeek: number): Promise<void> {
  try {
    const matchRows = await db
      .prepare(
        `SELECT m.home_score, m.away_score, t1.name as home_name, t2.name as away_name
           FROM matches m JOIN teams t1 ON m.home_team_id = t1.id JOIN teams t2 ON m.away_team_id = t2.id
          WHERE m.calendar_id = ? AND m.status = 'simulated'`,
      )
      .bind(calendarId)
      .all();

    const lines: string[] = [];
    let topScore = 0;
    let topMatch = "";
    for (const r of matchRows.results) {
      const hs = r.home_score as number;
      const as_ = r.away_score as number;
      const hn = r.home_name as string;
      const an = r.away_name as string;
      if (hs > as_) lines.push(`${hn} porazil ${an} ${hs}:${as_}`);
      else if (hs < as_) lines.push(`${an} zvítězil nad ${hn} ${as_}:${hs}`);
      else lines.push(`${hn} remizoval s ${an} ${hs}:${as_}`);
      if (hs + as_ > topScore) {
        topScore = hs + as_;
        topMatch = `${hn} vs ${an} ${hs}:${as_}`;
      }
    }
    const headline = `${gameWeek}. kolo: přehled výsledků`;
    const body = lines.join(". ") + "." + (topScore >= 4 ? ` Nejvíce gólů padlo v utkání ${topMatch}.` : "");
    await db
      .prepare(
        "INSERT INTO news (id, league_id, type, headline, body, game_week, created_at) VALUES (?, ?, 'round_results', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
      )
      .bind(crypto.randomUUID(), leagueId, headline, body, gameWeek)
      .run();
  } catch (e) {
    logger.error({ module: "league-round" }, "news generation failed", e);
  }
}

/** match_result notifikace pro lidské týmy. */
async function sendMatchResultNotifications(
  env: Bindings,
  db: D1Database,
  results: Array<{ matchId: string; matchType: string }>,
): Promise<void> {
  try {
    const { createNotification } = await import("../community/notifications");
    const pushEnv = {
      VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
      VAPID_SUBJECT: env.VAPID_SUBJECT,
      DB: db,
    };
    const { notifyMatchInjuries } = await import("../injuries/match-injury-alerts");
    for (const mr of results) {
      if (mr.matchType === "ai_vs_ai") continue;
      // Zranění ze zápasu: trenér se o něm dřív dozvěděl, až když otevřel kádr.
      await notifyMatchInjuries(db, mr.matchId, pushEnv)
        .catch((e) => logger.warn({ module: "league-round" }, `oznámení o zranění ze zápasu ${mr.matchId}`, e));
      const md = await db
        .prepare(
          "SELECT m.home_score, m.away_score, m.home_team_id, m.away_team_id, t1.name as hn, t2.name as an, t1.user_id as hu, t2.user_id as au FROM matches m JOIN teams t1 ON m.home_team_id=t1.id JOIN teams t2 ON m.away_team_id=t2.id WHERE m.id=?",
        )
        .bind(mr.matchId)
        .first<Record<string, unknown>>();
      if (!md) continue;
      const title = `⚽ Zápas skončil!`;
      const body = `${md.hn} vs ${md.an}, výsledek čeká v aplikaci.`;
      if (md.hu !== "ai") {
        await createNotification(db, md.home_team_id as string, "match_result", title, body, "/zapas", pushEnv).catch((e) =>
          logger.warn({ module: "league-round" }, "match_result notif home", e),
        );
      }
      if (md.au !== "ai") {
        await createNotification(db, md.away_team_id as string, "match_result", title, body, "/zapas", pushEnv).catch((e) =>
          logger.warn({ module: "league-round" }, "match_result notif away", e),
        );
      }
    }
  } catch (e) {
    logger.warn({ module: "league-round" }, "match_result notifications failed", e);
  }
}

/**
 * Psát o kole AI články (report kola, Prales Ultras)? Jen v lize, kde hraje aspoň jeden
 * člověk (spec 2026-10-25, část 2): o lize samých AI klubů (nová III. třída) by se psalo
 * za kredit modelu, ale nikdo by to nečetl. Když dotaz selže, píše se jako dřív.
 */
export async function shouldWriteRoundReports(db: D1Database, leagueId: string): Promise<boolean> {
  const human = await db.prepare("SELECT 1 AS yes FROM teams WHERE league_id = ? AND user_id != 'ai' LIMIT 1")
    .bind(leagueId).first<{ yes: number }>()
    .catch((e) => {
      logger.warn({ module: "league-round" }, `lidský klub v lize ${leagueId}`, e);
      return { yes: 1 };
    });
  return !!human;
}

/**
 * AI články. Ve frontovém režimu se jen zařadí zpráva (vlastní rozpočet i retry),
 * ve starém režimu se pustí přes ctx.waitUntil jako dosud.
 */
async function dispatchRoundReports(
  env: Bindings,
  leagueId: string,
  calendarId: string,
  gameWeek: number,
  standingsBefore: StandingEntry[],
  opts: LeagueRoundOpts,
): Promise<void> {
  if (!(await shouldWriteRoundReports(env.DB, leagueId))) return;
  // Rozhoduje poskytovatel, ne holý Gemini klíč — v režimu "workers-ai" se články
  // generují i bez něj, v režimu "off" se nezařadí vůbec (a fronta zůstane prázdná).
  const { readAiProvider } = await import("../lib/ai-provider");
  const provider = await readAiProvider(env.CACHE_KV);
  if (provider === "off") return;
  if (provider === "gemini" && !env.GEMINI_API_KEY) return;
  if (provider === "workers-ai" && !env.AI) {
    logger.warn({ module: "league-round" }, "provider=workers-ai, ale binding AI chybí, články nezařazeny");
    return;
  }
  const enqueuedAt = new Date().toISOString();

  if (opts.reportsQueue) {
    await opts.reportsQueue
      .sendBatch([
        { body: { kind: "round_report", leagueId, calendarId, gameWeek, standingsBefore, enqueuedAt } },
        { body: { kind: "ultras_report", calendarId, enqueuedAt } },
      ])
      .catch((e) => logger.error({ module: "league-round" }, "enqueue reports failed", e));
    return;
  }

  // Stará cesta — články jedou uvnitř téže invokace.
  try {
    const { generateAiRoundReport } = await import("../news/ai-reporter");
    const reportPromise = generateAiRoundReport(env.DB, env.GEMINI_API_KEY, leagueId, calendarId, gameWeek, standingsBefore).catch((e) =>
      logger.error({ module: "league-round" }, "AI report failed", e),
    );
    if (opts.ctx) opts.ctx.waitUntil(reportPromise);
    else await reportPromise;
  } catch (e) {
    logger.error({ module: "league-round" }, "AI reporter import failed", e);
  }

  try {
    const { generateUltrasReport } = await import("../news/ultras-report");
    const ultrasPromise = generateUltrasReport(env.DB, env.GEMINI_API_KEY, calendarId, undefined, { ai: env.AI, bucket: env.SEED_DATA }).catch((e) =>
      logger.error({ module: "league-round" }, "Ultras report failed", e),
    );
    if (opts.ctx) opts.ctx.waitUntil(ultrasPromise);
    else await ultrasPromise;
  } catch (e) {
    logger.error({ module: "league-round" }, "Ultras reporter import failed", e);
  }
}

/** Události mezi koly pro lidské týmy. */
async function runBetweenRoundEvents(
  db: D1Database,
  results: Array<{ matchId: string; matchType: string; homeScore: number; awayScore: number }>,
  gameWeek: number,
  leagueId?: string,
  calendarId?: string,
): Promise<void> {
  try {
    const { generateBetweenRoundEvents } = await import("../events/between-rounds");
    const { createRng, cryptoSeed } = await import("../generators/rng");
    const { recordTransaction } = await import("./finance-processor");
    const brRng = createRng(cryptoSeed());

    // Sazebník soutěže — jednou na kolo. Bez samosprávy zůstane null a pokuty
    // se účtují v dosavadní výši a nikam neplynou.
    const { loadCompetitionContext } = await import("../competition/rules");
    const seasonRow = leagueId
      ? await db.prepare("SELECT MAX(season_number) AS n FROM season_calendar WHERE league_id = ?")
          .bind(leagueId).first<{ n: number | null }>()
          .catch((e) => { logger.warn({ module: "league-round" }, "sezóna soutěže pro sazebník pokut", e); return null; })
      : null;
    const compCtx = leagueId && seasonRow?.n
      ? await loadCompetitionContext(db, leagueId, seasonRow.n)
      : null;
    const compRules = compCtx?.rules ?? null;

    // Kolo hrané po termínu: zranění z událostí se léčí od termínu kola (league/catch-up-round.ts).
    const { catchUpInjuryDaysRemaining, catchUpLagDays, healedInjuryStmt } = await import("../league/catch-up-round");
    const calSchedule = calendarId
      ? await db.prepare("SELECT scheduled_at FROM season_calendar WHERE id = ?").bind(calendarId).first<{ scheduled_at: string }>()
          .catch((e) => { logger.warn({ module: "league-round" }, "termín kola pro události mezi koly", e); return null; })
      : null;
    const catchUpLag = catchUpLagDays(calSchedule?.scheduled_at, new Date());

    for (const mr of results) {
      if (mr.matchType === "ai_vs_ai") continue;
      const ids = await db.prepare("SELECT home_team_id, away_team_id FROM matches WHERE id = ?")
        .bind(mr.matchId).first<{ home_team_id: string; away_team_id: string }>()
        .catch((e) => { logger.warn({ module: "league-round" }, "between-round match sides", e); return null; });
      if (!ids) continue;
      // Lidské strany zápasu. V PvP jsou lidské obě; dřív dostal události jen domácí
      // a výhra se mu počítala z pohledu hostů, takže po výhře slyšel „kluci jsou na dně".
      const strany: Array<{ humanTeamId: string; jeDoma: boolean }> = [];
      if (mr.matchType === "pve_home" || mr.matchType === "pvp") strany.push({ humanTeamId: ids.home_team_id, jeDoma: true });
      if (mr.matchType === "pve_away" || mr.matchType === "pvp") strany.push({ humanTeamId: ids.away_team_id, jeDoma: false });

      for (const { humanTeamId, jeDoma } of strany) {
        const td = await db
          .prepare("SELECT budget, reputation, game_date, training_attendance FROM teams WHERE id = ?")
          .bind(humanTeamId)
          .first<{ budget: number; reputation: number; game_date: string; training_attendance: string | null }>();
        const sqRows = await db.prepare("SELECT * FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')").bind(humanTeamId).all();
        const squad = sqRows.results.map((r: any) => {
          const s = JSON.parse(r.skills);
          const p = JSON.parse(r.personality);
          const lc = JSON.parse(r.life_context);
          const ph = r.physical ? JSON.parse(r.physical) : {};
          return {
            firstName: r.first_name, lastName: r.last_name, age: r.age, position: r.position,
            speed: s.speed ?? 50, technique: s.technique ?? 50, shooting: s.shooting ?? 50, passing: s.passing ?? 50,
            heading: s.heading ?? 50, defense: s.defense ?? 50, goalkeeping: s.goalkeeping ?? 0,
            stamina: s.stamina ?? 50, strength: s.strength ?? 50, discipline: p.discipline ?? 50,
            patriotism: p.patriotism ?? 50, alcohol: p.alcohol ?? 30, temper: p.temper ?? 40,
            injuryProneness: injuryPronenessOf(ph, p), occupation: lc.occupation ?? "",
            bodyType: isBodyType(ph.bodyType) ? ph.bodyType : "normal", avatarConfig: {} as any, condition: lc.condition ?? 100, morale: lc.morale ?? 50,
            preferredFoot: "right" as const, preferredSide: "center" as const,
            leadership: p.leadership ?? 30, workRate: p.workRate ?? 50, aggression: p.aggression ?? 40,
            consistency: p.consistency ?? 50, clutch: p.clutch ?? 50,
          };
        });

        const lastWon = jeDoma ? mr.homeScore > mr.awayScore : mr.awayScore > mr.homeScore;
        const teamDistrict = await db
          .prepare("SELECT v.district FROM teams t JOIN villages v ON t.village_id=v.id WHERE t.id=?")
          .bind(humanTeamId)
          .first<{ district: string }>()
          .catch((e) => {
            logger.warn({ module: "league-round" }, "Failed to get team district", e);
            return null;
          });
        let attendanceById: Record<string, { attended: number; total: number }> = {};
        try {
          attendanceById = JSON.parse(td?.training_attendance ?? "{}");
        } catch (e) {
          logger.warn({ module: "league-round" }, "training_attendance json", e);
        }
        const attendanceRates = sqRows.results.map((r: any) => {
          const a = attendanceById[r.id as string];
          return a && a.total > 0 ? a.attended / a.total : 1;
        });
        const brEvents = generateBetweenRoundEvents(brRng, squad, td?.budget ?? 0, td?.reputation ?? 50, lastWon, gameWeek, teamDistrict?.district, attendanceRates);

        for (const ev of brEvents) {
          // Co se klubu doopravdy stalo, pro deník v Událostech (peníze až po přepočtu sazebníkem).
          let budgetApplied: number | null = null;
          if (ev.effect) {
            const eff = ev.effect;
            if (eff.type === "morale" && eff.value) {
              await db
                .prepare(
                  "UPDATE players SET life_context = json_set(life_context, '$.morale', MIN(100, MAX(0, json_extract(life_context, '$.morale') + ?))) WHERE team_id = ?",
                )
                .bind(eff.value, humanTeamId)
                .run()
                .catch((e) => logger.warn({ module: "league-round" }, "morale effect failed", e));
            }
            if (eff.quarrel) {
              const [a, b] = eff.quarrel.playerIndexes.map((i) => sqRows.results[i]);
              if (a && b) {
                const { saveQuarrel } = await import("../events/quarrel");
                const side = (r: Record<string, unknown>) => ({ id: r.id as string, name: `${r.first_name} ${r.last_name}` });
                await saveQuarrel(db, side(a), side(b), eff.quarrel.about, new Date());
              }
            }
            if (eff.type === "budget" && eff.value) {
              // Svazovou pokutu určuje sazba odhlasovaná soutěží a její výnos plyne
              // do pokladny. Událost si nese vlastní částku z rozsahu 300–1500 Kč;
              // ta se převede na stejné místo v rozsahu odvozeném ze sazby, takže
              // při výchozích 900 Kč vyjdou přesně původní čísla.
              // Ostatní peněžní události se soutěže netýkají a jdou beze změny.
              const scaled = eff.toLeague && compRules
                ? -Math.round(Math.abs(eff.value) * (compRules.fine_admin / 900))
                : eff.value;
              budgetApplied = scaled;
              const eventGameDate = td?.game_date ?? new Date().toISOString();
              await recordTransaction(db, humanTeamId, "event", scaled, ev.title, eventGameDate).catch((e) =>
                logger.warn({ module: "league-round" }, "budget effect failed", e),
              );
              if (eff.toLeague && compRules && compCtx) {
                const { recordCompetitionEntry } = await import("../competition/ledger");
                await recordCompetitionEntry(db, {
                  leagueId: compCtx.leagueId, seasonNumber: compCtx.seasonNumber,
                  type: "fine_admin", amount: Math.abs(scaled), description: ev.title,
                  teamId: humanTeamId, gameDate: eventGameDate,
                  referenceId: `adm-${calendarId}-${humanTeamId}`,
                });
              }
            }
            // Pozn.: žádné pravidlo v EVENT_RULES dnes reputační efekt negeneruje
            // (reputace je tam jen vstup). Větev držíme přepojenou na helper, aby
            // případné budoucí pravidlo rovnou zapsalo důvod do auditu.
            if (eff.type === "reputation" && eff.value) {
              const { applyReputationDelta } = await import("../lib/reputation");
              await applyReputationDelta(db, humanTeamId, eff.value, "event", `Událost mezi koly: ${ev.title}`, {
                gameDate: td?.game_date ?? undefined,
              });
            }
            if (eff.type === "player_leave" && eff.playerIndex != null) {
              const leaver = sqRows.results[eff.playerIndex];
              if (leaver) {
                // Hráč o odchodu jen mluví, takže z klubu nemizí. Dostane truc (transferUnrest),
                // míň chodí na trénink a trenér ho může přes SMS usmířit (transfers/unrest.ts).
                // Truc opadá o 3 body denně v transfer-pressure-tick. Pod 60 nehrozí simulované
                // zranění. Dřív tu bylo rovnou status = 'quit', jenže podmínka nikdy neplatila.
                await db
                  .prepare(
                    `UPDATE players SET life_context = json_set(life_context, '$.transferUnrest', json(?))
                     WHERE id = ? AND COALESCE(json_extract(life_context, '$.transferUnrest.level'), 0) < ?`,
                  )
                  .bind(JSON.stringify({ level: WANTS_TO_LEAVE_UNREST, reason: "wants_to_leave", since: new Date().toISOString() }), leaver.id, WANTS_TO_LEAVE_UNREST)
                  .run()
                  .catch((e) => logger.warn({ module: "league-round" }, "player_leave effect failed", e));
              }
            }
            if (eff.type === "injury" && eff.playerIndex != null) {
              const injured = sqRows.results[eff.playerIndex];
              if (injured) {
                const days = (eff.duration ?? 1) * 7; // rounds to days
                const daysLeft = catchUpInjuryDaysRemaining(days, catchUpLag);
                if (daysLeft <= 0) {
                  await healedInjuryStmt(db, injured.id as string, { description: eff.popisZraneni ?? ev.title, daysTotal: days }, new Date().toISOString())
                    .run().catch((e) => logger.warn({ module: "league-round" }, "doléčené zranění z události", e));
                } else {
                  // Dřív se tu zapisovaly jen čtyři sloupce a typ „training", který ve výčtu
                  // `injuries.type` není. Chyběly `team_id`, `description`, `severity`
                  // i `days_total` — všechny NOT NULL. Zápis tedy pokaždé porušil omezení
                  // a `INSERT OR IGNORE` to spolkl beze stopy, takže se za celou historii hry
                  // neuložilo ani jedno tréninkové zranění. Proto tu je plný zápis a obyčejný
                  // INSERT: když něco nesedne, ať to spadne do logu, ne pod stůl.
                  await db
                    .prepare(
                      `INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    )
                    .bind(
                      crypto.randomUUID(), injured.id, humanTeamId,
                      typZraneniZPopisu(eff.popisZraneni), eff.popisZraneni ?? ev.title,
                      zavaznostZeDnu(days), daysLeft, days,
                    )
                    .run()
                    .catch((e) => logger.warn({ module: "league-round" }, "injury effect failed", e));
                }
              }
            }
          }

          // Send as message from relevant role (NOT public zpravodaj)
          const roleSenders: Record<string, { name: string; title: string }> = {
            budget: { name: "Účetní", title: "Účetní klubu" },
            reputation: { name: "Starosta", title: "Starosta obce" },
            morale: { name: "Asistent trenéra", title: "Asistent" },
            player_leave: { name: "Kapitán", title: "Kapitán týmu" },
            injury: { name: "Zdravotník", title: "Správce hřiště" },
            condition: { name: "Masér", title: "Masér" },
          };
          const sender = roleSenders[ev.effect?.type ?? ""] ?? { name: "Vedení klubu", title: "Vedení" };

          const roleConvTitle = sender.title;
          let roleConvId = await db
            .prepare("SELECT id FROM conversations WHERE team_id = ? AND type = 'system' AND title = ?")
            .bind(humanTeamId, roleConvTitle)
            .first<{ id: string }>()
            .then((r) => r?.id)
            .catch((e) => {
              logger.warn({ module: "league-round" }, "Failed to find role conversation", e);
              return null;
            });
          if (!roleConvId) {
            roleConvId = crypto.randomUUID();
            await db
              .prepare(
                "INSERT INTO conversations (id, team_id, type, title, pinned, unread_count, last_message_text, last_message_at, created_at) VALUES (?, ?, 'system', ?, 0, 0, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
              )
              .bind(roleConvId, humanTeamId, roleConvTitle)
              .run()
              .catch((e) => logger.warn({ module: "league-round" }, "Failed to create role conversation", e));
          }
          await db
            .prepare(
              "INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at) VALUES (?, ?, 'system', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
            )
            .bind(crypto.randomUUID(), roleConvId, sender.name, `${ev.emoji} ${ev.description}`, JSON.stringify({ type: "event", category: ev.category }))
            .run()
            .catch((e) => logger.warn({ module: "league-round" }, "Failed to insert event message", e));
          await db
            .prepare(
              "UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?",
            )
            .bind(`${ev.emoji} ${ev.title}`, roleConvId)
            .run()
            .catch((e) => logger.warn({ module: "league-round" }, "Failed to update conversation unread", e));

          const { betweenRoundEffectLabel } = await import("../events/between-rounds");
          const label = ev.effect ? betweenRoundEffectLabel(ev.effect, budgetApplied) : null;
          await db
            .prepare(
              `INSERT INTO seasonal_events (id, team_id, league_id, type, title, description, effects, choices, season, game_week, status, chosen_choice_id)
               VALUES (?, ?, ?, 'between_round', ?, ?, ?, NULL, ?, ?, 'resolved', 'auto')`,
            )
            .bind(
              crypto.randomUUID(), humanTeamId, leagueId, `${ev.emoji} ${ev.title}`, ev.description,
              JSON.stringify(label ? [{ type: ev.effect!.type, value: budgetApplied ?? ev.effect!.value ?? 0, description: label }] : []),
              String(seasonRow?.n ?? ""), gameWeek,
            )
            .run()
            .catch((e) => logger.warn({ module: "league-round" }, "událost mezi koly do deníku", e));
        }
      }
    }
  } catch (e) {
    logger.error({ module: "league-round" }, "between-round events failed", e);
  }
}

/**
 * Sezónní událost s volbou nastala (její kolo se právě odehrálo). Dřív vznikla potichu až
 * při otevření Událostí a kdo tam nezašel, o ní nevěděl, dokud po dvou kolech nepropadla.
 */
async function notifySeasonalDecisions(env: Bindings, db: D1Database, leagueId: string, gameWeek: number): Promise<void> {
  try {
    const { DECISION_WINDOW, getSeasonalEventsForWeek } = await import("./seasonal-events");
    const teams = await db
      .prepare("SELECT t.id, v.district FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.league_id = ? AND t.user_id <> 'ai' AND t.parent_team_id IS NULL")
      .bind(leagueId)
      .all<{ id: string; district: string | null }>();
    const { createNotification } = await import("../community/notifications");
    const pushEnv = { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT, DB: db };
    for (const t of teams.results) {
      for (const ev of getSeasonalEventsForWeek(gameWeek, t.district ?? undefined).filter((e) => e.choices?.length)) {
        await createNotification(db, t.id, "event", `📅 ${ev.title}`,
          `Čeká na tvoje rozhodnutí. Máš na něj ${DECISION_WINDOW} kola, pak propadne.`, "/udalosti", pushEnv,
        ).catch((e) => logger.warn({ module: "league-round" }, `upozornění na sezónní rozhodnutí ${t.id}`, e));
      }
    }
  } catch (e) {
    logger.error({ module: "league-round" }, "sezónní rozhodnutí", e);
  }
}

/** Ad-hoc události pro human týmy. */
async function runAdhocEvents(env: Bindings, db: D1Database, leagueId: string, gameWeek: number): Promise<void> {
  try {
    const { pickRandomAdhocEvent } = await import("./seasonal-events");
    const { createRng: createAdhocRng, cryptoSeed: cryptoSeedAdhoc } = await import("../generators/rng");
    const humanTeams = await db
      .prepare("SELECT t.id, t.league_id, v.district FROM teams t JOIN villages v ON t.village_id=v.id WHERE t.league_id = ? AND t.user_id <> 'ai'")
      .bind(leagueId)
      .all();
    const adhocSeasonRow = await db
      .prepare("SELECT MAX(number) AS n FROM seasons WHERE status = 'active'")
      .first<{ n: number }>()
      .catch((e) => {
        logger.warn({ module: "league-round" }, "adhoc season lookup failed", e);
        return null;
      });
    const adhocSeasonN = adhocSeasonRow?.n ?? null;
    if (adhocSeasonN == null) {
      logger.error({ module: "league-round" }, "adhoc events: žádná aktivní sezóna → přeskočeno (žádný tichý fallback na season 1)");
      return;
    }

    for (const ht of humanTeams.results) {
      const adhocRng = createAdhocRng(cryptoSeedAdhoc());
      const adhocEvent = pickRandomAdhocEvent(adhocRng, gameWeek, ht.district as string);
      if (!adhocEvent) continue;
      await db
        .prepare(
          "INSERT INTO seasonal_events (id, team_id, league_id, type, title, description, effects, choices, season, game_week, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
        )
        .bind(
          crypto.randomUUID(), ht.id, ht.league_id, adhocEvent.type, adhocEvent.title, adhocEvent.description,
          JSON.stringify(adhocEvent.effects), adhocEvent.choices ? JSON.stringify(adhocEvent.choices) : null, String(adhocSeasonN), adhocEvent.gameWeek,
        )
        .run()
        .catch((e) => logger.warn({ module: "league-round" }, "adhoc event insert failed", e));

      const { createNotification } = await import("../community/notifications");
      await createNotification(
        db, ht.id as string, "event", `${adhocEvent.title}`, adhocEvent.description ?? "Nová událost v klubu", "/udalosti",
        { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT, DB: db },
      ).catch((e) => logger.warn({ module: "league-round" }, "event notification failed", e));
    }
  } catch (e) {
    logger.error({ module: "league-round" }, "adhoc events failed", e);
  }
}

/** Smaže konverzace k zápasovému dni — posloužily svému účelu. */
async function cleanupMatchDayConversations(db: D1Database, calendarId: string): Promise<void> {
  try {
    const matchConvs = await db
      .prepare(
        "SELECT DISTINCT c.id, c.title FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.team_id IN (SELECT DISTINCT home_team_id FROM matches WHERE calendar_id = ? UNION SELECT DISTINCT away_team_id FROM matches WHERE calendar_id = ?) AND c.type = 'squad_group' AND c.title LIKE '⚽ vs %' AND m.metadata LIKE ?",
      )
      .bind(calendarId, calendarId, `%${calendarId}%`)
      .all<{ id: string; title: string | null }>()
      .catch((e) => {
        logger.warn({ module: "league-round" }, "Failed to fetch match conversations for cleanup", e);
        return { results: [] };
      });
    // DISTINCT: spojení přes zprávy vracelo chat jednou za každou jeho zprávu a úklid ho
    // pak mazal desítkykrát (na produ 260 až 700 dotazů a 50 až 140 s na kolo).
    const { rememberLateArrivals } = await import("../messaging/late-arrival");
    for (const conv of matchConvs.results) {
      await rememberLateArrivals(db, conv, new Date());
      await db.prepare("DELETE FROM messages WHERE conversation_id = ?").bind(conv.id).run()
        .catch((e) => logger.warn({ module: "league-round" }, "Failed to delete match messages", e));
      await db.prepare("DELETE FROM conversations WHERE id = ?").bind(conv.id).run()
        .catch((e) => logger.warn({ module: "league-round" }, "Failed to delete match conversation", e));
    }
  } catch (e) {
    logger.warn({ module: "league-round" }, "match conversation cleanup failed", e);
  }
}

/**
 * Údržba ligy po zápasovém ticku: spawn celebrity + AI inzeráty na trhu.
 *
 * Dřív běželo jako dvě další globální smyčky ve stejné invokaci jako zápasy
 * (index.ts). Teď je to per liga, takže to škáluje stejně jako zbytek.
 * Běží jen pro ligy s lidským týmem — stejně jako původní dotazy.
 */
export async function processLeagueMaintenance(
  env: Bindings,
  leagueId: string,
): Promise<{ celebritySpawned: boolean; listings: number; durationMs: number; queries: number }> {
  const startedAt = Date.now();
  const counter = { n: 0, hist: new Map<string, number>() };
  const db = countingDb(env.DB, counter);
  let celebritySpawned = false;
  let listings = 0;

  const hasHuman = await db
    .prepare("SELECT 1 FROM teams WHERE league_id = ? AND user_id != 'ai' LIMIT 1")
    .bind(leagueId)
    .first()
    .catch((e) => {
      logger.warn({ module: "league-round" }, "maintenance human check", e);
      return null;
    });
  if (!hasHuman) return { celebritySpawned, listings, durationMs: Date.now() - startedAt, queries: counter.n };

  // ── Celebrity spawn ──
  try {
    const { createRng, cryptoSeed } = await import("../generators/rng");
    const celebRng = createRng(cryptoSeed());
    const existing = await db
      .prepare("SELECT id FROM free_agents WHERE is_celebrity = 1 AND district = (SELECT district FROM leagues WHERE id = ?)")
      .bind(leagueId)
      .first()
      .catch((e) => {
        logger.error({ module: "league-round" }, "celeb check existing", e);
        return null;
      });
    const recent = existing
      ? null
      : await db
          .prepare("SELECT id FROM players WHERE is_celebrity = 1 AND team_id IN (SELECT id FROM teams WHERE league_id = ?)")
          .bind(leagueId)
          .first()
          .catch((e) => {
            logger.error({ module: "league-round" }, "celeb check recent", e);
            return null;
          });
    if (!existing && !recent && celebRng.random() < 0.004) {
      const { spawnCelebrity } = await import("./celebrity-spawn");
      const result = await spawnCelebrity(db, leagueId, celebRng);
      if (result) {
        celebritySpawned = true;
        logger.info({ module: "league-round" }, `celebrity spawned: ${result.name} (${result.type}) in league ${leagueId}`);
      }
    }
  } catch (e) {
    logger.error({ module: "league-round" }, "celebrity spawn failed", e);
  }

  // ── Virtual AI market activity (jen inzeráty — nabídky běží v transfer pressure ticku) ──
  try {
    const { createRng, cryptoSeed } = await import("../generators/rng");
    const marketRng = createRng(cryptoSeed());
    const { generateAiListings } = await import("../transfers/virtual-teams");
    const lg = await db
      .prepare("SELECT district FROM leagues WHERE id = ?")
      .bind(leagueId)
      .first<{ district: string }>()
      .catch((e) => {
        logger.error({ module: "league-round" }, "fetch league district for AI market", e);
        return null;
      });
    if (lg?.district) {
      listings = await generateAiListings(db, lg.district, leagueId, marketRng);
      if (listings > 0) logger.info({ module: "league-round" }, `AI market: ${lg.district} ${listings} listings`);
    }
  } catch (e) {
    logger.error({ module: "league-round" }, "AI market activity failed", e);
  }

  return { celebritySpawned, listings, durationMs: Date.now() - startedAt, queries: counter.n };
}


/**
 * Zápasy, jejichž zpracování spadlo po zápisu výsledku (běh zmizel uprostřed následků).
 * Těm bez statistik dopočítá oprava statistiky, stopky, zranění a finance z uložených
 * událostí; ostatní jen nahlásí. Dřív oprava existovala jen jako ruční admin endpoint.
 */
export async function repairHalfProcessedMatches(db: D1Database, limit = 5): Promise<Array<{ matchId: string; repaired: boolean; reason?: string }>> {
  const rows = await db.prepare(
    `SELECT m.id FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id
      WHERE m.status = 'simulated' AND m.aftermath_done_at IS NULL
        AND m.simulated_at > (SELECT MIN(aftermath_done_at) FROM matches)
        AND m.simulated_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-15 minutes')
        AND m.simulated_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days')
      ORDER BY m.simulated_at ASC LIMIT ?`,
  ).bind(limit).all<{ id: string }>()
    .catch((e) => { logger.warn({ module: "league-round" }, "hledání napůl zpracovaných zápasů", e); return { results: [] as Array<{ id: string }> }; });

  const out: Array<{ matchId: string; repaired: boolean; reason?: string }> = [];
  if (rows.results.length === 0) return out;
  const { repairMatchAftermath } = await import("../multiplayer/match-aftermath-repair");
  for (const row of rows.results) {
    const res = await repairMatchAftermath(db, row.id)
      .catch((e) => { logger.error({ module: "league-round" }, `oprava zápasu ${row.id}`, e); return { ok: false, reason: "oprava spadla" }; });
    // Značka i u zápasu, který opravit nejde (statistiky má, spadl později): příště se
    // už nezkouší, v logu a u hlídače zůstane jako chyba k ručnímu posouzení.
    await db.prepare("UPDATE matches SET aftermath_done_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND aftermath_done_at IS NULL")
      .bind(row.id).run()
      .catch((e) => logger.warn({ module: "league-round" }, `značka opravy zápasu ${row.id}`, e));
    if (res.ok) logger.warn({ module: "league-round" }, `zápas ${row.id} spadl uprostřed zpracování, následky dopočítány`);
    else logger.error({ module: "league-round" }, `zápas ${row.id} spadl uprostřed zpracování a nejde dopočítat: ${res.reason}`);
    out.push({ matchId: row.id, repaired: res.ok, reason: res.reason });
  }
  return out;
}
