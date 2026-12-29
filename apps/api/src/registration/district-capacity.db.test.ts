/**
 * Plný a ručně zavřený okres na skutečné D1 (Miniflare, všechny migrace): registrace
 * do něj se odmítne předem, okres ale zůstává v seznamech, a účet zamčený na plný okres
 * si smí vybrat jiný otevřený.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import { forgetRefreshes } from "../lib/stale-cache";
import type { Bindings } from "../index";
import { LANDING_CACHE_KEY, publicLandingRouter } from "../routes/public-landing";
import { DISTRICTS_CACHE_KEY, registrationRouter } from "../routes/registration";
import { villagesRouter } from "../routes/villages";
import { districtAccess } from "./district-access";
import { districtCapacity, listOpenDistricts } from "./district-capacity";

const FULL = "Prachatice";
const OPEN = "Strakonice";
const EMPTY = "Písek";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/registration", registrationRouter);
app.route("/api/public", publicLandingRouter);
app.route("/api/villages", villagesRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let adminToken: string;
let memberToken: string;

function call(path: string, body?: unknown, token?: string) {
  return app.request(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, env);
}

async function villageOf(district: string, offset: number): Promise<string> {
  const row = await db.prepare("SELECT id FROM villages WHERE district = ? ORDER BY id LIMIT 1 OFFSET ?").bind(district, offset).first<{ id: string }>();
  return row!.id;
}

async function addTeam(id: string, userId: string, district: string, offset: number, leagueId: string): Promise<void> {
  if (userId !== "ai") {
    await db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(userId, `${userId}@example.test`).run();
  }
  await db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, league_id, team_type) VALUES (?, ?, ?, ?, 50000, ?, 'senior')")
    .bind(id, userId, await villageOf(district, offset), `Klub ${id}`, leagueId).run();
}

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
  await db.batch([
    // Migrace zakládají vlastní sezónu; okresy testu hrají v té nejnovější.
    db.prepare("UPDATE seasons SET status = 'finished'"),
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('s-1', 99, 'active')"),
    db.prepare("INSERT INTO leagues (id, season_id, district, name, level) VALUES ('full-top', 's-1', ?, 'Okresní přebor', 'okresni_prebor')").bind(FULL),
    db.prepare("INSERT INTO leagues (id, season_id, district, name, level) VALUES ('full-low', 's-1', ?, 'III. třída', 'okresni_soutez')").bind(FULL),
    db.prepare("INSERT INTO leagues (id, season_id, district, name, level) VALUES ('open-top', 's-1', ?, 'Okresní přebor', 'okresni_prebor')").bind(OPEN),
  ]);
  await addTeam("full-1", "h-1", FULL, 0, "full-top");
  await addTeam("full-2", "h-2", FULL, 1, "full-top");
  await addTeam("full-3", "h-3", FULL, 2, "full-low");
  await addTeam("open-1", "h-4", OPEN, 0, "open-top");
  await addTeam("open-2", "h-5", OPEN, 1, "open-top");
  await addTeam("open-ai", "ai", OPEN, 2, "open-top");
  await db.prepare("INSERT INTO users (id, email, password_hash, is_admin) VALUES ('admin', 'admin@example.test', 'x', 1), ('member', 'member@example.test', 'x', 0)").run();
  adminToken = await createSession(env.SESSION_KV, "admin", "admin@example.test", null);
  memberToken = await createSession(env.SESSION_KV, "member", "member@example.test", null);
});

afterAll(async () => { await mf?.dispose(); });

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM league_requests"),
    db.prepare("DELETE FROM users WHERE email = 'jan@example.test'"),
    db.prepare("UPDATE users SET registration_district = NULL WHERE id = 'member'"),
    db.prepare("UPDATE district_registrations SET registration_closed = 0, founder_request_id = NULL"),
  ]);
  await env.CACHE_KV.delete(LANDING_CACHE_KEY);
  await env.CACHE_KV.delete(DISTRICTS_CACHE_KEY);
  forgetRefreshes();
});

describe("kapacita okresu", () => {
  it("okres bez AI klubů v přeboru i III. třídě je plný, okres s AI klubem má volné místo", async () => {
    expect(await districtCapacity(db, FULL)).toEqual({ freeSlots: 0, full: true, manuallyClosed: false });
    expect(await districtCapacity(db, OPEN)).toEqual({ freeSlots: 1, full: false, manuallyClosed: false });
    expect((await districtCapacity(db, EMPTY)).full).toBe(false);
  });

  it("plný přebor bez III. třídy je plný okres, novou ligu smí založit jen okres s povolením", async () => {
    await db.batch([
      db.prepare("UPDATE teams SET user_id = 'h-4' WHERE id = 'open-ai'"),
      db.prepare("UPDATE district_registrations SET lower_league_open = 0 WHERE district = ?").bind(OPEN),
    ]);
    try {
      expect(await districtCapacity(db, OPEN)).toEqual({ freeSlots: 0, full: true, manuallyClosed: false });

      const refused = await call("/api/registration/admin/districts/lower-league", { district: OPEN, open: 1 }, memberToken);
      expect(refused.status).toBe(403);
      const allowed = await call("/api/registration/admin/districts/lower-league", { district: OPEN, open: 1 }, adminToken);
      expect(allowed.status).toBe(200);
      expect(await allowed.json()).toEqual({ district: OPEN, before: false, after: true, full: false, freeSlots: 14 });
      expect(await districtCapacity(db, OPEN)).toEqual({ freeSlots: 14, full: false, manuallyClosed: false });

      const back = await call("/api/registration/admin/districts/lower-league", { district: OPEN, open: 0 }, adminToken);
      expect(await back.json()).toEqual({ district: OPEN, before: true, after: false, full: true, freeSlots: 0 });
      expect((await call("/api/registration/admin/districts/lower-league", { district: OPEN }, adminToken)).status).toBe(400);
      expect((await call("/api/registration/admin/districts/lower-league", { district: "Neznámý", open: 1 }, adminToken)).status).toBe(404);
    } finally {
      await db.batch([
        db.prepare("UPDATE teams SET user_id = 'ai' WHERE id = 'open-ai'"),
        db.prepare("UPDATE district_registrations SET lower_league_open = 0 WHERE district = ?").bind(OPEN),
      ]);
    }
  });

  it("otevřené okresy řadí podle počtu lidských manažerů a plný vynechá", async () => {
    const open = await listOpenDistricts(db);
    expect(open.map((d) => d.name)).not.toContain(FULL);
    expect(open[0]).toMatchObject({ name: OPEN, managers: 2, freeSlots: 1 });
  });
});

describe("registrace do plného okresu", () => {
  it("seznam okresů plný okres nechá, jen ho označí a vrátí počet volných míst", async () => {
    const list = await (await call("/api/registration/districts")).json() as Array<{ name: string; status: string; full: boolean; freeSlots: number | null; managers: number }>;
    expect(list).toHaveLength(77);
    expect(list.find((d) => d.name === FULL)).toMatchObject({ status: "ready", full: true, freeSlots: 0, managers: 3 });
    expect(list.find((d) => d.name === OPEN)).toMatchObject({ status: "ready", full: false, freeSlots: 1, managers: 2 });
  });

  it("join odmítne předem s vlastním kódem, hláškou a nabídkou otevřených okresů a účet nezaloží", async () => {
    const res = await call("/api/registration/join", { name: "Jan Novák", email: "jan@example.test", password: "BezpecneHeslo1", district: FULL });
    expect(res.status).toBe(409);
    const body = await res.json() as { error: string; message: string; openDistricts: Array<{ name: string }> };
    expect(body.error).toBe("district_full");
    expect(body.message).toBe("Liga v okrese Prachatice je plná.");
    expect(body.openDistricts[0].name).toBe(OPEN);
    expect(await db.prepare("SELECT 1 FROM users WHERE email = 'jan@example.test'").first()).toBeNull();
  });

  it("žádost do plného okresu je čekací listina a nebrání pozdější registraci jinam", async () => {
    const waiting = await call("/api/registration/requests", { name: "Jan Novák", email: "jan@example.test", district: FULL });
    expect(waiting.status).toBe(201);
    expect(await waiting.json()).toEqual({ accepted: true, waitlist: true });
    const row = await db.prepare("SELECT district, status FROM league_requests WHERE email = 'jan@example.test'").first();
    expect(row).toEqual({ district: FULL, status: "pending" });
    // Čekací listina nesmí zarezervovat zakladatele plného okresu.
    expect((await db.prepare("SELECT founder_request_id FROM district_registrations WHERE district = ?").bind(FULL).first<{ founder_request_id: string | null }>())?.founder_request_id).toBeNull();

    const joined = await call("/api/registration/join", { name: "Jan Novák", email: "jan@example.test", password: "BezpecneHeslo1", district: OPEN });
    expect(joined.status).toBe(201);
    expect(await db.prepare("SELECT district, status FROM league_requests WHERE email = 'jan@example.test'").first()).toEqual({ district: OPEN, status: "activated" });
    expect((await db.prepare("SELECT registration_district FROM users WHERE email = 'jan@example.test'").first<{ registration_district: string }>())?.registration_district).toBe(OPEN);
  });

  it("úvodní stránka plný okres ukazuje dál, s příznakem plno", async () => {
    const data = await (await call("/api/public/landing")).json() as { stats: { districts: number; season: number | null }; districts: Array<{ name: string; full: boolean; managers: number; freeSlots: number | null }> };
    // Číslo hrané sezóny pro texty webu (registrace, pozvánka), ať ho nemají napevno.
    expect(data.stats.season).toBe(99);
    expect(data.districts.find((d) => d.name === FULL)).toMatchObject({ full: true, managers: 3, freeSlots: 0 });
    expect(data.districts.find((d) => d.name === OPEN)).toMatchObject({ full: false, freeSlots: 1 });
    expect(data.stats.districts).toBe(data.districts.length);
  });
});

/** Databáze, ve které dotazy obsahující daný text skončí jako při přetížení. */
function failingOn(part: string): D1Database {
  const fail = async () => { throw new Error("D1_ERROR: D1 DB is overloaded."); };
  const failed = { bind: () => failed, all: fail, first: fail, run: fail, raw: fail };
  return { prepare: (sql: string) => (sql.includes(part) ? failed : db.prepare(sql)) } as unknown as D1Database;
}

