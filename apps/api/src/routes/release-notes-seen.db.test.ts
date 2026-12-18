/** Přečtené novinky patří účtu: přečtení na jednom zařízení platí na všech (Miniflare + D1). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";
import { menuBadgesRouter } from "./menu-badges";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", menuBadgesRouter);

let mf: Miniflare;
let env: Bindings;

function call(token: string | null, init: { method?: string; body?: string } = {}) {
  return app.request("/api/me/release-notes-seen", {
    ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }, env);
}
const seen = async (token: string) => ((await (await call(token)).json()) as { key: string | null }).key;
const save = (token: string | null, key: unknown) => call(token, { method: "PUT", body: JSON.stringify({ key }) });

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV"],
  });
  const db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV") } as unknown as Bindings;
  await db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT)");
  await db.exec(readFileSync(new URL("../../migrations/0346_release_notes_seen.sql", import.meta.url), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  await db.exec("INSERT INTO users (id, email) VALUES ('u1', 'u1@test.local'), ('u2', 'u2@test.local')");
}, 60_000);

afterAll(async () => { await mf.dispose(); });

it("přečtení na mobilu platí i na počítači, cizího účtu se netýká a starší verze webu ho nevrátí", async () => {
  const phone = await createSession(env.SESSION_KV, "u1", "u1@test.local", "t1");
  const desktop = await createSession(env.SESSION_KV, "u1", "u1@test.local", "t1");
  const other = await createSession(env.SESSION_KV, "u2", "u2@test.local", "t2");
  expect(await seen(desktop)).toBeNull();

  expect((await save(phone, "2026-12-03|Zimní vzhled")).status).toBe(200);
  expect(await seen(desktop)).toBe("2026-12-03|Zimní vzhled");
  expect(await seen(other)).toBeNull();

  await save(desktop, "2026-11-29|Za kolik ho pustíte?");
  expect(await seen(phone)).toBe("2026-12-03|Zimní vzhled");
  await save(desktop, "2026-12-03|Druhý záznam téhož dne");
  expect(await seen(phone)).toBe("2026-12-03|Druhý záznam téhož dne");
});

it("bez přihlášení a s nesmyslem nic nezapíše", async () => {
  const token = await createSession(env.SESSION_KV, "u2", "u2@test.local", "t2");
  expect((await call(null)).status).toBe(401);
  expect((await save(null, "2026-12-03|Zimní vzhled")).status).toBe(401);
  for (const key of [undefined, 5, "", "bez data", `2026-12-03|${"x".repeat(201)}`]) expect((await save(token, key)).status).toBe(400);
  expect(await seen(token)).toBeNull();
});
