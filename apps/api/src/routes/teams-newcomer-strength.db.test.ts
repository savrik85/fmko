/**
 * Síla kádru nového klubu na skutečné D1 (Miniflare, všechny migrace).
 *
 * Nový klub převezme místo v rozjeté lize i s body, ale kádr dostane čerstvě vygenerovaný podle
 * velikosti obce. Kluby ligy jsou narovnané a vytrénované, takže nováček měl o 10 až 20 bodů
 * slabší jedenáctku a prohrával všechno (Česká Lípa 12/2026: nováčci 29 až 44, zbytek ligy 48 až 54).
 * Kádr se proto hned při založení srovná na střed ligy, a to oběma směry: klub z města vyšel
 * ve slabé lize o 13 bodů nad všemi ostatními (Písek 29. 12. 2026).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { teamsRouter } from "./teams";
import { createSession } from "../auth/session";
import { overallRatingFromFlat } from "../skills/generator";
import type { Bindings } from "../index";

const DISTRICT = "Strakonice";
const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/teams", teamsRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let villageIds: string[];
let founderClubId: string;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  await db.prepare("INSERT OR REPLACE INTO district_registrations (district, status, ready_at) VALUES (?, 'ready', '2026-09-01')")
    .bind(DISTRICT).run();
  villageIds = (await db.prepare("SELECT id FROM villages WHERE district = ? ORDER BY population, id").bind(DISTRICT).all<{ id: string }>())
    .results.map((v) => v.id);
  const founder = await createTeam("founder", villageIds[0], "SK Zakladatel");
  expect(founder.status).toBe(201);
  founderClubId = founder.body.id ?? "";
}, 240_000);

// Založení týmu pouští práci na pozadí, která doběhne až po odpovědi: instance se ruší až na konci.
afterAll(async () => {
  await mf.dispose();
});

async function createTeam(userId: string, villageId: string, name: string) {
  await db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(userId, `${userId}@example.test`).run();
  const token = await createSession(env.SESSION_KV, userId, `${userId}@example.test`, null);
  const res = await app.request("/api/teams", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ villageId, name, managerName: `Trenér ${name}`, managerBackstory: "hospodsky" }),
  }, env);
  return { status: res.status, body: await res.json() as { id?: string } };
}

/** Síla nejlepší jedenáctky každého klubu ligy (bez U21). */
async function strengths(): Promise<Map<string, number>> {
  const rows = await db.prepare(
    `WITH ranked AS (SELECT p.team_id, p.overall_rating AS rating,
                            ROW_NUMBER() OVER (PARTITION BY p.team_id ORDER BY p.overall_rating DESC) AS n
                       FROM players p JOIN teams t ON t.id = p.team_id
                      WHERE t.parent_team_id IS NULL AND t.league_id IS NOT NULL
                        AND (p.status IS NULL OR p.status = 'active'))
     SELECT team_id, AVG(rating) AS top11 FROM ranked WHERE n <= 11 GROUP BY team_id`,
  ).all<{ team_id: string; top11: number }>();
  return new Map(rows.results.map((r) => [r.team_id, r.top11]));
}

function middle(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

async function othersMiddle(clubId: string): Promise<number> {
  return middle([...(await strengths())].filter(([id]) => id !== clubId).map(([, top11]) => top11));
}

/** Hodnocení každého hráče odpovídá jeho dovednostem a mzda hodnocení. */
async function expectConsistentSquad(clubId: string): Promise<void> {
    const squad = (await db.prepare("SELECT position, overall_rating, skills, physical, skills_max, hidden_talent, weekly_wage FROM players WHERE team_id = ?").bind(clubId)
      .all<{ position: string; overall_rating: number; skills: string; physical: string; skills_max: string; hidden_talent: number; weekly_wage: number }>()).results;
    expect(squad.length).toBeGreaterThanOrEqual(18);
    for (const p of squad) {
      expect(overallRatingFromFlat(p.position, JSON.parse(p.skills), JSON.parse(p.physical), p.hidden_talent, JSON.parse(p.skills_max))).toBe(p.overall_rating);
      expect(p.weekly_wage).toBe(10 + p.overall_rating * 4);
    }
}

describe("síla kádru nového klubu", () => {
  it("zakladatel nové ligy z nejmenší obce má kádr aspoň na středu své ligy", async () => {
    const own = (await strengths()).get(founderClubId) ?? 0;
    expect(own).toBeGreaterThanOrEqual(await othersMiddle(founderClubId) - 0.5);
  });

  it("nováček v rozjeté lize dostane kádr na střed ligy, mzdy a dovednosti odpovídají hodnocení", async () => {
    // Rozjetá liga: kluby jsou o 20 bodů silnější než čerstvé kádry.
    await db.prepare("UPDATE players SET overall_rating = MIN(99, overall_rating + 20) WHERE team_id IN (SELECT id FROM teams WHERE parent_team_id IS NULL)").run();
    const newcomer = await createTeam("newcomer", villageIds[1], "SK Nováček");
    expect(newcomer.status).toBe(201);
    const clubId = newcomer.body.id ?? "";
    const own = (await strengths()).get(clubId) ?? 0;
    expect(Math.abs(own - await othersMiddle(clubId))).toBeLessThanOrEqual(0.6);

    await expectConsistentSquad(clubId);

    // Mění se jen hráči: peníze a pověst má nováček dál jako každý nový klub.
    const team = await db.prepare(
      `SELECT t.budget, t.reputation, v.population FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?`,
    ).bind(clubId).first<{ budget: number; reputation: number; population: number }>();
    expect(team?.reputation).toBe(50);
    expect([20000, 40000, 80000]).toContain(team?.budget);
  }, 120_000);

  it("silný nováček ve slabší lize nepřečnívá: kádr skončí na středu ligy", async () => {
    await db.prepare("UPDATE players SET overall_rating = 15 WHERE team_id IN (SELECT id FROM teams WHERE parent_team_id IS NULL)").run();
    const newcomer = await createTeam("newcomer-weak", villageIds[2], "SK Slabá Liga");
    expect(newcomer.status).toBe(201);
    const clubId = newcomer.body.id ?? "";
    const own = (await strengths()).get(clubId) ?? 0;
    expect(Math.abs(own - await othersMiddle(clubId))).toBeLessThanOrEqual(0.6);
    await expectConsistentSquad(clubId);
  }, 120_000);
});