describe("přetížená databáze", () => {

  it.each([["seznam okresů", "/api/registration/districts"], ["úvodní stránka", "/api/public/landing"]])(
    "%s se dál ukazuje z poslední známé verze a databáze se neptá", async (_name, path) => {
      const before = await (await call(path)).json();
      const res = await app.request(path, {}, { ...env, DB: failingOn("") });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(before);
    });
});

describe("částečný výpadek databáze", () => {
  /** Uloženou verzi zestaří tak, že se musí spočítat znovu. */
  async function makeOld(key: string): Promise<void> {
    const stored = await env.CACHE_KV.get<{ at: number; data: unknown }>(key, "json");
    expect(stored?.data).toBeTruthy();
    await env.CACHE_KV.put(key, JSON.stringify({ ...stored, at: 0 }));
    forgetRefreshes();
  }

  it.each([
    ["seznam okresů", "/api/registration/districts", () => DISTRICTS_CACHE_KEY],
    ["úvodní stránka", "/api/public/landing", () => LANDING_CACHE_KEY],
  ])("%s neukáže plný ani zavřený okres jako volný", async (_name, path, key) => {
    await db.prepare("UPDATE district_registrations SET registration_closed = 1 WHERE district = ?").bind(OPEN).run();
    const before = await (await call(path)).json();
    for (const part of ["registration_closed", "FROM seasons WHERE status", "FROM leagues"]) {
      await makeOld(key());
      const res = await app.request(path, {}, { ...env, DB: failingOn(part) });
      expect(await res.json(), part).toEqual(before);
    }
  });
});

