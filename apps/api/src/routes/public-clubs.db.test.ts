/** Adresy klubů pro mapu webu: jen kluby lidí s vlastní adresou, bez AI klubů a bez U21. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { publicLandingRouter } from "./public-landing";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/public", publicLandingRouter);

let mf: Miniflare;
let env: Bindings;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"], kvNamespaces: ["CACHE_KV"],
  });
  const db = await mf.getD1Database("DB");
  env = { DB: db, CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  const village = await db.prepare("SELECT id FROM villages LIMIT 1").first<{ id: string }>();
  const team = (id: string, owner: string, type: string) => db
    .prepare("INSERT INTO teams (id, user_id, village_id, name, budget, team_type) VALUES (?, ?, ?, ?, 1000, ?)").bind(id, owner, village?.id, id, type);
  const website = (id: string, slug: string | null) => db.prepare("INSERT INTO team_websites (team_id, custom_slug) VALUES (?, ?)").bind(id, slug);
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-1', 'u1@example.test', 'x'), ('u-2', 'u2@example.test', 'x'), ('u-3', 'u3@example.test', 'x')"),
    team("human", "u-1", "senior"), team("human-u21", "u-1", "u21"), team("ai-club", "ai", "senior"), team("no-slug", "u-2", "senior"), team("no-website", "u-3", "senior"),
    website("human", "fk-lidsky"), website("human-u21", "fk-lidsky-u21"), website("ai-club", "fk-pocitac"), website("no-slug", null),
  ]);
}, 120_000);

afterAll(async () => { await mf?.dispose(); });

it("vrátí jen seniorské kluby lidí s vlastní adresou, i podruhé z cache", async () => {
  for (let i = 0; i < 2; i++) {
    const res = await app.request("/api/public/clubs", {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slugs: ["fk-lidsky"] });
  }
});
