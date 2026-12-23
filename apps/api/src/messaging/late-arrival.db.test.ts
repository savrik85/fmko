/**
 * Pozdní příchod z kabiny zápasu v osobním chatu.
 *
 * M. Jelínek (Čkyně, 23. 12.) v kabině napsal, že dorazí později, protože veze babičku
 * z nemocnice. V soukromém chatu o tom nevěděl.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { buildSystemPrompt } from "./ai-player-chat";
import { loadPlayerSnapshot, loadUpcomingAbsences, loadUpcomingReplies } from "./ai-player-spawn";
import { recentLateArrivalFrom, rememberLateArrivals } from "./late-arrival";

let miniflare: Miniflare;
let db: D1Database;
const now = new Date("2026-12-23T13:00:00Z");
const GRANDMA = "Dorazím trochu později, vezu babičku z nemocnice";

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
  for (const sql of [
    "CREATE TABLE teams (id TEXT PRIMARY KEY, game_date TEXT)",
    "CREATE TABLE conversations (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT)",
    "CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, sender_type TEXT, sender_id TEXT, body TEXT, metadata TEXT, sent_at TEXT)",
    "CREATE TABLE season_calendar (id TEXT PRIMARY KEY, scheduled_at TEXT, status TEXT)",
    "CREATE TABLE matches (id TEXT PRIMARY KEY, calendar_id TEXT, league_id TEXT, home_team_id TEXT, away_team_id TEXT, status TEXT, created_at TEXT)",
    "CREATE TABLE players (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT, age INTEGER, position TEXT, personality TEXT, life_context TEXT)",
  ]) await db.prepare(sql).run();
  await db.batch([
    db.prepare("INSERT INTO teams VALUES ('ckyne', '2026-12-23T16:00:00.000Z')"),
    db.prepare("INSERT INTO season_calendar VALUES ('cal-today', '2026-12-23T17:00:00.000Z', 'scheduled'), ('cal-played', '2026-12-22T17:00:00.000Z', 'simulated')"),
    db.prepare("INSERT INTO conversations VALUES ('cabin', 'ckyne', 'squad_group', '⚽ vs SK Lhenice'), ('old-cabin', 'ckyne', 'squad_group', '⚽ vs FK Volary')"),
  ]);
});

afterAll(async () => {
  await miniflare.dispose();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM messages"),
    db.prepare("DELETE FROM players"),
    db.prepare(`INSERT INTO players VALUES ('jelinek', 'Martin', 'Jelínek', 22, 'MID', '{}', '{"morale":60}'), ('novak', 'Jan', 'Novák', 25, 'DEF', '{}', '{"morale":60}')`),
  ]);
});

const say = (id: string, playerId: string, body: string, meta: Record<string, unknown>, sentAt: string, cabin = "cabin") =>
  db.prepare("INSERT INTO messages VALUES (?, ?, 'player', ?, ?, ?, ?)")
    .bind(id, cabin, playerId, body, JSON.stringify({ type: "attendance", calendarId: "cal-today", timing: "day_before", ...meta }), sentAt).run();

const snapshot = async (id: string) => {
  const replies = await loadUpcomingReplies(db, "ckyne", now);
  const row = await db.prepare("SELECT * FROM players WHERE id = ?").bind(id).first<Record<string, unknown>>();
  return loadPlayerSnapshot(row!, {
    matchId: null, lastOutcome: null, teamStreak: 0, squad: null, stats: new Map(),
    upcomingAbsences: replies.absences, lateArrivals: replies.late,
  });
};

describe("před zápasem", () => {
  it("osobní chat zná pozdní příchod i jeho důvod a není to omluvenka", async () => {
    await say("m1", "jelinek", GRANDMA, { response: "yes", late: true }, "2026-12-22 03:15:00");
    await say("m2", "novak", "Jsem tam!", { response: "yes" }, "2026-12-22 03:15:10");
    const p = await snapshot("jelinek");
    expect(p.lateArrival).toEqual({ text: GRANDMA, when: "dnes", opponent: "SK Lhenice" });
    expect(p.upcomingAbsence).toBeUndefined();
    expect(await loadUpcomingAbsences(db, "ckyne", now)).toBeUndefined();
    expect((await snapshot("novak")).lateArrival).toBeUndefined();

    const prompt = buildSystemPrompt(p, { teamName: "FK FORPSI Čkyně" });
    expect(prompt).toContain("Na dnešní zápas proti SK Lhenice PŘIJDEŠ, jen dorazíš později");
    expect(prompt).toContain(`„${GRANDMA}“`);
    expect(prompt).toContain("NIKDY netvrď, že nevíš, o čem trenér mluví");
  });

  it("ráno v den zápasu se omluvil úplně: platí omluvenka, pozdní příchod ne", async () => {
    await say("m1", "jelinek", GRANDMA, { response: "yes", late: true }, "2026-12-22 03:15:00");
    await say("m2", "jelinek", "Zaspal jsem", { response: "no", timing: "match_day" }, "2026-12-23 03:15:00");
    const p = await snapshot("jelinek");
    expect(p.lateArrival).toBeUndefined();
    expect(p.upcomingAbsence?.text).toBe("Zaspal jsem");
  });

  it("odehraný zápas ze staré kabiny už neplatí", async () => {
    await say("m1", "jelinek", GRANDMA, { response: "yes", late: true, calendarId: "cal-played" }, "2026-12-22 03:15:00", "old-cabin");
    expect((await snapshot("jelinek")).lateArrival).toBeUndefined();
  });
});

describe("po zápase", () => {
  it("kabina se smaže, ale hráč si pozdní příchod pár dní pamatuje", async () => {
    await say("m1", "jelinek", GRANDMA, { response: "yes", late: true }, "2026-12-22 03:15:00");
    await say("m2", "novak", "Budu tam, jen o čtvrt hodiny později", { response: "yes", late: true }, "2026-12-22 03:15:10");
    await say("m3", "novak", "Zaspal jsem", { response: "no", timing: "match_day" }, "2026-12-23 03:15:00");
    await rememberLateArrivals(db, { id: "cabin", title: "⚽ vs SK Lhenice" }, new Date());
    await db.prepare("DELETE FROM messages").run();

    const p = await snapshot("jelinek");
    expect(p.recentLateArrival).toEqual({ text: GRANDMA, opponent: "SK Lhenice" });
    expect(p.morale).toBe(60);
    const prompt = buildSystemPrompt(p, { teamName: "FK FORPSI Čkyně" });
    expect(prompt).toContain("Na poslední zápas proti SK Lhenice jsi dorazil později");
    expect(prompt).toContain(`„${GRANDMA}“`);
    // Kdo nakonec nepřišel vůbec, pozdě nedorazil.
    expect((await snapshot("novak")).recentLateArrival).toBeUndefined();
  });

  it("po třech dnech se o tom nemluví", () => {
    const raw = { text: GRANDMA, opponent: "SK Lhenice", at: "2026-12-23T17:10:00.000Z" };
    expect(recentLateArrivalFrom(raw, Date.parse("2026-12-26T17:00:00Z"))).toEqual({ text: GRANDMA, opponent: "SK Lhenice" });
    expect(recentLateArrivalFrom(raw, Date.parse("2026-12-26T18:00:00Z"))).toBeUndefined();
    expect(recentLateArrivalFrom(undefined)).toBeUndefined();
  });
});
