/** Seznam lig pro výběr ligy: pořadí v okrese, U21 u každé ligy a ligy vlastního klubu. Skutečná D1 (Miniflare). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { leagueRouter } from "./league";
import type { Bindings } from "../index";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", leagueRouter);

interface LeaguesResponse {
  leagues: { id: string; u21_league_id: string | null; team_count: number }[];
  own?: { leagueId: string | null; u21TeamId: string | null; u21LeagueId: string | null } | null;
}

let mf: Miniflare;
let env: Bindings;

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await mf.getD1Database("DB");
  env = { DB: db } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  const village = (await db.prepare("SELECT id FROM villages WHERE district = 'Prachatice' ORDER BY id LIMIT 1").first<{ id: string }>())!.id;
  const league = (id: string, district: string, name: string, level: string, type: string, parent: string | null, waiting = 0) =>
    db.prepare("INSERT INTO leagues (id, season_id, district, name, level, status, league_type, parent_league_id, waiting) VALUES (?, 'season-test', ?, ?, ?, 'active', ?, ?, ?)")
      .bind(id, district, name, level, type, parent, waiting);
  await db.batch([
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('season-test', 3, 'active')"),
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('user-human', 'human@example.test', 'x')"),
    league("fourth", "Prachatice", "IV. třída Prachatice", "iv_trida", "senior", null),
    league("third", "Prachatice", "III. třída Prachatice", "okresni_soutez", "senior", null),
    league("top", "Prachatice", "Schwan liga", "okresni_prebor", "senior", null),
    league("closed", "Písek", "Okresní přebor Písek", "okresni_prebor", "senior", null, 1),
    league("top-u21", "Prachatice U21", "Okresní přebor Prachatice U21", "okresni_prebor", "u21", "top"),
    league("fourth-u21", "Prachatice U21", "IV. třída Prachatice U21", "iv_trida", "u21", "fourth", 1),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, league_id) VALUES ('club', 'user-human', ?, 'SK Lidé', 'top')").bind(village),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, league_id, team_type, parent_team_id) VALUES ('club-u21', 'user-human', ?, 'SK Lidé U21', 'top-u21', 'u21', 'club')").bind(village),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, league_id) VALUES ('club-no-u21', 'ai', ?, 'Sokol', 'third')").bind(village),
  ]);
}, 120_000);

afterAll(async () => { await mf?.dispose(); });

async function getLeagues(query = ""): Promise<LeaguesResponse> {
  const res = await app.request(`/api/leagues${query}`, {}, env);
  expect(res.status).toBe(200);
  return res.json();
}

describe("GET /api/leagues", () => {
  it("vrací ligy áček od nejvyšší, bez zavřených a bez U21 jako samostatných položek", async () => {
    const { leagues, own } = await getLeagues();
    expect(leagues.map((l) => l.id)).toEqual(["top", "third", "fourth"]);
    expect(own).toBeUndefined();
  });

  it("u ligy uvede její U21, zavřenou ani chybějící ne", async () => {
    const { leagues } = await getLeagues();
    expect(leagues.map((l) => l.u21_league_id)).toEqual(["top-u21", null, null]);
  });

  it("s klubem řekne, kde hraje jeho áčko a U21", async () => {
    expect((await getLeagues("?teamId=club")).own).toEqual({ leagueId: "top", u21TeamId: "club-u21", u21LeagueId: "top-u21" });
    expect((await getLeagues("?teamId=club-no-u21")).own).toEqual({ leagueId: "third", u21TeamId: null, u21LeagueId: null });
    expect((await getLeagues("?teamId=neznamy")).own).toBeNull();
  });
});

describe("název soutěže u tabulky", () => {
  const nameFrom = async (path: string) => {
    const res = await app.request(`/api${path}/standings`, {}, env);
    expect(res.status).toBe(200);
    return ((await res.json()) as { leagueName: string }).leagueName;
  };

  it("U21 se jmenuje podle soutěže áček, i když tu přejmenoval sponzor", async () => {
    expect(await nameFrom("/leagues/top-u21")).toBe("Schwan liga U21");
    expect(await nameFrom("/teams/club-u21")).toBe("Schwan liga U21");
  });

  it("áčka mají název beze změny", async () => {
    expect(await nameFrom("/leagues/top")).toBe("Schwan liga");
    expect(await nameFrom("/teams/club")).toBe("Schwan liga");
  });
});
