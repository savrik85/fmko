/**
 * Převzetí AI klubu při založení na skutečné D1 (Miniflare, všechny migrace).
 *
 * Počáteční smlouvy nového kádru vznikají na dočasném týmu, který se po převzetí smaže.
 * Musí jít s hráči na převzatý klub. Dřív zůstaly na smazaném týmu jako aktivní smlouvy
 * klubu, který neexistuje (na produ 513 smluv u 26 klubů, E2E report 2026-12-09, F5).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { teamsRouter } from "./teams";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";

const DISTRICT = "Strakonice";
const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/teams", teamsRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;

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
}, 120_000);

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

describe("převzetí AI klubu při založení", () => {
  it("počáteční smlouvy nového kádru patří převzatému klubu, na smazaném dočasném týmu nezůstane žádná", async () => {
    const villages = await db.prepare("SELECT id FROM villages WHERE district = ? ORDER BY id").bind(DISTRICT).all<{ id: string }>();
    const founder = await createTeam("founder", villages.results[0].id, "SK Zakladatel");
    expect(founder.status).toBe(201);

    const aiClubs = await db.prepare("SELECT id FROM teams WHERE user_id = 'ai' AND parent_team_id IS NULL").all<{ id: string }>();
    const newcomer = await createTeam("newcomer", villages.results[1].id, "SK Nováček");
    expect(newcomer.status).toBe(201);
    const clubId = newcomer.body.id ?? "";
    // Nováček převzal některý z AI klubů ligy (jinak by se netestovala větev převzetí).
    expect(aiClubs.results.map((r) => r.id)).toContain(clubId);

    const squad = await db.prepare(
      `SELECT p.id,
              (SELECT COUNT(*) FROM player_contracts c WHERE c.player_id = p.id AND c.is_active = 1 AND c.team_id = p.team_id) AS own,
              (SELECT COUNT(*) FROM player_contracts c WHERE c.player_id = p.id AND c.is_active = 1) AS active
         FROM players p WHERE p.team_id = ?`,
    ).bind(clubId).all<{ id: string; own: number; active: number }>();
    expect(squad.results.length).toBeGreaterThanOrEqual(18);
    // Každý hráč kádru má právě jednu aktivní smlouvu, a to s klubem, kde hraje.
    expect(squad.results.filter((p) => p.own !== 1 || p.active !== 1)).toEqual([]);

    const orphans = await db.prepare(
      "SELECT COUNT(*) AS n FROM player_contracts c WHERE NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = c.team_id)",
    ).first<{ n: number }>();
    expect(orphans?.n).toBe(0);
  }, 120_000);
});
