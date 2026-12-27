/** Okresní ples: kdy a kde bude, pozvánka do Telefonu, odpovědi do uzávěrky a jedna připomínka. */

import { createNotification } from "../community/notifications";
import { pushEnvOf } from "../community/phone-push";
import { cupRoundDates } from "../cup/cup";
import { EVENT_PARTICIPANT_PREFIX, systemMessageStmts } from "../events/district-event-db";
import { eventIcon, isEventChoice, whenPhrase, type EventChoice } from "../events/district-event";
import { runOnce } from "../events/event-steps";
import { addDays, pragueDay } from "../golden-carp/calendar";
import { logger } from "../lib/logger";
import { activeSeasonNumber } from "../transfers/unrest";
import { ballTimes, LATEST_INVITE_DAYS_BEFORE, pickBallDay, type LeagueRound } from "./calendar";
import type { RaffleGift } from "./money";
import type { GuestKind } from "./scenes";
import { handleVoteReply } from "./vote";
import { BALL_COMMITTEE, BALL_SWITCH_KEY, BALL_TITLE, loadBall, loadGuests, M, type BallEnv, type BallRow } from "./store";

interface BallVenue {
  key: string;
  home: string;
  place: string;
  districts: readonly string[];
  /** S míň lidskými kluby se ples nekoná. */
  minClubs: number;
}

/**
 * Kdo s kým tančí. Vždy přesný výčet: okres, který tu není, pozvánku nedostane, dokud ho sem někdo nezapíše.
 * Podmínka „všichni kromě Prahy“ zvala do Prachatic i Českou Lípu (2026-12-27).
 */
export const BALLS: readonly BallVenue[] = [
  { key: "south", home: "Prachatice", place: "Kulturní dům Prachatice", districts: ["Prachatice", "Strakonice", "České Budějovice", "Český Krumlov"], minClubs: 1 },
  { key: "prague", home: "Praha", place: "Národní dům Smíchov", districts: ["Praha"], minClubs: 1 },
  { key: "lipa", home: "Česká Lípa", place: "Kulturní dům Crystal", districts: ["Česká Lípa"], minClubs: 4 },
];

/** Lidské áčko v běžící soutěži. */
const HUMAN_CLUB = `t.user_id IS NOT NULL AND t.user_id != 'ai' AND t.parent_team_id IS NULL
  AND (t.team_type IS NULL OR t.team_type != 'u21') AND COALESCE(l.waiting, 0) = 0`;

export const BALL_OPTIONS: Array<{ id: EventChoice; label: string; text: string }> = [
  { id: "with_players", label: "Jdu s klukama", text: "Přijdu a beru s sebou kluky!" },
  { id: "alone", label: "Jdu sám", text: "Přijdu, ale sám." },
  { id: "skip", label: "Nejdu", text: "Tentokrát nepřijdu." },
];

const DETAILS_LINK = { type: "guide", href: "/udalosti", label: "Otevřít Události" };
/** Do kdy jde odpověď měnit, do věty. */
const UNTIL = "do pátku do 18:00";

/** Pátek, na který ples v téhle sezóně vychází (null = už není kdy). */
export async function plannedBallDay(db: D1Database, seasonNumber: number): Promise<string | null> {
  const [rounds, cups] = await Promise.all([
    db.prepare(
      `SELECT sc.league_id AS leagueId, sc.game_week AS gameWeek, substr(sc.scheduled_at, 1, 10) AS day FROM season_calendar sc
        WHERE sc.season_number = ? AND sc.league_id IN (SELECT DISTINCT t.league_id FROM teams t JOIN leagues l ON l.id = t.league_id WHERE l.league_type = 'senior' AND ${HUMAN_CLUB})`,
    ).bind(seasonNumber).all<LeagueRound>(),
    db.prepare(
      `SELECT c.id, c.total_rounds, m.round, substr(m.scheduled_at, 1, 10) AS day FROM cup_competitions c LEFT JOIN cup_matches m ON m.cup_id = c.id
        WHERE c.season_number = ? GROUP BY c.id, m.round, day`,
    ).bind(seasonNumber).all<{ id: string; total_rounds: number; round: number | null; day: string | null }>(),
  ]);
  const busyDays = [...rounds.results.map((r) => r.day), ...cups.results.flatMap((r) => (r.day ? [r.day] : []))];
  // Další kola poháru vznikají až po odehrání předchozích, do té doby platí jejich plánovaný termín.
  for (const cupId of new Set(cups.results.map((r) => r.id))) {
    const own = cups.results.filter((r) => r.id === cupId);
    const drawn = Math.max(0, ...own.map((r) => r.round ?? 0));
    busyDays.push(...(await cupRoundDates(db, seasonNumber, own[0].total_rounds)).slice(drawn).map((at) => at.slice(0, 10)));
  }
  return pickBallDay({ rounds: rounds.results, busyDays });
}

