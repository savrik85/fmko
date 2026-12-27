/**
 * Výzva k zapnutí upozornění se hráčům vracela každých 14 dní, i když ji odklepli
 * (deset hráčů opakovaně, dva pětkrát), a kdo na ni neklikl, měl ji na Přehledu pořád.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import type { Bindings } from "../index";
import { claimPushPrompt, MAX_SHOWN_DAYS } from "../community/push-prompt";
import { pushRouter } from "./push";

let miniflare: Miniflare;
let db: D1Database;
let env: Bindings;

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV"],
  });
  db = await miniflare.getD1Database("DB");
  const sessionKv = await miniflare.getKVNamespace("SESSION_KV") as unknown as KVNamespace;
  await db.exec("CREATE TABLE teams (id TEXT PRIMARY KEY, user_id TEXT NOT NULL)");
  await db.exec("CREATE TABLE push_subscriptions (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  await db.exec(readFileSync(new URL("../../migrations/0357_push_prompt.sql", import.meta.url), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  await db.exec("INSERT INTO teams (id, user_id) VALUES ('t1', 'u1'), ('t2', 'u2')");
  const now = new Date().toISOString();
  for (const n of [1, 2]) {
    await sessionKv.put(`session:tok${n}`, JSON.stringify({ userId: `u${n}`, email: `u${n}@test.local`, teamId: `t${n}`, createdAt: now, renewedAt: now, indexed: true }));
  }
  env = { DB: db, SESSION_KV: sessionKv } as unknown as Bindings;
});

afterAll(async () => { await miniflare.dispose(); });

beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM push_prompts"), db.prepare("DELETE FROM push_subscriptions")]);
});

function post(path: string, body: unknown = {}, token: string | null = "tok1"): Promise<Response> {
  return Promise.resolve(pushRouter.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }, env));
}

async function opens(body: unknown = {}, token = "tok1"): Promise<boolean> {
  const res = await post("/push/prompt/open", body, token);
  expect(res.status).toBe(200);
  return (await res.json() as { show: boolean }).show;
}

const answerOf = async (userId: string) =>
  (await db.prepare("SELECT answer FROM push_prompts WHERE user_id = ?").bind(userId).first<{ answer: string | null }>())?.answer ?? null;

describe("výzva k zapnutí upozornění", () => {
  it("odklepnutá se už nevrátí a cizího účtu se to netýká", async () => {
    expect(await opens()).toBe(true);
    expect((await post("/push/prompt/dismiss")).status).toBe(200);
    expect(await opens()).toBe(false);
    for (const day of ["2027-01-10", "2027-06-01", "2028-01-01"]) expect(await claimPushPrompt(db, "u1", day)).toBe(false);
    expect(await opens({}, "tok2")).toBe(true);
  });

  it("odklepnutí, které si z dřívějška pamatuje jen prohlížeč, se přenese na účet", async () => {
    expect(await opens({ remembered: "dismissed" })).toBe(false);
    expect(await answerOf("u1")).toBe("dismissed");
    // Jiné zařízení téhož hráče už se jen zeptá.
    expect(await opens()).toBe(false);
  });

  it("bez reakce skončí po třech různých dnech", async () => {
    const days = ["2027-01-01", "2027-01-02", "2027-01-09"];
    expect(days).toHaveLength(MAX_SHOWN_DAYS);
    for (const day of days) {
      expect(await claimPushPrompt(db, "u1", day)).toBe(true);
      // Víc otevření Přehledu za den je pořád jeden den.
      expect(await claimPushPrompt(db, "u1", day)).toBe(true);
    }
    expect(await claimPushPrompt(db, "u1", "2027-01-10")).toBe(false);
    expect(await claimPushPrompt(db, "u1", "2027-03-01")).toBe(false);
  });

  it("kdo si upozornění zapnul, výzvu nedostane, ani když odběr zmizí", async () => {
    const res = await post("/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "k", auth: "a" } });
    expect(res.status).toBe(200);
    expect(await answerOf("u1")).toBe("enabled");
    await db.prepare("DELETE FROM push_subscriptions").run();
    expect(await opens()).toBe(false);
  });

  it("kdo má odběr zapnutý z doby před touhle tabulkou, výzvu na dalším zařízení nedostane", async () => {
    await db.prepare("INSERT INTO push_subscriptions (id, team_id, endpoint, p256dh, auth) VALUES ('s1', 't1', 'https://web.push.apple.com/x', 'k', 'a')").run();
    expect(await opens()).toBe(false);
    expect(await opens({}, "tok2")).toBe(true);
  });

  it("nesmyslnou odpověď prohlížeče nebere vážně a bez přihlášení vrací 401", async () => {
    expect(await opens({ remembered: "whatever" })).toBe(true);
    expect(await answerOf("u1")).toBeNull();
    expect((await post("/push/prompt/open", {}, null)).status).toBe(401);
    expect((await post("/push/prompt/dismiss", {}, null)).status).toBe(401);
  });
});
