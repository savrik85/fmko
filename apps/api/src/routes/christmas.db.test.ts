/** Vánoční stránka na skutečné D1 (Miniflare): ukáže se jednou, přání je nepovinné a jedno na účet. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { CHRISTMAS_WISH_MAX } from "@okresni-masina/shared";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";
import { christmasRouter, type ChristmasCard } from "./christmas";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", christmasRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let token: string;

const run = (sql: string) => db.exec(sql.replace(/--[^\n]*/g, "").replace(/\n/g, " "));

function call(path: string, init: { method?: string; body?: unknown; token?: string | null } = {}) {
  const auth = init.token === undefined ? token : init.token;
  return app.request(`/api${path}`, {
    method: init.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  }, env);
}
const open = async () => (await call("/me/christmas/open", { method: "POST" })).json() as Promise<ChristmasCard>;
const sendWish = (text: unknown) => call("/me/christmas/wish", { method: "POST", body: { text } });

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV"],
  });
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV") } as unknown as Bindings;
  await run("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)");
  await run("CREATE TABLE teams (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, parent_team_id TEXT, created_at TEXT)");
  await run(readFileSync(new URL("../../migrations/0345_christmas_cards.sql", import.meta.url), "utf8"));
}, 60_000);

afterAll(async () => { await mf.dispose(); });

beforeEach(async () => {
  // Jen Date: časovače potřebuje Miniflare skutečné.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T12:00:00Z") });
  await db.batch([
    db.prepare("DELETE FROM christmas_cards"),
    db.prepare("DELETE FROM teams"),
    db.prepare("DELETE FROM users"),
    db.prepare("INSERT INTO users (id, email, created_at) VALUES ('u1', 'u1@test.local', '2026-10-01 08:00:00')"),
    db.prepare("INSERT INTO teams (id, user_id, name, parent_team_id, created_at) VALUES ('t1-u21', 'u1', 'Lhota U21', 't1', '2026-09-01'), ('t1', 'u1', 'Sokol Lhota', NULL, '2026-10-01')"),
  ]);
  token = await createSession(env.SESSION_KV, "u1", "u1@test.local", "t1");
});

afterEach(() => { vi.useRealTimers(); });

describe("ukázání stránky", () => {
  it("ukáže se jednou, podruhé už ne", async () => {
    expect(await open()).toEqual({ show: true, wish: null });
    expect(await open()).toEqual({ show: false, wish: null });
  });

  it("na jiném zařízení (jiné přihlášení téhož účtu) se neukáže znovu", async () => {
    expect((await open()).show).toBe(true);
    token = await createSession(env.SESSION_KV, "u1", "u1@test.local", "t1");
    expect((await open()).show).toBe(false);
  });

  it("mobil a počítač otevřené naráz: dostane ji jen jeden", async () => {
    const shown = (await Promise.all(Array.from({ length: 6 }, open))).filter((card) => card.show);
    expect(shown).toHaveLength(1);
  });

  it("platí do půlnoci po Štědrém dni v Praze", async () => {
    vi.setSystemTime(new Date("2026-12-25T00:00:00+01:00"));
    expect((await open()).show).toBe(false);
    vi.setSystemTime(new Date("2026-12-24T23:59:00+01:00"));
    expect((await open()).show).toBe(true);
  });

  it("účet mladší než den ji nedostane, druhý den už ano", async () => {
    await db.prepare("UPDATE users SET created_at = '2026-12-20 09:00:00'").run();
    expect((await open()).show).toBe(false);
    vi.setSystemTime(new Date("2026-12-21T09:00:01Z"));
    expect((await open()).show).toBe(true);
  });

  it("bez přihlášení nic neprozradí ani nezapíše", async () => {
    expect((await call("/me/christmas/open", { method: "POST", token: null })).status).toBe(401);
    expect((await call("/me/christmas/wish", { method: "POST", token: null, body: { text: "x" } })).status).toBe(401);
  });
});

describe("novoroční přání", () => {
  const openNewYear = async () => (await call("/me/new-year/open", { method: "POST" })).json() as Promise<{ show: boolean }>;

  it("ukáže se 1. ledna jednou, i když hráč viděl vánoční stránku", async () => {
    expect((await open()).show).toBe(true);
    vi.setSystemTime(new Date("2027-01-01T00:00:00+01:00"));
    expect(await openNewYear()).toEqual({ show: true });
    expect(await openNewYear()).toEqual({ show: false });
  });

  it("na Silvestra a 2. ledna se neukáže a zobrazení nespálí", async () => {
    for (const day of ["2026-12-31T23:59:59+01:00", "2027-01-02T00:00:00+01:00"]) {
      vi.setSystemTime(new Date(day));
      expect(await openNewYear()).toEqual({ show: false });
    }
    vi.setSystemTime(new Date("2027-01-01T23:59:00+01:00"));
    expect(await openNewYear()).toEqual({ show: true });
  });

  it("nesahá na počty a přání vánoční stránky", async () => {
    vi.setSystemTime(new Date("2027-01-01T10:00:00+01:00"));
    await openNewYear();
    expect(await (await call("/admin/christmas-wishes")).json()).toEqual({ seenCount: 0, wishes: [] });
  });

  it("bez přihlášení odmítne", async () => {
    expect((await call("/me/new-year/open", { method: "POST", token: null })).status).toBe(401);
  });
});

describe("přání", () => {
  it("uloží se k hlavnímu klubu a stránka ho umí ukázat", async () => {
    await open();
    expect((await sendWish("  Trávník, co nezamrzá.\nA víc piva. ")).status).toBe(200);
    expect(await open()).toEqual({ show: false, wish: "Trávník, co nezamrzá.\nA víc piva." });
    const admin = await (await call("/admin/christmas-wishes")).json();
    expect(admin).toMatchObject({ seenCount: 1, wishes: [{ userId: "u1", teamId: "t1", teamName: "Sokol Lhota" }] });
  });

  it("uloží se i bez předchozího zobrazení a stránka pak už nevyskočí", async () => {
    expect((await sendWish("Nové dresy")).status).toBe(200);
    expect(await open()).toEqual({ show: false, wish: "Nové dresy" });
  });

  it("druhé přání první nepřepíše", async () => {
    await sendWish("první");
    expect((await sendWish("druhé")).status).toBe(409);
    expect((await open()).wish).toBe("první");
  });

  it("prázdné, moc dlouhé a jiné než text odmítne", async () => {
    expect((await sendWish("   ")).status).toBe(400);
    expect((await sendWish(42)).status).toBe(400);
    expect((await sendWish("a".repeat(CHRISTMAS_WISH_MAX + 1))).status).toBe(400);
    expect((await sendWish("a".repeat(CHRISTMAS_WISH_MAX))).status).toBe(200);
  });

  it("po Štědrém dni už přání nebere", async () => {
    vi.setSystemTime(new Date("2026-12-25T08:00:00+01:00"));
    expect((await sendWish("pozdě")).status).toBe(410);
  });
});