/**
 * Založí plesy, které letos ještě nejsou a mají dost klubů. Podruhé v téže sezóně nic.
 * `day` = ruční spuštění na daný pátek.
 */
export async function announceBalls(env: BallEnv, now: Date, day?: string): Promise<string[]> {
  const db = env.DB;
  const season = await activeSeasonNumber(db);
  if (!season) return [];
  const known = new Set((await db.prepare("SELECT id FROM district_events WHERE kind = 'ball' AND season_number = ?").bind(season).all<{ id: string }>()).results.map((r) => r.id));
  const missing = BALLS.filter((ball) => !known.has(`ball-s${season}-${ball.key}`));
  if (!missing.length) return [];
  const clubs = await humanClubs(db);
  const ready = missing.filter((ball) => clubsAt(ball, clubs).length >= ball.minClubs);
  if (!ready.length) return [];

  if (!day) {
    if ((await env.CACHE_KV?.get(BALL_SWITCH_KEY)) === "off") return [];
    const planned = await plannedBallDay(db, season);
    if (!planned || now.toISOString() < ballTimes(planned).inviteAt) return [];
    if (pragueDay(now) > addDays(planned, -LATEST_INVITE_DAYS_BEFORE)) {
      // Když letos už nějaký ples je, jen se později sešel další okres. To není chyba a hlásilo by se to každou hodinu.
      if (!known.size) logger.warn({ module: M }, `ples ${planned} se už neohlásí, na odpověď by nebyl čas`);
      return [];
    }
    day = planned;
  }

  const created: string[] = [];
  for (const ball of ready) {
    const id = `ball-s${season}-${ball.key}`;
    const districts = [...new Set(clubsAt(ball, clubs).map((c) => c.district))].sort();
    const res = await db.prepare(
      `INSERT OR IGNORE INTO district_events (id, kind, district, districts, title, place, description, invitation, event_date, season_number, deadline_at)
       VALUES (?, 'ball', ?, ?, ?, ?, '', ?, ?, ?, ?)`,
    ).bind(id, ball.home, JSON.stringify(districts), BALL_TITLE, ball.place, inviteText(ball.place, day, now), day, season, ballTimes(day).deadlineAt).run();
    if (res.meta.changes) created.push(id);
  }
  // Staré tlačítko „Fotbalový ples“ by vedle skutečného plesu jen mátlo. Komu se ples nekoná, tomu zůstane.
  await db.prepare(
    `UPDATE seasonal_events SET status = 'resolved', chosen_choice_id = 'replaced' WHERE type = 'ples' AND season = ? AND status = 'pending'
       AND team_id IN (SELECT t.id FROM teams t JOIN villages v ON v.id = t.village_id WHERE v.district IN (SELECT value FROM json_each(?)))`,
  ).bind(String(season), JSON.stringify(ready.flatMap((ball) => ball.districts))).run().catch((e) => logger.error({ module: M }, "stará událost Ples se nezavřela", e));
  return created;
}

interface Club {
  id: string;
  district: string;
}

async function humanClubs(db: D1Database): Promise<Club[]> {
  return (await db.prepare(
    `SELECT t.id, v.district FROM teams t JOIN leagues l ON l.id = t.league_id JOIN villages v ON v.id = t.village_id WHERE ${HUMAN_CLUB} ORDER BY t.id`,
  ).all<Club>()).results;
}

const clubsAt = (ball: BallVenue, clubs: Club[]): Club[] => clubs.filter((c) => ball.districts.includes(c.district));

function inviteText(place: string, day: string, now: Date): string {
  return `Dobrý den, ${whenPhrase(day, pragueDay(now))} je okresní fotbalový ples. ${place}, hraje kapela a bude tombola. Přijdete? `
    + `Odpověď jde měnit ${UNTIL}. V sobotu dopoledne vám napíšeme, jak to dopadlo.`;
}

