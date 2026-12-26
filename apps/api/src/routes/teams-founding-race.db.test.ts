/**
 * Souběžné zakládání klubů na skutečné D1 (Miniflare, všechny migrace).
 *
 * Když o poslední volné místo soupeřili dva naráz, poražený dostal 409, ale jeho klub v databázi
 * zůstal bez ligy a další pokus mu ho vrátil jako hotový. Dva zakladatelé naráz založili dvě ligy.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { teamsRouter } from "./teams";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";

const DISTRICT = "Strakonice";
const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/teams", teamsRouter);

/**
 * Všechny migrace jedním voláním (jeden soubor = jeden řádek). Každé volání je nové spojení
 * a po jedné by jich sedm čistých databází spotřebovalo 2 500: na vytíženém stroji pak dojdou porty.
 */
const MIGRATIONS_DIR = new URL("../../migrations/", import.meta.url);
const ALL_MIGRATIONS = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()
  .map((file) => readFileSync(new URL(file, MIGRATIONS_DIR), "utf8").replace(/--[^\n]*/g, "").replace(/\s*\n\s*/g, " ").trim())
  .filter(Boolean).join("\n");

const instances: Miniflare[] = [];
let db: D1Database;
let env: Bindings;
let villages: string[];

beforeEach(async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  instances.push(mf);
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  await db.exec(ALL_MIGRATIONS);
  await db.prepare("INSERT OR REPLACE INTO district_registrations (district, status, ready_at) VALUES (?, 'ready', '2026-09-01')")
    .bind(DISTRICT).run();
  const rows = await db.prepare("SELECT id FROM villages WHERE district = ? ORDER BY id").bind(DISTRICT).all<{ id: string }>();
  villages = rows.results.map((r) => r.id);
}, 120_000);

// Založení týmu pouští práci na pozadí, která doběhne až po odpovědi: instance se ruší až na konci.
afterAll(async () => {
  for (const instance of instances) await instance.dispose();
});

interface FoundingReply { status: number; body: { id?: string; error?: string; message?: string; existing?: boolean; leagueId?: string } }

async function createTeam(userId: string, villageId: string, name: string): Promise<FoundingReply> {
  await db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(userId, `${userId}@example.test`).run();
  const token = await createSession(env.SESSION_KV, userId, `${userId}@example.test`, null);
  const res = await app.request("/api/teams", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ villageId, name, managerName: "Jan Novák", managerBackstory: "hospodsky" }),
  }, env);
  return { status: res.status, body: await res.json() as FoundingReply["body"] };
}

/** Kluby lidí, které nejsou v žádné lize, a všechno, co po nich v databázi zůstalo. */
async function leftovers() {
  const count = async (sql: string) => (await db.prepare(sql).first<{ n: number }>())?.n ?? -1;
  return {
    teamsWithoutLeague: await count("SELECT COUNT(*) AS n FROM teams WHERE user_id <> 'ai' AND league_id IS NULL AND COALESCE(team_type, 'senior') <> 'u21'"),
    players: await count("SELECT COUNT(*) AS n FROM players p WHERE p.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = p.team_id AND t.league_id IS NOT NULL)"),
    contracts: await count("SELECT COUNT(*) AS n FROM player_contracts c WHERE NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = c.team_id AND t.league_id IS NOT NULL)"),
    managers: await count("SELECT COUNT(*) AS n FROM managers m WHERE m.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = m.team_id AND t.league_id IS NOT NULL)"),
  };
}
const NOTHING_LEFT = { teamsWithoutLeague: 0, players: 0, contracts: 0, managers: 0 };

/** Nechá v okrese právě tolik AI klubů, ostatní dostanou lidské majitele. */
async function leaveAiClubs(count: number): Promise<void> {
  const ai = await db.prepare("SELECT id FROM teams WHERE user_id = 'ai' AND parent_team_id IS NULL ORDER BY id").all<{ id: string }>();
  for (const [index, row] of ai.results.slice(count).entries()) {
    await db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(`owner-${index}`, `owner-${index}@example.test`).run();
    await db.prepare("UPDATE teams SET user_id = ? WHERE id = ?").bind(`owner-${index}`, row.id).run();
  }
}

/** III. třída bez volného klubu: okres nemá kam nového poslat. */
async function fillLowerLeague(): Promise<void> {
  const season = await db.prepare("SELECT id FROM seasons WHERE status = 'active'").first<{ id: string }>();
  await db.prepare("INSERT INTO leagues (id, season_id, district, name, level, status) VALUES ('lower-full', ?, ?, 'III. třída', 'okresni_soutez', 'active')")
    .bind(season?.id, DISTRICT).run();
}

