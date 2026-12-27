/**
 * Role vedoucí mužstva v databázi: leží v extra_role (sloupec role má CHECK), ale najmout, přesunout
 * i propustit jde stejně jako ostatní. Jeden na klub, AI klub ji nenajme a na trhu jsou volní lidé.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createRng } from "../generators/rng";
import type { Bindings } from "../index";
import { hireStaff } from "../services/staff-hire";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { STAFF_ROLE_SQL } from "./staff-role";
import { maintainStaffPool } from "./staff-generator";

let testDb: DistrictTestDb;
let db: D1Database;

/** Volný člověk na trhu; `communication` rozhoduje o síle vedoucího. */
const addCandidate = (id: string, communication = 12) => db.prepare(
  `INSERT INTO staff_members (id, district, profession, first_name, last_name, age, communication, work_rate, weekly_wage, signing_fee, avatar)
   VALUES (?, 'Prachatice', 'sef_fanklubu', 'Karel', ?, 45, ?, 9, 230, 900, '{}')`,
).bind(id, `Novák${id}`, communication).run();
const roleOf = (id: string) => db.prepare(`SELECT team_id, role, extra_role, ${STAFF_ROLE_SQL} AS real_role FROM staff_members WHERE id = ?`)
  .bind(id).first<{ team_id: string | null; role: string | null; extra_role: string | null; real_role: string | null }>();

let api: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home", budget: 200000 });
  await seedClub(db, { id: "robot", userId: "ai", budget: 200000 });
  const { staffRouter } = await import("./../routes/staff");
  const { createSession } = await import("../auth/session");
  const sessions = new Map<string, string>();
  const kv = {
    get: async (key: string, type?: unknown) => { const v = sessions.get(key) ?? null; return v && type ? JSON.parse(v) : v; },
    put: async (key: string, value: string) => { sessions.set(key, value); },
    delete: async (key: string) => { sessions.delete(key); },
  } as unknown as KVNamespace;
  const env = { DB: db, SESSION_KV: kv, CACHE_KV: kv } as unknown as Bindings;
  const token = await createSession(kv, "u-home", "home@example.test", "home");
  const app = new Hono<{ Bindings: Bindings }>();
  app.route("/api", staffRouter);
  api = async (method, path, body) => {
    const res = await app.request(`/api/teams/home/staff${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, env);
    return { status: res.status, body: await res.json() };
  };
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => { await db.prepare("DELETE FROM staff_members").run(); });

describe("vedoucí mužstva jako zaměstnanec", () => {
  it("jde najmout, je vidět jako vedoucí a druhý už ne", async () => {
    await addCandidate("a");
    await addCandidate("b");
    expect(await hireStaff(db, "home", "a", "team_manager")).toEqual({ ok: true });
    expect(await roleOf("a")).toEqual({ team_id: "home", role: null, extra_role: "team_manager", real_role: "team_manager" });
    expect(await hireStaff(db, "home", "b", "team_manager")).toMatchObject({ ok: false, status: 409 });
    const { body } = await api("GET", "");
    expect(body.staff.map((s: { id: string; role: string }) => [s.id, s.role])).toEqual([["a", "team_manager"]]);
    const thread = await db.prepare("SELECT id FROM conversations WHERE participant_id = 'st-a'").first<{ id: string }>();
    expect(thread?.id).toBeTruthy();
  });

  it("přesun tam i zpátky přepíše oba sloupce a obsazené místo nepustí", async () => {
    await addCandidate("a");
    await addCandidate("b");
    await hireStaff(db, "home", "a", "sef_fanklubu");
    await hireStaff(db, "home", "b", "asistent");
    expect((await api("POST", "/a/reassign", { role: "team_manager" })).status).toBe(200);
    expect(await roleOf("a")).toMatchObject({ role: null, extra_role: "team_manager" });
    expect((await api("POST", "/b/reassign", { role: "team_manager" })).status).toBe(409);
    expect((await api("POST", "/a/reassign", { role: "maser" })).status).toBe(200);
    expect(await roleOf("a")).toMatchObject({ role: "maser", extra_role: null });
  });

  it("po najmutí i po přesunu se trenérovi ozve, každý jen jednou", async () => {
    const hellos = async () => (await db.prepare(
      "SELECT sender_id FROM messages WHERE json_extract(metadata, '$.type') = 'manager_hello' ORDER BY rowid",
    ).all<{ sender_id: string }>()).results.map((r) => r.sender_id);
    await db.prepare("DELETE FROM messages").run();
    await addCandidate("greet1");
    await addCandidate("greet2");
    await hireStaff(db, "home", "greet1", "team_manager");
    expect(await hellos()).toEqual(["st-greet1"]);
    await api("POST", "/greet1/reassign", { role: "asistent" });
    await hireStaff(db, "home", "greet2", "maser");
    expect(await hellos()).toEqual(["st-greet1"]);
    await api("POST", "/greet2/reassign", { role: "team_manager" });
    expect(await hellos()).toEqual(["st-greet1", "st-greet2"]);
    await api("POST", "/greet2/reassign", { role: "maser" });
    await api("POST", "/greet2/reassign", { role: "team_manager" });
    expect(await hellos()).toEqual(["st-greet1", "st-greet2"]);
  });

  it("propuštěný se vrátí na trh bez role a dá se znovu najmout jinam", async () => {
    await addCandidate("a");
    await hireStaff(db, "home", "a", "team_manager");
    expect((await api("POST", "/a/fire")).status).toBe(200);
    expect(await roleOf("a")).toEqual({ team_id: null, role: null, extra_role: null, real_role: null });
    expect(await hireStaff(db, "home", "a", "ekonom")).toEqual({ ok: true });
    expect((await roleOf("a"))?.real_role).toBe("ekonom");
  });

  it("AI klub vedoucího nenajme ani omylem", async () => {
    await addCandidate("a");
    expect(await hireStaff(db, "robot", "a", "team_manager")).toMatchObject({ ok: false, status: 400 });
    expect((await roleOf("a"))?.team_id).toBeNull();
  });

  it("na trhu je hned po prvním doplnění volný vedoucí pro každého trenéra v okrese, nejmíň šest", async () => {
    const freeManagers = async () => (await db.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE profession = 'team_manager' AND team_id IS NULL AND district = 'Prachatice'").first<{ n: number }>())?.n;
    // Plný trh bez jediného vedoucího: kvóta je musí doplnit, i když jinak nikdo nechybí.
    for (let i = 0; i < 80; i++) await addCandidate(`c${i}`);
    await maintainStaffPool(db, createRng(7), new Date("2027-01-11T05:00:00.000Z"));
    expect(await freeManagers()).toBe(6);

    // Domácí klub a sedm dalších trenérů, AI klub se nepočítá.
    for (let i = 0; i < 7; i++) await seedClub(db, { id: `coach${i}` });
    await maintainStaffPool(db, createRng(8), new Date("2027-01-12T05:00:00.000Z"));
    expect(await freeManagers()).toBe(8);

    // Podruhé už nikdo nechybí.
    await maintainStaffPool(db, createRng(9), new Date("2027-01-12T06:00:00.000Z"));
    expect(await freeManagers()).toBe(8);
  });
});