describe("nová žádost a její schválení", () => {
  it("jsou v seznamu okresů vidět hned, i když je seznam uložený", async () => {
    const district = "Beroun";
    await db.batch([
      db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES ('beroun-test', 'Beroun', ?, 'Středočeský kraj', 1000, 'village', 49.9, 14.0)").bind(district),
      db.prepare("INSERT INTO district_surnames (district, surname, frequency) VALUES (?, 'Novák', 1)").bind(district),
      db.prepare("INSERT INTO district_sponsors (district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max) VALUES (?, 'Autodílna', 'autodilna', 1, 2, 1, 2)").bind(district),
    ]);
    const statusOf = async () => (await (await call("/api/registration/districts")).json() as Array<{ name: string; status: string }>).find((d) => d.name === district)?.status;
    expect(await statusOf()).toBe("available");
    expect((await call("/api/registration/requests", { name: "Jan Novák", email: "jan@example.test", district })).status).toBe(201);
    expect(await statusOf()).toBe("preparing");
    const id = (await db.prepare("SELECT id FROM league_requests WHERE email = 'jan@example.test'").first<{ id: string }>())!.id;
    expect((await call(`/api/registration/admin/requests/${id}/approve`, { dataReady: true }, adminToken)).status).toBe(200);
    expect(await statusOf()).toBe("ready");
  });
});

