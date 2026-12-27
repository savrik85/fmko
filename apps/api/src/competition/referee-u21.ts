/**
 * Přeřazení rozhodčího na U21: trest komisaře mezi stopkou a vyškrtnutím.
 *
 * Stopka i vyškrtnutí sudího jen odstaví od dospělých. Tady má šanci se vrátit
 * dřív: na U21 dostane zápas každé kolo a po čtyřech s dobrou známkou je zpátky.
 *
 * Trest patří grémiu okresu, platí tedy v přeboru i ve III. třídě, a na rozdíl od
 * stopky i v poháru a na turnajích. `until_week` je kolo řídící soutěže, u ostatních
 * soutěží se porovnává jeho den, protože čísla kol se mezi nimi můžou rozejít.
 */

import { createNotification } from "../community/notifications";
import { logger } from "../lib/logger";
import { changeTrust, TRUST } from "../referees/trust";
import { governingLeagueId } from "./rules";

const M = "referee-u21";

/** Na kolik kol dospělých sudí zmizí, když se nevrátí dřív. */
export const U21_TERM_ROUNDS = 8;
/** Kolik posledních zápasů U21 rozhoduje o návratu a s jakým průměrem. */
export const U21_RETURN_MATCHES = 4;
export const U21_RETURN_GRADE = 2.5;
export const MAX_U21_TERMS_PER_SEASON = 2;

const TERMS_USED_UP = "Na U21 jde za sezónu přeřadit nejvýš dva rozhodčí a oba už jsi využil.";
const SEASON_OVER = "Letos už se žádné další kolo nelosuje, trest by neměl od čeho běžet.";

export interface U21Window {
  fromWeek: number;
  untilWeek: number;
  /** Den posledního kola trestu. */
  untilAt: string;
  rounds: number;
}

/** Která kola řídící soutěže by trest zabral, kdyby začal teď. null = už není co. */
export async function u21Window(db: D1Database, leagueId: string, seasonNumber: number): Promise<U21Window | null> {
  const governingId = await governingLeagueId(db, leagueId);
  const rows = await db.prepare(
    `SELECT sc.game_week, sc.scheduled_at FROM season_calendar sc
      WHERE sc.league_id = ? AND sc.season_number = ? AND sc.status = 'scheduled'
        AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id AND m.referee_id IS NOT NULL)
      ORDER BY sc.game_week LIMIT ?`
  ).bind(governingId, seasonNumber, U21_TERM_ROUNDS).all<{ game_week: number; scheduled_at: string }>()
    .catch((e) => { logger.warn({ module: M }, "kola pro přeřazení na U21", e); return null; });
  const rounds = rows?.results ?? [];
  if (rounds.length === 0) return null;
  const last = rounds[rounds.length - 1];
  return { fromWeek: rounds[0].game_week, untilWeek: last.game_week, untilAt: last.scheduled_at, rounds: rounds.length };
}

/** Kdo je teď přeřazený na U21. S `matchDay` jen ti, kterým trest v ten den ještě běží. */
export async function movedToU21(
  db: D1Database, leagueId: string, seasonNumber: number, matchDay?: string,
): Promise<Set<string>> {
  const governingId = await governingLeagueId(db, leagueId);
  const rows = await db.prepare(
    `SELECT t.referee_id FROM competition_referee_u21_terms t
      WHERE t.league_id = ?1 AND t.season_number = ?2 AND t.status = 'active'
        AND (?3 IS NULL OR ?3 <= (SELECT sc.scheduled_at FROM season_calendar sc
              WHERE sc.league_id = t.league_id AND sc.season_number = t.season_number AND sc.game_week = t.until_week))`
  ).bind(governingId, seasonNumber, matchDay ?? null).all<{ referee_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "přeřazení na U21", e); return null; });
  return new Set((rows?.results ?? []).map((r) => r.referee_id));
}

/** Totéž pro pohár a turnaje, které znají jen okres, ne soutěž. Loňský trest neplatí. */
export async function movedInDistrict(db: D1Database, district: string): Promise<Set<string>> {
  const rows = await db.prepare(
    `SELECT t.referee_id FROM competition_referee_u21_terms t JOIN leagues l ON l.id = t.league_id
      WHERE l.district = ? AND t.status = 'active'
        AND t.season_number = (SELECT MAX(sc.season_number) FROM season_calendar sc WHERE sc.league_id = t.league_id)`
  ).bind(district).all<{ referee_id: string }>()
    .catch((e) => { logger.warn({ module: M }, `přeřazení na U21 v okrese ${district}`, e); return null; });
  return new Set((rows?.results ?? []).map((r) => r.referee_id));
}

