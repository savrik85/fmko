/**
 * Vypnutí okresu, který nikdo nehraje (Děčín, 30. 12. 2026): zmizí z úvodní stránky, z adresy okresu
 * i ze seznamu okresů v Obci a chová se jako okres, který se nikdy neotevřel. Data i liga zůstanou.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { createSession } from "../auth/session";
import { forgetRefreshes } from "../lib/stale-cache";
import { publicDistrictRouter } from "../routes/public-district";
import { publicLandingRouter } from "../routes/public-landing";
import { registrationRouter } from "../routes/registration";
import { villagesRouter } from "../routes/villages";
import { clearDistrictDb, createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { districtAccess } from "./district-access";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const EMPTY = "Děčín";
const LIVE = "Strakonice";
const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/registration", registrationRouter);
app.route("/api/public", publicLandingRouter);
app.route("/api/public", publicDistrictRouter);
app.route("/api/villages", villagesRouter);

let ctx: DistrictTestDb;
let db: D1Database;
let env: Bindings;
let adminToken: string;
let memberToken: string;

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (key: string, type?: string) => { const v = store.get(key); return v === undefined ? null : type === "json" ? JSON.parse(v) : v; },
    put: async (key: string, value: string) => { store.set(key, value); },
    delete: async (key: string) => { store.delete(key); }, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
  } as unknown as KVNamespace;
}
const call = (path: string, body?: unknown, token?: string) => app.request(path, {
  method: body === undefined ? "GET" : "POST",
  headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}, env);
const deactivate = (body: unknown, token = adminToken) => call("/api/registration/admin/districts/deactivate", body, token);
const run = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args).run();
const registered = async (district: string) => await db.prepare("SELECT 1 AS x FROM district_registrations WHERE district = ?").bind(district).first() !== null;

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
});
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  env = { DB: db, SESSION_KV: kv(), CACHE_KV: kv() } as unknown as Bindings;
  forgetRefreshes();
  await run("DELETE FROM district_registrations");
  await run("DELETE FROM league_requests");
  await clearDistrictDb(db);
  await run("INSERT OR REPLACE INTO users (id, email, password_hash, is_admin) VALUES ('u-admin', 'admin@test.invalid', 'x', 1), ('u-member', 'member@test.invalid', 'x', 0)");
  await run("INSERT OR REPLACE INTO users (id, email, password_hash, registration_district) VALUES ('u-lost', 'lost@test.invalid', 'x', ?), ('u-else', 'else@test.invalid', 'x', ?)", EMPTY, LIVE);
  adminToken = await createSession(env.SESSION_KV, "u-admin", "admin@test.invalid", null);
  memberToken = await createSession(env.SESSION_KV, "u-member", "member@test.invalid", null);
  await seedClub(db, { id: "dc", district: EMPTY, userId: "ai" });
  await seedU21Team(db, "dc");
  await seedClub(db, { id: "st", district: LIVE });
  await seedClub(db, { id: "st-ai", district: LIVE, userId: "ai" });
  await run("UPDATE leagues SET waiting = 1 WHERE id LIKE ?", `l-${EMPTY}%`);
  await run("INSERT INTO league_requests (id, name, email, district, status, activation_hash, activation_expires_at) VALUES ('r-founder', 'Karel', 'karel@test.invalid', ?, 'invited', 'hash', '2099-01-01T00:00:00.000Z')", EMPTY);
  await run("INSERT INTO district_registrations (district, status, founder_request_id, registration_closed) VALUES (?, 'ready', 'r-founder', 1), (?, 'ready', NULL, 0)", EMPTY, LIVE);
});

describe("vypnutí okresu", () => {
  it("nanečisto jen vypíše, co by se stalo", async () => {
    const res = await deactivate({ district: EMPTY, dryRun: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ district: EMPTY, dryRun: true, invitationsCancelled: 1, accountsReleased: 1 });
    expect(await registered(EMPTY)).toBe(true);
  });

  it("okres zmizí ze seznamů, data a liga zůstanou", async () => {
    const mapDistricts = async () => ((await (await call(`/api/villages/district/${encodeURIComponent(LIVE)}/map`)).json()) as { districts: string[] }).districts;
    expect(await mapDistricts(), "zmrazená liga se v Obci neukazuje ani před vypnutím").toEqual([LIVE]);

    expect((await deactivate({ district: EMPTY })).status).toBe(200);
    const landing = await (await call("/api/public/landing")).json() as { districts: Array<{ name: string }> };
    expect(landing.districts.map((d) => d.name)).toEqual([LIVE]);
    const list = await (await call("/api/registration/districts")).json() as Array<{ name: string; status: string; full?: boolean }>;
    const neverOpened = list.find((d) => d.name === "Klatovy")!;
    expect(list.find((d) => d.name === EMPTY)).toEqual({ ...neverOpened, name: EMPTY });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM teams WHERE league_id LIKE ?").bind(`l-${EMPTY}%`).first<{ n: number }>())!.n).toBe(2);
  });

  it("nevyužitý odkaz přestane platit a účet bez klubu si smí vybrat jiný okres", async () => {
    await deactivate({ district: EMPTY });
    expect(await db.prepare("SELECT status, activation_hash, activation_expires_at FROM league_requests WHERE id = 'r-founder'").first())
      .toEqual({ status: "pending", activation_hash: null, activation_expires_at: null });
    const home = async (id: string) => (await db.prepare("SELECT registration_district AS d FROM users WHERE id = ?").bind(id).first<{ d: string | null }>())!.d;
    expect([await home("u-lost"), await home("u-else")]).toEqual([null, LIVE]);
    expect(await districtAccess(db, LIVE, "u-lost")).toBeNull();
  });

  it("nový zájemce okres zase otevře jako každý jiný nepřipravený", async () => {
    await deactivate({ district: EMPTY });
    const asked = await call("/api/registration/requests", { name: "Jana", email: "jana@test.invalid", district: EMPTY });
    expect(asked.status).toBe(201);
    expect(await db.prepare("SELECT status, registration_closed FROM district_registrations WHERE district = ?").bind(EMPTY).first()).toEqual({ status: "preparing", registration_closed: 0 });
  });

  it("okres s člověkem, s hrající ligou nebo neznámý vypnout nejde a nepustí nikoho kromě správce", async () => {
    expect((await deactivate({ district: LIVE })).status).toBe(409);
    await run("UPDATE leagues SET waiting = 0 WHERE id = ?", `l-${EMPTY}`);
    const playing = await deactivate({ district: EMPTY });
    expect(playing.status).toBe(409);
    expect(((await playing.json()) as { error: string }).error).toContain("hraje");
    expect(await registered(EMPTY)).toBe(true);
    expect((await deactivate({ district: "Neznámý" })).status).toBe(404);
    expect((await deactivate({})).status).toBe(400);
    expect((await deactivate({ district: EMPTY }, memberToken)).status).toBe(403);
  });
});
