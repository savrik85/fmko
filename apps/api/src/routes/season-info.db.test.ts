/**
 * Kalendář (/api/teams/:teamId/season-info) na skutečné D1 (Miniflare, všechny migrace):
 * doma je jen zápas na vlastním hřišti. Podle toho hráč pozná, kdy se prodává občerstvení.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { gameRouter } from "./game";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", gameRouter);

let mf: Miniflare;
let env: Bindings;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"], kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  const db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  await db.exec("ALTER TABLE teams ADD COLUMN training_days TEXT"); // sloupec bez migrace
  const friendly = (id: string, home: string, away: string, day: string, venue: string) => [
    db.prepare("INSERT INTO matches (id, home_team_id, away_team_id, status, created_at) VALUES (?, ?, ?, 'scheduled', ?)").bind(id, home, away, `${day}T16:00:00.000Z`),
    db.prepare("INSERT INTO challenges (id, challenger_team_id, challenged_team_id, status, match_id, venue, expires_at) VALUES (?, ?, ?, 'accepted', ?, ?, '2027-02-01')").bind(`ch-${id}`, home, away, id, venue),
  ];
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-mine', 'mine@example.test', 'x'), ('u-other', 'other@example.test', 'x')"),
    db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES ('v1', 'Lhota', 'Prachatice', 'Jihočeský', 300, 'village', 49, 14)"),
    db.prepare("INSERT OR IGNORE INTO seasons (id, number) VALUES ('s1', 1)"),
    db.prepare("INSERT INTO leagues (id, season_id, district, name) VALUES ('L1', (SELECT id FROM seasons WHERE number = 1), 'Prachatice', 'Okresní přebor')"),
    db.prepare(`INSERT INTO teams (id, user_id, village_id, name, league_id, game_date, season_start) VALUES
      ('mine', 'u-mine', 'v1', 'Sokol Lhota', 'L1', '2027-01-03T16:00:00.000Z', '2026-12-01'), ('rival', 'u-other', 'v1', 'FK Zbytiny', 'L1', '2027-01-03T16:00:00.000Z', '2026-12-01')`),
    db.prepare(`INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES
      ('c1', 'L1', 1, 1, 'monday', '2027-01-04T17:00:00.000Z'), ('c2', 'L1', 1, 2, 'thursday', '2027-01-07T17:00:00.000Z')`),
    db.prepare(`INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES
      ('m1', 'L1', 'c1', 1, 'mine', 'rival', 'scheduled'), ('m2', 'L1', 'c2', 2, 'rival', 'mine', 'scheduled')`),
    ...friendly("f-home", "mine", "rival", "2027-01-05", "challenger"),
    ...friendly("f-away", "rival", "mine", "2027-01-06", "challenger"),
    ...friendly("f-neutral", "mine", "rival", "2027-01-08", "neutral"),
  ]);
}, 180_000);

afterAll(async () => { await mf.dispose(); });

it("liga a přátelák doma je doma, venku a na neutrálním hřišti ne", async () => {
  const res = await app.request("/api/teams/mine/season-info", {}, env);
  expect(res.status).toBe(200);
  const { upcoming } = await res.json() as { upcoming: Array<{ type: string; date: string; subtitle: string; isHome: boolean }> };
  expect(upcoming.filter((e) => e.type === "match").map((e) => [e.date.slice(0, 10), e.subtitle, e.isHome])).toEqual([
    ["2027-01-04", "Doma", true],
    ["2027-01-05", "Doma", true],
    ["2027-01-06", "Venku", false],
    ["2027-01-07", "Venku", false],
    ["2027-01-08", "Neutrální hřiště", false],
  ]);
}, 60_000);