describe("ruční zavření okresu", () => {
  it("smí jen správce, vrací stav před a po a registraci hned zastaví; jde vrátit", async () => {
    expect((await call("/api/registration/admin/districts/close", { district: OPEN, closed: 1 }, memberToken)).status).toBe(403);
    expect((await call("/api/registration/admin/districts/close", { district: OPEN }, adminToken)).status).toBe(400);
    expect((await call("/api/registration/admin/districts/close", { district: "Neexistuje", closed: 1 }, adminToken)).status).toBe(404);

    // Uložená úvodní stránka i seznam okresů se zavřením smažou.
    await call("/api/public/landing");
    await call("/api/registration/districts");
    const closed = await call("/api/registration/admin/districts/close", { district: OPEN, closed: 1 }, adminToken);
    expect(closed.status).toBe(200);
    expect(await closed.json()).toEqual({
      district: OPEN,
      before: { status: "ready", registrationClosed: false },
      after: { status: "ready", registrationClosed: true, full: true, freeSlots: 0 },
    });
    expect(await districtCapacity(db, OPEN)).toEqual({ freeSlots: 0, full: true, manuallyClosed: true });
    // Zavřený okres není plný: web to musí umět rozlišit, jinak by o prázdném okrese psal „plno“.
    const landing = await (await call("/api/public/landing")).json() as { districts: Array<{ name: string; full: boolean; closed: boolean }> };
    expect(landing.districts.find((d) => d.name === OPEN)).toMatchObject({ full: true, closed: true });
    expect(landing.districts.find((d) => d.name === FULL)).toMatchObject({ full: true, closed: false });
    const list = await (await call("/api/registration/districts")).json() as Array<{ name: string; full: boolean; closed: boolean }>;
    expect(list.find((d) => d.name === OPEN)).toMatchObject({ full: true, closed: true });
    expect(list.find((d) => d.name === FULL)).toMatchObject({ full: true, closed: false });
    expect(list.find((d) => d.name === EMPTY)).toMatchObject({ full: false, closed: false });
    const stats = await (await call("/api/villages/stats")).json() as { fullDistricts: string[] };
    expect(stats.fullDistricts).toEqual(expect.arrayContaining([FULL, OPEN]));

    const res = await call("/api/registration/join", { name: "Jan Novák", email: "jan@example.test", password: "BezpecneHeslo1", district: OPEN });
    expect(res.status).toBe(409);
    expect((await res.json() as { message: string }).message).toBe("Okres Strakonice je zatím zavřený.");

    const reopened = await call("/api/registration/admin/districts/close?district=Strakonice&closed=0", {}, adminToken);
    expect((await reopened.json() as { after: { registrationClosed: boolean; full: boolean } }).after).toMatchObject({ registrationClosed: false, full: false });
    expect((await call("/api/registration/join", { name: "Jan Novák", email: "jan@example.test", password: "BezpecneHeslo1", district: OPEN })).status).toBe(201);
  });
});