/** Blíž než tolik dní u sebe leží jen zápasy téhož kola, mezi koly jsou aspoň tři. */
const SAME_ROUND_DAYS = 2.5;

/**
 * Los U21: přeřazený má v každém kole právě jeden zápas. Okres může mít U21 dvě
 * a každá hraje jiný den, takže kdo už v tomhle kole pískal, má ve druhé volno.
 * Kolo se pozná podle dne, čísla kol se mezi soutěžemi můžou rozejít.
 */
export async function u21Duty(
  db: D1Database, cal: { district: string; season_number: number; scheduled_at: string },
): Promise<{ first: string[]; done: Set<string> }> {
  const moved = await movedInDistrict(db, cal.district);
  if (moved.size === 0) return { first: [], done: new Set() };
  const rows = await db.prepare(
    `SELECT DISTINCT m.referee_id FROM matches m
       JOIN season_calendar sc ON sc.id = m.calendar_id JOIN leagues l ON l.id = sc.league_id
      WHERE m.referee_id IN (SELECT value FROM json_each(?)) AND l.league_type = 'u21'
        AND sc.season_number = ? AND ABS(julianday(sc.scheduled_at) - julianday(?)) < ?`
  ).bind(JSON.stringify([...moved]), cal.season_number, cal.scheduled_at, SAME_ROUND_DAYS).all<{ referee_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "kdo z přeřazených už v kole U21 pískal", e); return null; });
  const done = new Set((rows?.results ?? []).map((r) => r.referee_id));
  return { first: [...moved].filter((id) => !done.has(id)).sort(), done };
}

interface TermRow {
  id: string; referee_id: string; league_id: string; season_number: number; until_week: number; reason: string;
  issued_by_team_id: string; issued_by_user_id: string; game_date: string;
}

export interface U21Term {
  refereeId: string;
  untilWeek: number;
  reason: string;
  /** Kolik zápasů U21 už od trestu odpískal, nejvýš tolik, kolik jich rozhoduje. */
  played: number;
  average: number | null;
}

/** Známky posledních zápasů U21 od začátku trestu, nejvýš tolik, kolik jich rozhoduje. */
async function youthForm(db: D1Database, t: TermRow): Promise<{ played: number; average: number | null }> {
  const rows = await db.prepare(
    `SELECT m.referee_grade AS grade FROM matches m
       JOIN season_calendar sc ON sc.id = m.calendar_id JOIN leagues l ON l.id = sc.league_id
      WHERE m.referee_id = ? AND m.status = 'simulated' AND m.referee_grade IS NOT NULL
        AND l.league_type = 'u21' AND sc.season_number = ? AND sc.scheduled_at > ?
      ORDER BY sc.scheduled_at DESC LIMIT ?`
  ).bind(t.referee_id, t.season_number, t.game_date, U21_RETURN_MATCHES).all<{ grade: number }>();
  const grades = rows.results.map((r) => r.grade);
  if (grades.length === 0) return { played: 0, average: null };
  // Na setiny, ať rozhoduje totéž číslo, které komisař vidí.
  return { played: grades.length, average: Math.round(grades.reduce((a, b) => a + b, 0) / grades.length * 100) / 100 };
}

const TERM_COLUMNS = `t.id, t.referee_id, t.league_id, t.season_number, t.until_week, t.reason,
  t.issued_by_team_id, t.issued_by_user_id, t.game_date`;

/** Běžící přeřazení i s tím, jak se sudímu na U21 daří. */
export async function activeU21Terms(db: D1Database, leagueId: string, seasonNumber: number): Promise<U21Term[]> {
  const governingId = await governingLeagueId(db, leagueId);
  try {
    const rows = await db.prepare(
      `SELECT ${TERM_COLUMNS} FROM competition_referee_u21_terms t
        WHERE t.league_id = ? AND t.season_number = ? AND t.status = 'active'`
    ).bind(governingId, seasonNumber).all<TermRow>();
    return await Promise.all(rows.results.map(async (t) => ({
      refereeId: t.referee_id, untilWeek: t.until_week, reason: t.reason, ...await youthForm(db, t),
    })));
  } catch (e) {
    logger.warn({ module: M }, "běžící přeřazení na U21", e);
    return [];
  }
}

