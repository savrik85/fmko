/**
 * Místo v lize musí být všude stejné, na skutečné D1 (Miniflare, všechny migrace).
 *
 * 20. 12. 2026 měla Jitona Spůle v liště 3. místo a v náhledu zápasu, v sázkách a ve vývoji
 * pozice 2. místo: měla stejně bodů a lepší skóre než Greenwatt, ale prohrála vzájemný zápas.
 * Stránka Fanoušci navíc sčítala body ze všech sezón.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import { teamStandings } from "../betting/board";
import type { Bindings } from "../index";
import { nactiFormuKlubu, nactiFormyVsech } from "../lib/forma-klubu";
import { leagueRouter } from "../routes/league";
import { matchesRouter } from "../routes/matches";
import { rankTable } from "../sponsors/promise-eval";
import { calculateStandings, getTeamPosition } from "./standings";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", matchesRouter);
app.route("/api", leagueRouter);

const LEAGUE = "l-1";
const SEASON = 99;
const GAME_DATE = "2026-12-20T16:00:00.000Z";
/** Pořadí podle pravidel: A má víc bodů, B a C stejně, C má lepší skóre, ale B ji porazil. */
const EXPECTED: Record<string, number> = { "team-a": 1, "team-b": 2, "team-c": 3, "team-d": 4 };
const TEAMS = Object.keys(EXPECTED);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let token: string;
let matchNumber = 0;

async function addMatch(season: number, week: number, home: string, away: string, score: [number, number] | null): Promise<string> {
  const id = `m-${++matchNumber}`;
  const calendarId = `c-${season}-${week}`;
  const scheduledAt = new Date(Date.UTC(season === SEASON ? 2026 : 2025, 10, week, 17)).toISOString();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, ?, 'monday', ?, ?)")
      .bind(calendarId, LEAGUE, season, week, scheduledAt, score ? "simulated" : "scheduled"),
    db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status, home_score, away_score, simulated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, LEAGUE, calendarId, week, home, away, score ? "simulated" : "scheduled", score?.[0] ?? null, score?.[1] ?? null, score ? scheduledAt : null),
  ]);
  return id;
}

async function get<T>(path: string): Promise<T> {
  const res = await app.request(path, { headers: { Authorization: `Bearer ${token}` } }, env);
  expect(res.status).toBe(200);
  return await res.json() as T;
}

const byTeam = (rows: Array<{ teamId: string; pos: number }>) => Object.fromEntries(rows.map((r) => [r.teamId, r.pos]));

beforeAll(async () => {
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"], kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  const villages = (await db.prepare("SELECT id FROM villages WHERE district = 'Prachatice' ORDER BY id LIMIT 4").all<{ id: string }>()).results.map((r) => r.id);
  await db.batch([
    db.prepare("UPDATE seasons SET status = 'finished'"),
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('s-99', 99, 'active')"),
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-1', 'u1@example.test', 'x')"),
    db.prepare("INSERT INTO leagues (id, season_id, district, name, level) VALUES (?, 's-99', 'Prachatice', 'Okresní přebor', 'okresni_prebor')").bind(LEAGUE),
    ...TEAMS.map((id, i) => db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, league_id, team_type, game_date) VALUES (?, ?, ?, ?, 1000, ?, 'senior', ?)")
      .bind(id, id === "team-c" ? "u-1" : "ai", villages[i], `Klub ${id}`, LEAGUE, GAME_DATE)),
  ]);
  token = await createSession(env.SESSION_KV, "u-1", "u1@example.test", "team-c");

  // Minulá sezóna dopadla přesně obráceně, do letošního pořadí se nesmí promítnout.
  for (let week = 1; week <= 4; week++) {
    await addMatch(98, week, "team-d", "team-a", [5, 0]);
    await addMatch(98, week, "team-c", "team-b", [5, 0]);
  }
  await addMatch(SEASON, 1, "team-b", "team-c", [1, 0]);
  await addMatch(SEASON, 1, "team-a", "team-d", [1, 0]);
  await addMatch(SEASON, 2, "team-c", "team-d", [9, 0]);
  await addMatch(SEASON, 2, "team-a", "team-b", [1, 0]);
}, 120_000);

afterAll(async () => { await mf?.dispose(); });

describe("místo v lize je všude stejné", () => {
  it("lišta nahoře a výpočet tabulky", async () => {
    expect(byTeam(await calculateStandings(db, LEAGUE))).toEqual(EXPECTED);
    for (const id of TEAMS) expect(await getTeamPosition(db, LEAGUE, id)).toBe(EXPECTED[id]);
  });

  it("ligová tabulka vlastní i cizí soutěže", async () => {
    type Table = { standings: Array<{ teamId: string; pos: number }> };
    expect(byTeam((await get<Table>("/api/teams/team-c/standings")).standings)).toEqual(EXPECTED);
    expect(byTeam((await get<Table>(`/api/leagues/${LEAGUE}/standings`)).standings)).toEqual(EXPECTED);
  });

  it("náhled zápasu", async () => {
    const matchId = await addMatch(SEASON, 3, "team-c", "team-b", null);
    const preview = await get<{ home: { position: number }; away: { position: number } }>(`/api/teams/team-c/match-preview/${matchId}`);
    expect([preview.home.position, preview.away.position]).toEqual([EXPECTED["team-c"], EXPECTED["team-b"]]);
  });

  it("sázková kancelář", async () => {
    const standings = await teamStandings(db, LEAGUE, SEASON);
    expect(Object.fromEntries([...standings].map(([id, s]) => [id, s.pos]))).toEqual(EXPECTED);
  });

  it("fanoušci: jen letošní sezóna a stejné pravidlo", async () => {
    const all = await nactiFormyVsech(db);
    for (const id of TEAMS) {
      expect(await nactiFormuKlubu(db, id)).toMatchObject({ pozice: EXPECTED[id], tymu: 4 });
      expect(all.get(id)).toMatchObject({ pozice: EXPECTED[id], tymu: 4 });
    }
  });

  it("sliby sponzorům", async () => {
    const played = await db.prepare(
      "SELECT m.home_team_id, m.away_team_id, m.home_score, m.away_score FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id WHERE sc.season_number = ? AND m.status = 'simulated'",
    ).bind(SEASON).all<{ home_team_id: string; away_team_id: string; home_score: number; away_score: number }>();
    expect(Object.fromEntries(rankTable(TEAMS, played.results))).toEqual(EXPECTED);
  });
});
