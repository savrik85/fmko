/** Přidání obce nového okresu přes administraci (POST /admin/seed-data/villages) na skutečné D1 (Miniflare). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";
import { gameRouter } from "./game";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", gameRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let adminToken: string;
let playerToken: string;

const SVOR = { id: "cl-svor", name: "Svor", district: "Česká Lípa", region: "Liberecký kraj", population: 710, size: "hamlet", lat: 50.7919, lng: 14.5969 };
const add = async (over: Record<string, unknown> = {}, token = adminToken) => {
  const res = await app.request("/api/admin/seed-data/villages", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...SVOR, ...over }),
  }, env);
  return { status: res.status, body: await res.json() as { ok?: boolean; added?: boolean; error?: string } };
};

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"], kvNamespaces: ["SESSION_KV"] });
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV") } as unknown as Bindings;
  await db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, is_admin INTEGER NOT NULL DEFAULT 0)");
  await db.exec("INSERT INTO users (id, email, is_admin) VALUES ('admin', 'admin@example.test', 1), ('player', 'player@example.test', 0)");
  adminToken = await createSession(env.SESSION_KV, "admin", "admin@example.test", null);
  playerToken = await createSession(env.SESSION_KV, "player", "player@example.test", null);
  await db.exec("CREATE TABLE villages (id TEXT PRIMARY KEY, name TEXT NOT NULL, district TEXT NOT NULL, region TEXT NOT NULL, population INTEGER NOT NULL, size TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, flavor_facts TEXT)");
}, 60_000);

afterAll(async () => { await mf.dispose(); });
beforeEach(async () => { await db.exec("DELETE FROM villages"); });

describe("přidání obce přes administraci", () => {
  it("založí obec se všemi údaji", async () => {
    expect(await add()).toEqual({ status: 200, body: { ok: true, added: true } });
    expect(await db.prepare("SELECT * FROM villages").first()).toEqual({ ...SVOR, flavor_facts: null });
  });

  it("hráč, který není správce, obec nepřidá", async () => {
    expect((await add({}, playerToken)).status).toBe(403);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM villages").first()).toEqual({ n: 0 });
  });

  it("existující obec nepřepíše, takže nahrávání jde bezpečně zopakovat", async () => {
    await add();
    expect((await add({ name: "Jiná", population: 1 })).body).toEqual({ ok: true, added: false });
    expect(await db.prepare("SELECT name, population FROM villages").first()).toEqual({ name: "Svor", population: 710 });
  });

  it.each([
    ["chybí okres", { district: " " }], ["chybí název", { name: undefined }], ["nula obyvatel", { population: 0 }],
    ["obyvatelé textem", { population: "710" }], ["neznámá velikost", { size: "vesnice" }],
    ["souřadnice mimo Česko", { lat: 14.5969, lng: 50.7919 }], ["chybí souřadnice", { lat: null }],
  ])("odmítne neplatnou obec: %s", async (_label, over) => {
    expect((await add(over)).status).toBe(400);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM villages").first()).toEqual({ n: 0 });
  });
});
