/**
 * Zapomenuté heslo na skutečné D1 a KV (Miniflare). Hra e-maily neposílá: hráč požádá, správce
 * v administraci vyrobí jednorázový odkaz a pošle ho ze své schránky.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { authRouter } from "./auth";
import { passwordResetRouter } from "./password-reset";
import { requireAdmin } from "../auth/middleware";
import { hashPassword, verifyPassword } from "../auth/password";
import { createSession, getSession } from "../auth/session";
import type { Bindings } from "../index";

const app = new Hono<{ Bindings: Bindings }>();
app.use("/api/admin/*", requireAdmin); // stejně jako v index.ts
app.route("/api", passwordResetRouter);
app.route("/api/auth", authRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let adminToken: string;
let ip = 0;

async function sql(source: string) {
  for (const statement of source.replace(/--[^\n]*/g, "").split(";").map((s) => s.trim()).filter(Boolean)) await db.prepare(statement).run();
}
function call(path: string, body?: unknown, token?: string, address = `203.0.113.${ip}`) {
  return app.request(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": address, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, env);
}
const ask = (email: string, address?: string) => call("/api/password-reset/request", { email }, undefined, address);
const requests = async () => (await db.prepare("SELECT id, user_id, status, token_hash FROM password_resets").all<{ id: string; user_id: string; status: string; token_hash: string | null }>()).results;
const notices = async () => (await db.prepare("SELECT title, body, action_url FROM notifications").all<{ title: string; body: string; action_url: string }>()).results;
async function link(): Promise<string> {
  await ask("hrac@example.test");
  const res = await call(`/api/admin/password-resets/${(await requests())[0].id}/link`, {}, adminToken);
  expect(res.status).toBe(200);
  return (await res.json() as { token: string }).token;
}
const passwordWorks = async (password: string) =>
  verifyPassword(password, (await db.prepare("SELECT password_hash FROM users WHERE id = 'player'").first<{ password_hash: string }>())!.password_hash);

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"], kvNamespaces: ["SESSION_KV", "CACHE_KV"] });
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  await sql(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, is_admin INTEGER DEFAULT 0);
    CREATE TABLE teams (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, team_type TEXT, parent_team_id TEXT);
    CREATE TABLE notifications (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, body TEXT, action_url TEXT);
    CREATE TABLE conversations (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, pinned INTEGER, unread_count INTEGER, last_message_text TEXT, last_message_at TEXT, created_at TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, sender_type TEXT, sender_name TEXT, body TEXT, metadata TEXT, sent_at TEXT);`);
  await sql(readFileSync(new URL("../../migrations/0295_rate_limit_counters.sql", import.meta.url), "utf8"));
  await sql(readFileSync(new URL("../../migrations/0354_password_resets.sql", import.meta.url), "utf8"));
});
afterAll(async () => { await mf?.dispose(); });
beforeEach(async () => {
  ip += 1;
  await sql("DELETE FROM users; DELETE FROM teams; DELETE FROM notifications; DELETE FROM conversations; DELETE FROM messages; DELETE FROM password_resets; DELETE FROM rate_limit_counters;");
  await db.prepare("INSERT INTO users (id, email, password_hash, is_admin) VALUES ('admin', 'spravce@example.test', 'x', 1), ('player', 'Hrac@example.test', ?, 0)")
    .bind(await hashPassword("StareHeslo1")).run();
  await sql("INSERT INTO teams (id, user_id, name) VALUES ('admin-team', 'admin', 'SK Správce'), ('player-team', 'player', 'SK Hráč')");
  adminToken = await createSession(env.SESSION_KV, "admin", "spravce@example.test", null);
});

describe("žádost o nové heslo", () => {
  it("založí žádost a správci pošle oznámení s klubem, bez e-mailu", async () => {
    expect((await ask(" HRAC@example.test ")).status).toBe(200);
    expect(await requests()).toEqual([expect.objectContaining({ user_id: "player", status: "requested", token_hash: null })]);
    const [notice, ...rest] = await notices();
    expect(rest).toEqual([]);
    expect(notice.body).toContain("SK Hráč");
    expect(`${notice.title} ${notice.body}`).not.toContain("example.test");
    expect(notice.action_url).toBe("/admin?tab=lide");
  });
  it("správce dostane i SMS do telefonu svého klubu s tlačítkem na žádosti", async () => {
    await ask("hrac@example.test");
    const { results } = await db.prepare("SELECT c.team_id, c.title, c.unread_count, m.body, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id")
      .all<{ team_id: string; title: string; unread_count: number; body: string; metadata: string }>();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ team_id: "admin-team", title: "Správa hry", unread_count: 1 });
    expect(results[0].body).toContain("SK Hráč");
    expect(JSON.parse(results[0].metadata)).toEqual({ type: "guide", href: "/admin?tab=lide", label: "Otevřít žádosti" });
  });
  it("u neznámého e-mailu odpoví úplně stejně a nic nezaloží", async () => {
    const known = await ask("hrac@example.test");
    const unknown = await ask("nikdo@example.test");
    expect(unknown.status).toBe(known.status);
    expect(await unknown.json()).toEqual(await known.json());
    expect(await requests()).toHaveLength(1);
    expect(await notices()).toHaveLength(1);
  });
  it("opakovaná žádost nezaloží druhou a už poslaný odkaz nezneplatní", async () => {
    const token = await link();
    await ask("hrac@example.test");
    expect(await requests()).toHaveLength(1);
    expect((await call("/api/password-reset/check", { token })).status).toBe(200);
  });
  it("odmítne nesmyslný e-mail i tělo", async () => {
    for (const body of [null, {}, { email: 5 }, { email: "neni-email" }]) expect((await call("/api/password-reset/request", body)).status).toBe(400);
  });
  it("jeden e-mail správce nezahltí, ani když se žádá z různých adres", async () => {
    for (let i = 0; i < 6; i++) expect((await ask("hrac@example.test", `198.51.100.${i}`)).status).toBe(200);
    expect((await notices()).length).toBeLessThanOrEqual(3);
  });
  it("z jedné adresy projde nejvýš deset žádostí za hodinu", async () => {
    for (let i = 0; i < 10; i++) expect((await ask(`n${i}@example.test`)).status).toBe(200);
    expect((await ask("n10@example.test")).status).toBe(429);
  });
});

describe("odkaz od správce", () => {
  it("seznam i odkaz dostane jen správce", async () => {
    await ask("hrac@example.test");
    const id = (await requests())[0].id;
    const memberToken = await createSession(env.SESSION_KV, "player", "hrac@example.test", null);
    expect((await call("/api/admin/password-resets")).status).toBe(401);
    expect((await call("/api/admin/password-resets", undefined, memberToken)).status).toBe(403);
    expect((await call(`/api/admin/password-resets/${id}/link`, {}, memberToken)).status).toBe(403);
    const list = await (await call("/api/admin/password-resets", undefined, adminToken)).json() as Array<Record<string, unknown>>;
    expect(list).toEqual([expect.objectContaining({ id, email: "Hrac@example.test", team_name: "SK Hráč", status: "requested" })]);
    expect(JSON.stringify(list)).not.toContain("hash");
  });
  it("v databázi je jen otisk odkazu a nový odkaz zneplatní starý", async () => {
    const first = await link();
    const [row] = await requests();
    expect(row.status).toBe("sent");
    expect(row.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.token_hash).not.toBe(first);
    const second = (await (await call(`/api/admin/password-resets/${row.id}/link`, {}, adminToken)).json() as { token: string }).token;
    expect((await call("/api/password-reset/check", { token: first })).status).toBe(410);
    expect((await call("/api/password-reset/check", { token: second })).status).toBe(200);
  });
  it("neexistující žádost je 404", async () => {
    expect((await call("/api/admin/password-resets/nic/link", {}, adminToken)).status).toBe(404);
  });
});

describe("nastavení nového hesla", () => {
  it("změní heslo, odhlásí všechna zařízení a odkaz funguje jen jednou", async () => {
    const oldSession = await createSession(env.SESSION_KV, "player", "hrac@example.test", "player-team");
    const token = await link();
    expect(await (await call("/api/password-reset/check", { token })).json()).toEqual({ email: "Hrac@example.test" });
    expect((await call("/api/password-reset/confirm", { token, password: "NoveHeslo2" })).status).toBe(200);
    expect(await passwordWorks("NoveHeslo2")).toBe(true);
    expect(await passwordWorks("StareHeslo1")).toBe(false);
    expect(await getSession(env.SESSION_KV, oldSession)).toBeNull();
    expect((await call("/api/password-reset/confirm", { token, password: "DalsiHeslo3" })).status).toBe(410);
    expect(await passwordWorks("NoveHeslo2")).toBe(true);
    expect(await (await call("/api/admin/password-resets", undefined, adminToken)).json()).toEqual([]);
  });
  it("prošlý odkaz ani slabé heslo neprojde", async () => {
    const token = await link();
    expect((await call("/api/password-reset/confirm", { token, password: "slabe" })).status).toBe(400);
    await sql("UPDATE password_resets SET expires_at = '2000-01-01T00:00:00.000Z'");
    expect((await call("/api/password-reset/check", { token })).status).toBe(410);
    expect((await call("/api/password-reset/confirm", { token, password: "NoveHeslo2" })).status).toBe(410);
    expect(await passwordWorks("StareHeslo1")).toBe(true);
  });
  it("souběžné použití odkazu projde jen jednou", async () => {
    const token = await link();
    const results = await Promise.all(["NoveHeslo2", "NoveHeslo3"].map((password) => call("/api/password-reset/confirm", { token, password })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
  });
  it("když zařízení nejde odhlásit, heslo se nezmění a stejný odkaz jde zkusit znovu", async () => {
    const oldSession = await createSession(env.SESSION_KV, "player", "hrac@example.test", "player-team");
    const token = await link();
    const working = env;
    env = { ...env, SESSION_KV: { list: async () => { throw new Error("KV neodpovídá"); } } } as unknown as Bindings;
    const refused = await call("/api/password-reset/confirm", { token, password: "NoveHeslo2" });
    env = working;
    expect(refused.status).toBe(503);
    expect(await passwordWorks("StareHeslo1")).toBe(true);
    expect((await call("/api/password-reset/confirm", { token, password: "NoveHeslo2" })).status).toBe(200);
    expect(await passwordWorks("NoveHeslo2")).toBe(true);
    expect(await getSession(env.SESSION_KV, oldSession)).toBeNull();
  });
  it("poslaný odkaz přestane platit, když si hráč heslo změní v nastavení", async () => {
    const token = await link();
    const session = await createSession(env.SESSION_KV, "player", "hrac@example.test", "player-team");
    expect((await call("/api/auth/change-password", { currentPassword: "StareHeslo1", newPassword: "NoveHeslo2" }, session)).status).toBe(200);
    expect((await call("/api/password-reset/check", { token })).status).toBe(410);
    expect((await call("/api/password-reset/confirm", { token, password: "CiziHeslo3" })).status).toBe(410);
    expect(await passwordWorks("NoveHeslo2")).toBe(true);
  });
  it("poslaný odkaz přestane platit, když heslo změní správce", async () => {
    const token = await link();
    expect((await call("/api/auth/admin/change-password", { userId: "player", newPassword: "NoveHeslo2" }, adminToken)).status).toBe(200);
    expect((await call("/api/password-reset/confirm", { token, password: "CiziHeslo3" })).status).toBe(410);
    expect(await passwordWorks("NoveHeslo2")).toBe(true);
    expect(await requests()).toEqual([]);
  });
  it("po dokončení jde o heslo požádat znovu", async () => {
    await call("/api/password-reset/confirm", { token: await link(), password: "NoveHeslo2" });
    await ask("hrac@example.test");
    expect((await requests()).filter((r) => r.status === "requested")).toHaveLength(1);
  });
});
