/** Veřejná stránka okresu: tabulka, kola, střelci a noviny bez jmen trenérů, neotevřený okres 404. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { newsExcerpt, publicDistrictRouter, type DistrictPageData } from "./public-district";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/public", publicDistrictRouter);

let mf: Miniflare;
let env: Bindings;
const load = async (slug: string) => app.request(`/api/public/district/${slug}`, {}, env);

beforeAll(async () => {
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"], kvNamespaces: ["CACHE_KV"],
  });
  const db = await mf.getD1Database("DB");
  env = { DB: db, CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  const team = (id: string, owner: string, league: string, name = id) => db
    .prepare("INSERT INTO teams (id, user_id, village_id, name, budget, team_type, league_id) VALUES (?, ?, 'v-1', ?, 1000, 'senior', ?)").bind(id, owner, name, league);
  const round = (id: string, week: number, at: string, status: string) => db
    .prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, 'l-1', 50, ?, 'sunday', ?, ?)").bind(id, week, at, status);
  const match = (id: string, calendar: string, week: number, home: string, away: string, score: [number, number] | null) => db
    .prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, home_score, away_score, status) VALUES (?, 'l-1', ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, calendar, week, home, away, score?.[0] ?? null, score?.[1] ?? null, score ? "simulated" : "scheduled");
  const news = (id: string, type: string, headline: string, body: string, at: string) => db
    .prepare("INSERT INTO news (id, league_id, type, headline, body, created_at) VALUES (?, 'l-1', ?, ?, ?, ?)").bind(id, type, headline, body, at);
  await db.batch([
    db.prepare("DELETE FROM district_registrations"),
    db.prepare("INSERT INTO district_registrations (district, status) VALUES ('Dolní Lhota', 'ready'), ('Horní Lhota', 'preparing'), ('Zadní Lhota', 'ready')"),
    db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES ('v-1', 'Lhota', 'Dolní Lhota', 'Kraj', 300, 'village', 49, 14)"),
    db.prepare("INSERT INTO users (id, email, password_hash, display_name) VALUES ('u-1', 'u1@example.test', 'x', 'Karel Nosek')"),
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('s-1', 50, 'active')"),
    db.prepare("INSERT INTO leagues (id, season_id, district, name, level, status, league_type, waiting) VALUES ('l-1', 's-1', 'Dolní Lhota', 'Přebor', 'okresni_prebor', 'active', 'senior', 0), ('l-2', 's-1', 'Dolní Lhota', 'Čekající', 'iv_trida', 'active', 'senior', 1)"),
    team("human", "u-1", "l-1"), team("robot", "ai", "l-1"), team("waiting", "ai", "l-2"), team("gone", "ai", "l-1", "DELETED-gone"),
    db.prepare("INSERT INTO team_websites (team_id, custom_slug) VALUES ('human', 'fk-lhota'), ('robot', 'fk-robot')"),
    round("c-1", 1, "2026-01-01T17:00:00.000Z", "simulated"), round("c-2", 2, "2026-01-08T17:00:00.000Z", "simulated"), round("c-3", 3, "2999-01-01T17:00:00.000Z", "scheduled"),
    match("m-1", "c-1", 1, "human", "robot", [2, 0]), match("m-2", "c-2", 2, "robot", "human", [1, 1]), match("m-3", "c-3", 3, "human", "robot", null),
    news("n-1", "ai_report", "Druhé kolo bez vítěze", "Lhota remizovala. Druhá věta.", "2026-01-08T18:00:00Z"),
    news("n-2", "ultras_report", "Nosek zuřil", "Text.", "2026-01-08T18:01:00Z"),
    news("n-3", "ai_report", "První kolo pro Lhotu", "Trenér Noskova výběru slavil.", "2026-01-01T18:00:00Z"),
    news("n-4", "transfer", "Přestup za 100 Kč", "Text.", "2026-01-08T18:02:00Z"),
  ]);
}, 120_000);

afterAll(async () => { await mf?.dispose(); });

it("vrátí okres s tabulkou, koly a kluby, podruhé stejně z cache", async () => {
  for (let i = 0; i < 2; i++) {
    const res = await load("dolni-lhota");
    expect(res.status).toBe(200);
    const d = await res.json() as DistrictPageData;
    expect(d).toMatchObject({ name: "Dolní Lhota", slug: "dolni-lhota", managers: 1, others: [{ name: "Zadní Lhota", slug: "zadni-lhota" }] });
    expect(d.clubs.map((c) => [c.id, c.site])).toEqual([["human", "fk-lhota"], ["robot", null]]);
    expect(d.leagues.map((l) => l.name)).toEqual(["Přebor"]);
    const [league] = d.leagues;
    expect(league.table).toMatchObject([
      { clubId: "human", points: 4, gf: 3, ga: 1, form: ["D", "W"] }, { clubId: "robot", points: 1, form: ["D", "L"] },
    ]);
    expect(league.lastRound).toMatchObject({ number: 2, matches: [{ homeId: "robot", awayId: "human", homeScore: 1, awayScore: 1 }] });
    expect(league.nextRound).toMatchObject({ number: 3, matches: [{ homeId: "human", awayId: "robot", homeScore: null }] });
  }
});

it("z novin pustí jen veřejné rubriky a žádné jméno trenéra", async () => {
  const d = await (await load("dolni-lhota")).json() as DistrictPageData;
  expect(d.news.map((n) => [n.headline, n.excerpt])).toEqual([
    ["Druhé kolo bez vítěze", "Lhota remizovala. Druhá věta."],
    ["První kolo pro Lhotu", null],
  ]);
  expect(JSON.stringify(d)).not.toMatch(/Nosek|Noskov|u-1/);
});

it("okres bez soutěží se ukáže prázdný, neotevřený a neznámý vrátí 404", async () => {
  expect(await (await load("zadni-lhota")).json()).toMatchObject({ name: "Zadní Lhota", leagues: [], clubs: [], news: [], managers: 0, closed: false });
  expect((await load("horni-lhota")).status).toBe(404);
  expect((await load("nikde")).status).toBe(404);
});

it("zavřený okres se odliší od plného", async () => {
  await env.DB.prepare("UPDATE district_registrations SET registration_closed = 1 WHERE district = 'Zadní Lhota'").run();
  await env.CACHE_KV.delete("public-district:v1:zadni-lhota");
  expect(await (await load("zadni-lhota")).json()).toMatchObject({ full: true, closed: true, founderFree: false });
});

describe("začátek článku", () => {
  it("krátký nechá, dlouhý usekne za celou větou a číslovka větu nekončí", () => {
    expect(newsExcerpt("**Tučně** a krátce.")).toBe("Tučně a krátce.");
    expect(newsExcerpt("Hrálo se 16. kolo okresu. Pršelo celý den a nikdo neodešel.", 40)).toBe("Hrálo se 16. kolo okresu.");
    expect(newsExcerpt("Jedna nekonečná věta bez tečky pořád dál a dál", 20)).toBeNull();
  });
});