export async function u21TermsUsed(db: D1Database, leagueId: string, seasonNumber: number, teamId: string): Promise<number> {
  const row = await db.prepare(
    "SELECT COUNT(*) AS n FROM competition_referee_u21_terms WHERE league_id = ? AND season_number = ? AND issued_by_team_id = ?"
  ).bind(await governingLeagueId(db, leagueId), seasonNumber, teamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "využitá přeřazení na U21", e); return null; });
  return row?.n ?? 0;
}

/** Co brání přeřazení kohokoli: vyčerpaný počet, konec sezóny nebo krátká listina. null = nic. */
export async function u21Block(
  db: D1Database, o: { leagueId: string; seasonNumber: number; district: string; used: number; window: U21Window | null },
): Promise<string | null> {
  if (o.used >= MAX_U21_TERMS_PER_SEASON) return TERMS_USED_UP;
  if (!o.window) return SEASON_OVER;
  const { MIN_ACTIVE_REFEREES } = await import("./referee-bans");
  const { usableForWeek } = await import("./referee-roster");
  const left = await usableForWeek(db, o.leagueId, o.seasonNumber, o.district, o.window.fromWeek) - 1;
  if (left >= MIN_ACTIVE_REFEREES) return null;
  return `Pro ligu dospělých by zbylo jen ${left} rozhodčích, minimum je ${MIN_ACTIVE_REFEREES}.`;
}

export interface MoveOpts {
  leagueId: string;
  seasonNumber: number;
  district: string;
  refereeId: string;
  reason: string;
  teamId: string;
  userId: string;
  gameDate: string;
}

export type MoveResult =
  | { ok: true; fromWeek: number; untilWeek: number; remaining: number }
  | { ok: false; reason: string };

/** Co brání přeřazení právě tohohle sudího. */
async function refereeBlock(db: D1Database, o: MoveOpts, fromWeek: number): Promise<string | null> {
  const ref = await db.prepare("SELECT licence FROM referees WHERE id = ? AND district = ? AND status = 'active'")
    .bind(o.refereeId, o.district).first<{ licence: string | null }>();
  if (!ref) return "Takový rozhodčí na listině není.";
  const { bannedIds } = await import("./referee-bans");
  if ((await bannedIds(db, o.leagueId, o.seasonNumber)).has(o.refereeId)) return "Z listiny je vyškrtnutý, ligu dospělých letos už nepíská.";
  if ((await movedToU21(db, o.leagueId, o.seasonNumber)).has(o.refereeId)) return "Na U21 už je.";
  const { activePauses } = await import("./referee-roster");
  const pause = (await activePauses(db, o.leagueId, o.seasonNumber, fromWeek)).find((p) => p.refereeId === o.refereeId);
  if (pause) return `Nejdřív mu musí doběhnout stopka, má ji do ${pause.untilWeek}. kola.`;
  if (ref.licence === "C") return "S licencí C má pískat jen U21, trest by nic nezměnil.";
  return null;
}

/** Pošle sudího na U21. Zápas, který mu los už přidělil, ještě odpíská. */
export async function moveToU21(db: D1Database, opts: MoveOpts): Promise<MoveResult> {
  const o = { ...opts, leagueId: await governingLeagueId(db, opts.leagueId) };
  const [window, used] = await Promise.all([
    u21Window(db, o.leagueId, o.seasonNumber), u21TermsUsed(db, o.leagueId, o.seasonNumber, o.teamId),
  ]);
  const blocked = await u21Block(db, { ...o, used, window });
  if (blocked || !window) return { ok: false, reason: blocked ?? SEASON_OVER };
  const reason = await refereeBlock(db, o, window.fromWeek);
  if (reason) return { ok: false, reason };

  // Počet se hlídá ještě jednou v zápisu a druhý trest naráz zastaví unikátní index.
  const saved = await db.prepare(
    `INSERT OR IGNORE INTO competition_referee_u21_terms
       (id, league_id, referee_id, season_number, from_week, until_week, reason, issued_by_team_id, issued_by_user_id, game_date)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
      WHERE (SELECT COUNT(*) FROM competition_referee_u21_terms
              WHERE league_id = ?2 AND season_number = ?4 AND issued_by_team_id = ?8) < ?11`
  ).bind(crypto.randomUUID(), o.leagueId, o.refereeId, o.seasonNumber, window.fromWeek, window.untilWeek,
    o.reason, o.teamId, o.userId, o.gameDate, MAX_U21_TERMS_PER_SEASON).run();
  if ((saved.meta?.changes ?? 0) === 0) return { ok: false, reason: "Listina se mezitím změnila, načti stránku znovu." };

  await changeTrust(db, {
    refereeId: o.refereeId, userId: o.userId, delta: TRUST.u21, reason: "Poslat mě za trest k U21, to si budu pamatovat.",
  });
  logger.info({ module: M }, `soutěž ${o.leagueId}: rozhodčí ${o.refereeId} píská U21, nejpozději do ${window.untilWeek}. kola`);
  return { ok: true, fromWeek: window.fromWeek, untilWeek: window.untilWeek, remaining: MAX_U21_TERMS_PER_SEASON - used - 1 };
}

