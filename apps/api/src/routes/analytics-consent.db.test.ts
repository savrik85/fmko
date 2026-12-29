/** Souhlas s měřením (/api/me/analytics-consent, /auth/me) na skutečné D1 se všemi migracemi. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";
import { accountConsent, CONSENT_REQUIRED_SINCE } from "../lib/analytics-consent";
import { analyticsConsentRouter } from "./analytics-consent";
import { authRouter } from "./auth";
import { uiPrefsRouter } from "./ui-prefs";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", analyticsConsentRouter);
app.route("/api", uiPrefsRouter);
app.route("/auth", authRouter);

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
const tokens: Record<string, string> = {};

const headers = (user: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${tokens[user]}` });
const choose = (user: string, body: string) => app.request("/api/me/analytics-consent", { method: "PUT", headers: headers(user), body }, env);
async function me(user: string) {
  const res = await app.request("/auth/me", { headers: headers(user) }, env);
  expect(res.status).toBe(200);
  return (await res.json() as { analyticsConsent?: string }).analyticsConsent;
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
  await db.exec("ALTER TABLE users ADD COLUMN last_activity_at TEXT");
  for (const [id, createdAt] of [["old", "2026-06-01 10:00:00"], ["new", CONSENT_REQUIRED_SINCE]]) {
    await db.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, 'x', ?)").bind(id, `${id}@example.test`, createdAt).run();
    tokens[id] = await createSession(env.SESSION_KV, id, `${id}@example.test`, null);
  }
}, 120_000);
afterAll(async () => { await mf?.dispose(); });
beforeEach(async () => { await db.prepare("UPDATE users SET ui_prefs = NULL").run(); });

describe("souhlas s měřením", () => {
  it("hranice nového účtu platí pro oba zápisy data", () => {
    const since = "2026-12-30 03:00:00";
    expect(accountConsent(null, "2026-12-30 02:59:59", since)).toBe("legacy");
    expect(accountConsent(null, "2026-12-30T02:59:59.999Z", since)).toBe("legacy");
    expect(accountConsent(null, "2026-12-30 03:00:00", since)).toBe("ask");
    expect(accountConsent(null, "2026-12-30T03:00:00.000Z", since)).toBe("ask");
  });

  it("účet bez data založení je starý a lištu nedostane", () => {
    expect(accountConsent(null, null)).toBe("legacy");
  });

  it("ptá se jen nového účtu, starému běží měření dál", async () => {
    expect(await me("new")).toBe("ask");
    expect(await me("old")).toBe("legacy");
  });

  it("uloží volbu s datem a verzí, jde změnit a nesahá na cizí účet ani na jiné předvolby", async () => {
    await app.request("/api/me/ui-prefs", { method: "PUT", headers: headers("new"), body: JSON.stringify({ replayView: "3d" }) }, env);
    expect((await choose("new", JSON.stringify({ choice: "denied" }))).status).toBe(200);
    expect(await me("new")).toBe("denied");
    expect(await me("old")).toBe("legacy");
    await app.request("/api/me/ui-prefs", { method: "PUT", headers: headers("new"), body: JSON.stringify({ winterTheme: false }) }, env);
    expect((await choose("new", JSON.stringify({ choice: "granted" }))).status).toBe(200);
    expect(await me("new")).toBe("granted");
    const row = await db.prepare("SELECT ui_prefs FROM users WHERE id = 'new'").first<{ ui_prefs: string }>();
    expect(JSON.parse(row!.ui_prefs)).toEqual({
      replayView: "3d", winterTheme: false, analyticsConsent: { choice: "granted", at: expect.any(String), version: 1 },
    });
  });

  it("starý hráč si měření vypne", async () => {
    expect((await choose("old", JSON.stringify({ choice: "denied" }))).status).toBe(200);
    expect(await me("old")).toBe("denied");
  });

  it("poškozené předvolby nejsou souhlas a uložení je opraví", async () => {
    await db.prepare("UPDATE users SET ui_prefs = '{broken' WHERE id = 'new'").run();
    expect(await me("new")).toBe("ask");
    expect((await choose("new", JSON.stringify({ choice: "denied" }))).status).toBe(200);
    expect(await me("new")).toBe("denied");
  });

  it("odmítne nesmysl i nepřihlášeného", async () => {
    for (const body of ["{}", "null", "{x", JSON.stringify({ choice: "legacy" }), JSON.stringify({ choice: true })]) {
      expect((await choose("new", body)).status, body).toBe(400);
    }
    expect((await app.request("/api/me/analytics-consent", { method: "PUT", body: JSON.stringify({ choice: "granted" }) }, env)).status).toBe(401);
    expect(await me("new")).toBe("ask");
  });
});
