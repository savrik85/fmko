/**
 * Hlídač kola: odehrané kolo bez dokončené agendy (2026-12-03 chyběl Zpravodaj) se najde,
 * dokončené kolo, čerstvý běh a staré kolo se nechají být. Hráči z U21 se vrátí i po
 * náhradním dohrání.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { findLeaguesWithOpenAgenda, finishRecoveredRound } from "./league-round";

let miniflare: Miniflare;
let db: D1Database;
const store = new Map<string, string>();
const kv = {
  get: async (key: string, type?: string) => { const v = store.get(key); return v === undefined ? null : type === "json" ? JSON.parse(v) : v; },
  put: async (key: string, value: string) => { store.set(key, value); },
};
const env = () => ({ DB: db, CACHE_KV: kv }) as never;
const now = new Date();
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

beforeAll(async () => {
  miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await miniflare.getD1Database("DB");
  for (const sql of [
    "CREATE TABLE season_calendar (id TEXT PRIMARY KEY, league_id TEXT, scheduled_at TEXT, status TEXT, locked_at TEXT, season_number INTEGER, game_week INTEGER)",
    "CREATE TABLE leagues (id TEXT PRIMARY KEY, league_type TEXT, waiting INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT, league_id TEXT, game_date TEXT, team_type TEXT, parent_team_id TEXT)",
    "CREATE TABLE players (id TEXT PRIMARY KEY, team_id TEXT, parent_club_id TEXT, next_match_return INTEGER, u21_return_week INTEGER)",
    "CREATE TABLE matches (id TEXT PRIMARY KEY, calendar_id TEXT, home_team_id TEXT, away_team_id TEXT, home_score INTEGER, away_score INTEGER, status TEXT)",
    "CREATE TABLE news (id TEXT PRIMARY KEY, league_id TEXT, type TEXT, headline TEXT, body TEXT, game_week INTEGER, created_at TEXT)",
    "CREATE TABLE coach_interviews (id TEXT PRIMARY KEY, match_calendar_id TEXT, status TEXT, kind TEXT)",
  ]) await db.prepare(sql).run();
}, 30_000);

afterAll(async () => { await miniflare.dispose(); });

beforeEach(async () => {
  store.clear();
  for (const t of ["season_calendar", "leagues", "teams", "players", "matches", "news", "coach_interviews"]) await db.prepare(`DELETE FROM ${t}`).run();
});

const round = (id: string, leagueId: string, status: string, scheduledAt: string, lockedAt: string | null) =>
  db.prepare("INSERT INTO season_calendar VALUES (?, ?, ?, ?, ?, 3, 12)").bind(id, leagueId, scheduledAt, status, lockedAt).run();

describe("hlídač kola", () => {
  it("najde jen odehrané kolo bez agendy a bez pulsu", async () => {
    for (const l of ["open", "fresh", "done", "old", "locked"]) {
      await db.prepare("INSERT INTO teams (id, name, user_id, league_id, game_date, team_type) VALUES (?, ?, 'ai', ?, '2026-12-03T16:00:00.000Z', 'senior')").bind(`t-${l}`, l, l).run();
    }
    await round("c-open", "open", "simulated", ago(40), ago(10));
    await round("c-fresh", "fresh", "simulated", ago(40), ago(2));
    await round("c-done", "done", "simulated", ago(40), ago(10));
    await round("c-old", "old", "simulated", ago(60 * 30), ago(60 * 30));
    await round("c-locked", "locked", "lineup_locked", ago(40), ago(10));
    store.set("round-finished:c-done", ago(5));
    expect(await findLeaguesWithOpenAgenda(env(), now)).toEqual([{ leagueId: "open", gameDate: "2026-12-03T16:00:00.000Z" }]);
  });

  it("po náhradním dohrání kola U21 se hráči vrátí do áčka", async () => {
    await db.batch([
      db.prepare("INSERT INTO leagues (id, league_type) VALUES ('lg', 'u21')"),
      db.prepare("INSERT INTO teams (id, name, user_id, league_id, game_date, team_type) VALUES ('u1', 'Lhenice U21', 'ai', 'lg', '2026-12-03', 'u21')"),
      db.prepare("INSERT INTO teams (id, name, user_id, league_id, game_date, team_type) VALUES ('u2', 'Volary U21', 'ai', 'lg', '2026-12-03', 'u21')"),
      db.prepare("INSERT INTO matches VALUES ('m', 'c', 'u1', 'u2', 1, 0, 'simulated')"),
      db.prepare("INSERT INTO players (id, team_id, parent_club_id, next_match_return) VALUES ('p1', 'u1', 'a1', 1), ('p2', 'u1', 'a1', 0)"),
    ]);
    await round("c", "lg", "simulated", ago(40), ago(10));
    expect(await finishRecoveredRound(env(), "c")).toEqual({ ok: true, matches: 1 });
    const rows = await db.prepare("SELECT id, team_id, next_match_return AS flag FROM players ORDER BY id").all();
    expect(rows.results).toEqual([{ id: "p1", team_id: "a1", flag: 0 }, { id: "p2", team_id: "u1", flag: 0 }]);
  });
});