describe("dva zájemci o poslední volný klub", () => {
  it("jeden ho dostane, po druhém nezůstane klub bez ligy a další pokus mu nevrátí prázdný klub", async () => {
    expect((await createTeam("founder", villages[0], "SK Zakladatel")).status).toBe(201);
    await leaveAiClubs(1);
    await fillLowerLeague();

    const replies = await Promise.all([
      createTeam("rival-a", villages[1], "SK Alfa"),
      createTeam("rival-b", villages[2], "SK Beta"),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await leftovers()).toEqual(NOTHING_LEFT);

    const loser = replies[0].status === 409 ? "rival-a" : "rival-b";
    const retry = await createTeam(loser, villages[3], "SK Druhý pokus");
    expect(retry.status).toBe(409);
    expect(retry.body.error).toBe("league_full");
  }, 120_000);

  it("když je volných klubů dost, dostanou svůj všichni souběžní zájemci", async () => {
    expect((await createTeam("founder", villages[0], "SK Zakladatel")).status).toBe(201);
    await leaveAiClubs(4);
    await fillLowerLeague();

    const replies = await Promise.all([1, 2, 3, 4].map((n) => createTeam(`rival-${n}`, villages[n], `SK Zájemce ${n}`)));
    expect(replies.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(replies.map((r) => r.body.id)).size).toBe(4);
    expect(await leftovers()).toEqual(NOTHING_LEFT);
  }, 120_000);
});

describe("dva zakladatelé ligy naráz", () => {
  it("vznikne jediná liga a druhý klub nezůstane viset", async () => {
    const replies = await Promise.all([
      createTeam("founder-a", villages[0], "SK Alfa"),
      createTeam("founder-b", villages[1], "SK Beta"),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    const refused = replies.find((r) => r.status === 409);
    expect(refused?.body.error).toContain("právě zakládá");

    const leagues = await db.prepare("SELECT id FROM leagues WHERE district = ? AND COALESCE(league_type, 'senior') = 'senior'").bind(DISTRICT).all<{ id: string }>();
    expect(leagues.results).toHaveLength(1);
    expect(await leftovers()).toEqual(NOTHING_LEFT);

    // Jakmile je liga hotová, druhý se do ní dostane.
    const loser = replies[0].status === 409 ? "founder-a" : "founder-b";
    const retry = await createTeam(loser, villages[2], "SK Druhý pokus");
    expect(retry.status).toBe(201);
    expect(retry.body.leagueId).toBe(leagues.results[0].id);
  }, 120_000);
});

describe("liga, která se teprve plní kluby", () => {
  async function foundedLeague(): Promise<string> {
    expect((await createTeam("founder", villages[0], "SK Zakladatel")).status).toBe(201);
    const league = await db.prepare("SELECT id, setup_until FROM leagues WHERE district = ? AND level = 'okresni_prebor'").bind(DISTRICT).first<{ id: string; setup_until: string | null }>();
    // Hotové zakládání dveře otevřelo samo.
    expect(league?.setup_until).toBeNull();
    return league!.id;
  }
  const closeUntil = (leagueId: string, offsetMs: number) =>
    db.prepare("UPDATE leagues SET setup_until = ? WHERE id = ?").bind(new Date(Date.now() + offsetMs).toISOString(), leagueId).run();

  it("nikoho dalšího nepustí k rozestavěnému klubu a neoznačí okres za plný", async () => {
    const leagueId = await foundedLeague();
    await closeUntil(leagueId, 5 * 60_000);
    const early = await createTeam("early", villages[1], "SK Nedočkavec");
    expect(early.status).toBe(409);
    expect(early.body.error).toContain("právě zakládá");
    expect(await leftovers()).toEqual(NOTHING_LEFT);
    const { districtCapacity } = await import("../registration/district-capacity");
    expect((await districtCapacity(db, DISTRICT)).full).toBe(false);
  }, 120_000);

  it("po spadlém zakládání se po chvíli otevře sama", async () => {
    const leagueId = await foundedLeague();
    await closeUntil(leagueId, -1000);
    expect((await createTeam("late", villages[1], "SK Trpělivec")).status).toBe(201);
  }, 120_000);
});

describe("zakládání přerušené v půlce", () => {
  async function abandonedTeam(createdAt: string) {
    await db.batch([
      db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('phone', 'phone@example.test', 'x')"),
      db.prepare("INSERT INTO teams (id, user_id, village_id, name, created_at) VALUES ('half-team', 'phone', ?, 'SK Půlka', ?)").bind(villages[1], createdAt),
      db.prepare("INSERT INTO managers (id, user_id, team_id, name, backstory, avatar) VALUES ('half-manager', 'phone', 'half-team', 'Jan Novák', 'hospodsky', '{}')"),
    ]);
  }

  it("čerstvý klub bez ligy se nevrátí jako hotový, zakládání nejspíš ještě běží", async () => {
    await abandonedTeam(new Date().toISOString().slice(0, 19).replace("T", " "));
    const reply = await createTeam("phone", villages[2], "SK Znovu");
    expect(reply.status).toBe(409);
    expect(reply.body.error).toContain("právě zakládá");
    expect(await db.prepare("SELECT id FROM teams WHERE id = 'half-team'").first()).not.toBeNull();
  }, 120_000);

  it("starý klub bez ligy se uklidí a hráč založí nový", async () => {
    await abandonedTeam("2026-12-01 10:00:00");
    const reply = await createTeam("phone", villages[2], "SK Znovu");
    expect(reply.status).toBe(201);
    expect(reply.body.leagueId).toBeTruthy();
    expect(await db.prepare("SELECT id FROM teams WHERE id = 'half-team'").first()).toBeNull();
    expect(await leftovers()).toEqual(NOTHING_LEFT);
  }, 120_000);
});