describe("čekací listina zavřeného okresu", () => {
  it("neslibuje volné místo v lize, ale zprávu po otevření, a správce ví, na co člověk čeká", async () => {
    await db.batch([
      db.prepare("UPDATE district_registrations SET registration_closed = 1 WHERE district = ?").bind(OPEN),
      db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, team_type) VALUES ('admin-team', 'admin', ?, 'Klub správce', 50000, 'senior')").bind(await villageOf(EMPTY, 0)),
    ]);
    const request = { name: "Jan Novák", email: "jan@example.test", district: OPEN };
    const first = await call("/api/registration/requests", request);
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ accepted: true, waitlist: true });
    const again = await call("/api/registration/requests", request);
    expect(again.status).toBe(409);
    expect((await again.json() as { error: string }).error).toBe("Tenhle e-mail už na čekací listině nebo mezi žádostmi máme. Ozveme se, až okres otevřeme.");
    const { results: alerts } = await db.prepare("SELECT title, body FROM notifications WHERE team_id = 'admin-team'").all();
    expect(alerts).toEqual([{ title: "Čekací listina: Strakonice", body: "Jan Novák čeká, až se okres Strakonice otevře." }]);
  });
});

describe("účet zamčený na okres", () => {
  it("na plný okres: klub v něm nezaloží, jiný otevřený okres si vybrat smí", async () => {
    await db.prepare("UPDATE users SET registration_district = ? WHERE id = 'member'").bind(FULL).run();
    expect(await districtAccess(db, FULL, "member")).toContain("Liga v okrese Prachatice je plná.");
    expect(await districtAccess(db, OPEN, "member")).toBeNull();
    const access = await (await call("/api/registration/access", undefined, memberToken)).json() as { district: string; districts: string[]; homeFull: boolean };
    expect(access).toMatchObject({ homeFull: true, homeClosed: false });
    expect(access.districts).not.toContain(FULL);
    // Nejživější otevřený okres je první.
    expect(access.districts[0]).toBe(OPEN);
  });

  it("na zavřený okres: dozví se, že je zavřený, a jiný otevřený si vybrat smí", async () => {
    await db.batch([
      db.prepare("UPDATE users SET registration_district = ? WHERE id = 'member'").bind(EMPTY),
      db.prepare("UPDATE district_registrations SET registration_closed = 1 WHERE district = ?").bind(EMPTY),
    ]);
    expect(await districtAccess(db, EMPTY, "member")).toBe("Okres Písek je zatím zavřený. Vyber si prosím okres s volným místem.");
    expect(await districtAccess(db, OPEN, "member")).toBeNull();
    const access = await (await call("/api/registration/access", undefined, memberToken)).json();
    expect(access).toMatchObject({ district: EMPTY, homeFull: true, homeClosed: true });
  });

  it("na otevřený okres: zůstává zamčený na něj", async () => {
    await db.prepare("UPDATE users SET registration_district = ? WHERE id = 'member'").bind(OPEN).run();
    expect(await districtAccess(db, OPEN, "member")).toBeNull();
    expect(await districtAccess(db, EMPTY, "member")).toBe("Svůj tým můžeš založit pouze ve vybraném okrese.");
    const access = await (await call("/api/registration/access", undefined, memberToken)).json() as { districts: string[]; homeFull: boolean };
    expect(access).toMatchObject({ districts: [OPEN], homeFull: false, homeClosed: false });
  });
});