/** Pozve každý lidský klub ze zvaných okresů, který pozvánku ještě nemá: i ten, který přibyl po ohlášení. */
export async function inviteClubs(env: BallEnv, ball: BallRow, now: Date): Promise<number> {
  const db = env.DB;
  const venue = BALLS.find((b) => ball.id.endsWith(`-${b.key}`));
  if (!venue || now.toISOString() >= ball.deadline_at) return 0;
  const invited = new Set((await db.prepare("SELECT team_id FROM district_event_teams WHERE event_id = ?").bind(ball.id).all<{ team_id: string }>()).results.map((r) => r.team_id));
  const waiting = clubsAt(venue, await humanClubs(db)).filter((c) => !invited.has(c.id));
  if (!waiting.length) return 0;
  const text = inviteText(ball.place, ball.event_date, now);
  const pushEnv = pushEnvOf(db, env);
  let sent = 0;
  for (const club of waiting) {
    const convId = crypto.randomUUID();
    try {
      const fresh = await runOnce(db, ball.id, `invite:${club.id}`, [
        db.prepare(
          `INSERT INTO conversations (id, team_id, type, title, participant_id, ai_thread_active, pinned, unread_count, last_message_text, last_message_at, created_at)
           VALUES (?, ?, 'system', ?, ?, 1, 0, 0, '', strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
        ).bind(convId, club.id, BALL_COMMITTEE, `${EVENT_PARTICIPANT_PREFIX}${ball.id}`),
        ...systemMessageStmts(db, convId, BALL_COMMITTEE, text, true, { type: "district_event", eventId: ball.id, options: BALL_OPTIONS }),
        db.prepare("INSERT INTO district_event_teams (event_id, team_id, conv_id) VALUES (?, ?, ?)").bind(ball.id, club.id, convId),
      ]);
      if (!fresh) continue;
      sent++;
    } catch (e) {
      logger.error({ module: M, teamId: club.id }, "pozvánka na ples se neposlala", e);
      continue;
    }
    await createNotification(db, club.id, "event", `${eventIcon("ball", BALL_TITLE)} ${BALL_TITLE}`,
      `Pozvánka je v Telefonu. Ples je ${whenPhrase(ball.event_date, pragueDay(now))}, odpovědět můžeš ${UNTIL}.`, `/telefon/${convId}`, pushEnv,
    ).catch((e) => logger.warn({ module: M, teamId: club.id }, "upozornění na ples", e));
  }
  logger.info({ module: M }, `ples ${ball.id}: ${sent} pozvánek`);
  return sent;
}

/** Jedno oznámení tomu, kdo den před plesem ještě neodpověděl. */
export async function remindUndecided(env: BallEnv, ball: BallRow, now: Date): Promise<number> {
  const db = env.DB;
  const iso = now.toISOString();
  if (iso < ballTimes(ball.event_date).remindAt || iso >= ball.deadline_at) return 0;
  const rows = await db.prepare(
    `SELECT dt.team_id, dt.conv_id FROM district_event_teams dt JOIN teams t ON t.id = dt.team_id
      WHERE dt.event_id = ? AND dt.choice IS NULL AND dt.reminded_at IS NULL AND t.user_id IS NOT NULL AND t.user_id != 'ai'`,
  ).bind(ball.id).all<{ team_id: string; conv_id: string }>();
  const pushEnv = pushEnvOf(db, env);
  let sent = 0;
  for (const r of rows.results) {
    const claimed = await db.prepare("UPDATE district_event_teams SET reminded_at = ? WHERE event_id = ? AND team_id = ? AND reminded_at IS NULL AND choice IS NULL")
      .bind(iso, ball.id, r.team_id).run();
    if (!claimed.meta.changes) continue;
    await createNotification(db, r.team_id, "event", `${eventIcon("ball", BALL_TITLE)} Jdeš na ples?`,
      `${ball.place}, ${whenPhrase(ball.event_date, pragueDay(now))} večer. Odpovědět můžeš ještě v pátek do 18:00.`, `/telefon/${r.conv_id}`, pushEnv,
    ).then(() => { sent++; }).catch((e) => logger.warn({ module: M, teamId: r.team_id }, "připomínka plesu", e));
  }
  return sent;
}

// ── Odpověď trenéra ──

export interface BallAnswer {
  eventId: string;
  teamId: string;
  choice: EventChoice;
  gift: RaffleGift;
  guest: GuestKind | null;
}

const TOO_LATE = "Uzávěrka byla v pátek v 18:00, teď už odpověď změnit nejde.";

/** Uloží volbu. Platí jen před uzávěrkou; kdo nejde, nic nedává a nikoho nezve. */
export async function answerBall(db: D1Database, answer: BallAnswer, now: Date): Promise<{ ok: true } | { ok: false; error: string }> {
  const goes = answer.choice !== "skip";
  const guest = goes ? answer.guest : null;
  if (guest) {
    const guests = await loadGuests(db, answer.teamId);
    if (guest === "sponsor" && !guests.sponsor) return { ok: false, error: "Klub nemá hlavního sponzora, ke stolu pozvat nejde." };
    if (guest === "mayor" && !guests.mayor) return { ok: false, error: "Obec nemá starostu, ke stolu pozvat nejde." };
  }
  const saved = await db.prepare(
    `UPDATE district_event_teams SET choice = ?, raffle_gift = ?, guest = ?, chosen_at = ?
      WHERE event_id = ? AND team_id = ?
        AND EXISTS (SELECT 1 FROM district_events e WHERE e.id = event_id AND e.kind = 'ball' AND e.status = 'announced' AND e.deadline_at > ?)`,
  ).bind(answer.choice, goes ? answer.gift : 0, guest, now.toISOString(), answer.eventId, answer.teamId, now.toISOString()).run();
  if (saved.meta.changes) return { ok: true };
  const invited = await db.prepare("SELECT 1 AS x FROM district_event_teams dt JOIN district_events e ON e.id = dt.event_id WHERE dt.event_id = ? AND dt.team_id = ? AND e.kind = 'ball'")
    .bind(answer.eventId, answer.teamId).first();
  return { ok: false, error: invited ? TOO_LATE : "Na tenhle ples klub pozvánku nemá." };
}

/** Odpověď vlastními slovy. null = není poznat, jak se trenér rozhodl. */
export function classifyBallReply(text: string): EventChoice | null {
  // „Proč ne“ je souhlas a „nejdu sám“ znamená, že jde i s někým: ani jedno není odmítnutí.
  const t = text.toLowerCase().replace(/pro[čc] ne(?!\p{L})/gu, " ").replace(/(nejd|nep[řr]ijd|nedoraz)\p{L}* s[aá]m\p{L}*/gu, " ");
  if (/(^|[^\p{L}])(ne|nep[řr]ijd\p{L}*|nejd\p{L}*|nedoraz\p{L}*|nem[uů][žz]\p{L}*|vynech\p{L}*|bez n[aá]s)(?=[^\p{L}]|$)/u.test(t)) return "skip";
  if (/(kluk|hr[aá][čc]|part[ouy]|v[šs]ichni|kabin|mu[žz]stv|t[ýy]mem)/.test(t)) return "with_players";
  if (/(^|[^\p{L}])(ano|jo|jasn[eě]|p[řr]ijd\p{L}*|doraz\p{L}*|jdu|jdeme|po[čc][ií]tejte|s[aá]m|sama)(?=[^\p{L}]|$)/u.test(t)) return "alone";
  return null;
}

const CONFIRMED: Record<EventChoice, string> = {
  with_players: `Počítáme s vámi i s klukama. Cenu do tomboly a hosta ke stolu vyberete v Událostech, jde to ${UNTIL}.`,
  alone: `Počítáme s vámi. Cenu do tomboly a hosta ke stolu vyberete v Událostech, jde to ${UNTIL}.`,
  skip: "Škoda. Kdo z kluků bude chtít, ten dorazí i bez vás.",
};

/** SMS výboru plesu: tlačítko, nebo vlastní slova. Cena a host zůstanou, jak byly. */
export async function handleBallReply(db: D1Database, args: { eventId: string; teamId: string; convId: string; text: string; optionId: string | null }, now: Date): Promise<void> {
  const ball = await loadBall(db, args.eventId);
  // Po plese jde ve stejném vlákně už jen o krále.
  if (ball && ball.status !== "announced") return handleVoteReply(db, { ...args, ball }, now);
  const say = (body: string, metadata?: Record<string, unknown>) => db.batch(systemMessageStmts(db, args.convId, BALL_COMMITTEE, body, true, metadata));
  const choice = isEventChoice(args.optionId) ? args.optionId : classifyBallReply(args.text);
  if (!choice) {
    if (ball && now.toISOString() >= ball.deadline_at) await say(TOO_LATE);
    else await say("Teď nevíme, jestli s vámi máme počítat. Jdete s klukama, sám, nebo vůbec?", { type: "district_event", eventId: args.eventId, options: BALL_OPTIONS });
    return;
  }
  const before = await db.prepare("SELECT raffle_gift, guest FROM district_event_teams WHERE event_id = ? AND team_id = ?")
    .bind(args.eventId, args.teamId).first<{ raffle_gift: RaffleGift; guest: GuestKind | null }>();
  const result = await answerBall(db, { eventId: args.eventId, teamId: args.teamId, choice, gift: before?.raffle_gift ?? 0, guest: before?.guest ?? null }, now);
  await say(result.ok ? CONFIRMED[choice] : result.error, result.ok && choice !== "skip" ? DETAILS_LINK : undefined);
}