/** Po odehraném kole vrátí ty, kdo si to na U21 zasloužili nebo jim trest doběhl. Opakovaný běh nic nezmění. */
export async function settleU21Terms(db: D1Database, calendarId: string): Promise<number> {
  const round = await db.prepare(
    `SELECT sc.league_id, sc.season_number, sc.game_week, COALESCE(l.league_type, 'senior') AS league_type, l.district
       FROM season_calendar sc JOIN leagues l ON l.id = sc.league_id WHERE sc.id = ?`
  ).bind(calendarId).first<{ league_id: string; season_number: number; game_week: number; league_type: string; district: string }>();
  if (!round) return 0;

  const { normalizeDistrict } = await import("../referees/referee-generator");
  const terms = await db.prepare(
    `SELECT ${TERM_COLUMNS} FROM competition_referee_u21_terms t JOIN leagues l ON l.id = t.league_id
      WHERE t.status = 'active' AND t.season_number = ? AND l.district = ?`
  ).bind(round.season_number, normalizeDistrict(round.district)).all<TermRow>();

  const { bannedIds } = await import("./referee-bans");
  let ended = 0;
  for (const t of terms.results) {
    // Koho mezitím vyškrtli, ten se k dospělým nevrací: trest skončí bez zprávy.
    if ((await bannedIds(db, t.league_id, t.season_number)).has(t.referee_id)) await closeTerm(db, t.id, "expired", null);
    else if (round.league_type === "u21") {
      const form = await youthForm(db, t);
      if (form.played < U21_RETURN_MATCHES || form.average === null || form.average > U21_RETURN_GRADE) continue;
      if (!await endTerm(db, t, "returned", form.average)) continue;
      await changeTrust(db, {
        refereeId: t.referee_id, userId: t.issued_by_user_id, delta: TRUST.u21Returned, reason: "Na U21 to klaplo a jsem zpátky u dospělých.",
      });
      ended++;
    } else if (round.league_id === t.league_id && round.game_week >= t.until_week) {
      if (await endTerm(db, t, "expired", null)) ended++;
    }
  }
  return ended;
}

type EndStatus = "returned" | "expired";

/** false = trest už mezitím skončil. */
async function closeTerm(db: D1Database, id: string, status: EndStatus, average: number | null): Promise<boolean> {
  const res = await db.prepare(
    "UPDATE competition_referee_u21_terms SET status = ?, return_average = ? WHERE id = ? AND status = 'active'"
  ).bind(status, average, id).run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Ukončí trest a dá vědět klubu, který ho uložil. */
async function endTerm(db: D1Database, t: TermRow, status: EndStatus, average: number | null): Promise<boolean> {
  if (!await closeTerm(db, t.id, status, average)) return false;

  const { refereeFullName } = await import("../referees/referee-generator");
  const ref = await db.prepare("SELECT first_name, last_name, nickname FROM referees WHERE id = ?")
    .bind(t.referee_id).first<{ first_name: string; last_name: string; nickname: string | null }>();
  const how = average === null
    ? "trest na U21 doběhl"
    : `poslední ${U21_RETURN_MATCHES} zápasy na U21 s průměrem ${average.toFixed(2).replace(".", ",")}`;
  await createNotification(db, t.issued_by_team_id, "event", "Rozhodčí se vrací k dospělým",
    `${ref ? refereeFullName(ref) : "Rozhodčí"}: ${how}.`, "/soutez")
    .catch((e) => logger.warn({ module: M }, `zpráva o návratu rozhodčího ${t.referee_id}`, e));
  return true;
}
