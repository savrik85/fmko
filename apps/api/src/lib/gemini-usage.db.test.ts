/**
 * Spotřeba Gemini a došlý kredit (skutečná D1 přes Miniflare, všechny migrace,
 * skutečné `callGemini`, kudy jdou SMS hráčů, a skutečná routa /api/admin/gemini-usage).
 *
 * Gemini je podvržené: odpovídá buď textem s `usageMetadata`, nebo 402, jak to udělalo
 * 21. 12. 2026, když došel předplacený kredit.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { gameRouter } from "../routes/game";
import { requireAdmin } from "../auth/middleware";
import { createSession } from "../auth/session";
import { callGemini, GEMINI_TEXT_MODEL } from "../news/gemini-helper";
import { configureGeminiUsage, costCzk, geminiCreditOut, geminiFetch, pragueDay, recordClaudeFailure, recordClaudeUsage } from "./gemini-usage";
import { CLAUDE_TEXT_MODEL } from "./claude-text";
import { runWatchdog } from "./watchdog";
import type { Bindings } from "../index";

const ADMIN_TEAM = "team-admin";
const PLAYER_TEAM = "team-player";
const GEMINI = "https://generativelanguage.googleapis.com/";

// Stejné zapojení jako v index.ts: admin routy hlídá requireAdmin.
const app = new Hono<{ Bindings: Bindings }>();
app.use("/api/admin/*", requireAdmin);
app.route("/api", gameRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let adminToken: string;
let playerToken: string;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  db = await mf.getD1Database("DB");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const source = readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " ");
    await db.exec(source);
  }
  env = {
    DB: db,
    SESSION_KV: await mf.getKVNamespace("SESSION_KV"),
    CACHE_KV: await mf.getKVNamespace("CACHE_KV"),
  } as unknown as Bindings;
  await db.prepare("INSERT INTO users (id, email, password_hash, is_admin) VALUES ('user-admin', 'admin@example.test', 'x', 1)").run();
  await db.prepare("INSERT INTO users (id, email, password_hash, is_admin) VALUES ('user-player', 'player@example.test', 'x', 0)").run();
  await db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, game_date) VALUES (?, 'user-admin', 'p06', 'SK Správa', 50000, '2026-12-21')")
    .bind(ADMIN_TEAM).run();
  await db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, game_date) VALUES (?, 'user-player', 'p06', 'SK Hráč', 50000, '2026-12-21')")
    .bind(PLAYER_TEAM).run();
  adminToken = await createSession(env.SESSION_KV, "user-admin", "admin@example.test", null);
  playerToken = await createSession(env.SESSION_KV, "user-player", "player@example.test", null);
}, 120_000);

afterAll(async () => {
  configureGeminiUsage(undefined);
  await mf.dispose();
});

beforeEach(() => {
  configureGeminiUsage(env);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Reply = "ok" | "credit" | "error";

/** Podvrhne Gemini. Ostatní požadavky (Miniflare) jdou dál beze změny. */
function fakeGemini(reply: Reply) {
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(GEMINI)) return realFetch(input, init);
    if (reply === "credit") {
      return Response.json({ error: { code: 402, message: "Your prepayment credits are depleted." } }, { status: 402 });
    }
    if (reply === "error") return new Response("upstream", { status: 503 });
    return Response.json({
      candidates: [{ content: { parts: [{ text: "Jasný trenére, chápu." }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 300 },
    });
  });
}

async function usageRow(model = GEMINI_TEXT_MODEL) {
  return db.prepare("SELECT * FROM gemini_usage_daily WHERE day = ? AND model = ?")
    .bind(pragueDay(new Date()), model)
    .first<{ calls: number; input_tokens: number; output_tokens: number; failed_calls: number; credit_errors: number }>();
}

async function adminAlerts(teamId = ADMIN_TEAM): Promise<number> {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE team_id = ? AND title LIKE '%Gemini%'")
    .bind(teamId).first<{ n: number }>();
  return r?.n ?? -1;
}

describe("spotřeba Gemini", () => {
  it("úspěšná odpověď sečte tokeny i s přemýšlením a text dojde volajícímu", async () => {
    fakeGemini("ok");
    expect(await callGemini("klic", "Odpověz trenérovi")).toBe("Jasný trenére, chápu.");
    expect(await usageRow()).toMatchObject({ calls: 1, input_tokens: 1000, output_tokens: 500, credit_errors: 0 });
  });

  it("jiná chyba než kredit se počítá zvlášť a adminy neruší", async () => {
    fakeGemini("error");
    expect(await callGemini("klic", "Odpověz trenérovi")).toBeNull();
    expect(await usageRow()).toMatchObject({ calls: 1, failed_calls: 1, credit_errors: 0 });
    expect(await adminAlerts()).toBe(0);
  });

  it("došlý kredit: hned jedno oznámení adminům, další chyby už ne, hráč nedostane nic", async () => {
    fakeGemini("credit");
    expect(await callGemini("klic", "Odpověz trenérovi")).toBeNull();
    expect(await callGemini("klic", "Odpověz trenérovi")).toBeNull();
    expect(await usageRow()).toMatchObject({ credit_errors: 2 });
    expect(await adminAlerts()).toBe(1);
    expect(await adminAlerts(PLAYER_TEAM)).toBe(0);

    const watchdog = await runWatchdog(env);
    expect(watchdog.problemy.map((p) => p.kod)).toContain("gemini_kredit");
  });

  it("první úspěšné volání po dobití hlášení z hlídače smaže", async () => {
    fakeGemini("ok");
    await callGemini("klic", "Odpověz trenérovi");
    const watchdog = await runWatchdog(env);
    expect(watchdog.problemy.map((p) => p.kod)).not.toContain("gemini_kredit");
  });

  it("hlasový model se počítá zvlášť", async () => {
    fakeGemini("ok");
    await geminiFetch("gemini-3.8-flash-tts", `${GEMINI}v1beta/models/gemini-3.8-flash-tts:generateContent`, { method: "POST", body: "{}" });
    expect(await usageRow("gemini-3.8-flash-tts")).toMatchObject({ calls: 1, input_tokens: 1000, output_tokens: 500 });
  });

  it("admin vidí dnešek v korunách a že kredit zase jede", async () => {
    const res = await app.request("/api/admin/gemini-usage?days=7", { headers: { Authorization: `Bearer ${adminToken}` } }, env);
    expect(res.status).toBe(200);
    const body = await res.json() as {
      days: Array<{ day: string; calls: number; czk: number | null; creditErrors: number; failedCalls: number }>;
      creditOutSince: string | null;
    };
    const today = pragueDay(new Date());
    const expected = (costCzk(GEMINI_TEXT_MODEL, today, 2000, 1000) ?? 0) + (costCzk("gemini-3.8-flash-tts", today, 1000, 500) ?? 0);
    expect(body.days[0]).toMatchObject({ day: today, calls: 3, creditErrors: 2, failedCalls: 1 });
    expect(body.days[0].czk).toBeCloseTo(expected, 6);
    expect(body.creditOutSince).toBeNull();
  });

  it("Claude se počítá zvlášť a do korun Gemini se nemíchá", async () => {
    const load = async () => (await (await app.request("/api/admin/gemini-usage?days=7", { headers: { Authorization: `Bearer ${adminToken}` } }, env)).json() as {
      days: Array<{ calls: number; czk: number; claudeCalls: number; claudeCzk: number }>;
    }).days[0];
    const before = await load();
    await recordClaudeUsage(CLAUDE_TEXT_MODEL, { input_tokens: 4500, output_tokens: 600 });
    const after = await load();
    expect(after).toMatchObject({ calls: before.calls, czk: before.czk, claudeCalls: 1 });
    // 4 500 × 2 $ + 600 × 10 $ za milion, kurz 22,9.
    expect(after.claudeCzk).toBeCloseTo(0.3435, 6);
  });

  it("došlé kredity Claude: jedno oznámení adminům a hlídač Gemini se neplete", async () => {
    const claudeAlerts = async () => (await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE team_id = ? AND title LIKE '%Claude%'")
      .bind(ADMIN_TEAM).first<{ n: number }>())?.n;
    await recordClaudeFailure(CLAUDE_TEXT_MODEL, 529, "Overloaded");
    expect(await claudeAlerts()).toBe(0);
    await recordClaudeFailure(CLAUDE_TEXT_MODEL, 400, "You have reached your specified workspace API usage limits.");
    await recordClaudeFailure(CLAUDE_TEXT_MODEL, 400, "Your credit balance is too low to access the Claude API.");
    expect(await claudeAlerts()).toBe(1);
    // Strop platí do konce měsíce: připomínat ho každý den nemá smysl, nový měsíc se ozve znovu.
    const [thisMonth, nextMonth] = [new Date("2027-03-20T10:00:00Z"), new Date("2027-04-15T10:00:00Z")];
    const limit = "You have reached your specified workspace API usage limits.";
    await recordClaudeFailure(CLAUDE_TEXT_MODEL, 400, limit, thisMonth);
    await recordClaudeFailure(CLAUDE_TEXT_MODEL, 400, limit, new Date("2027-03-28T10:00:00Z"));
    expect(await claudeAlerts()).toBe(2);
    await recordClaudeFailure(CLAUDE_TEXT_MODEL, 400, limit, nextMonth);
    expect(await claudeAlerts()).toBe(3);
    expect(await geminiCreditOut(db)).toBeNull();
    expect(await usageRow(CLAUDE_TEXT_MODEL)).toMatchObject({ credit_errors: 2, failed_calls: 1 });
  });

  it("úspěšný Claude nezakryje došlý kredit Gemini", async () => {
    fakeGemini("credit");
    await callGemini("klic", "Odpověz trenérovi");
    await recordClaudeUsage(CLAUDE_TEXT_MODEL, { input_tokens: 1, output_tokens: 1 }, new Date(Date.now() + 1000));
    expect(await geminiCreditOut(db)).not.toBeNull();
    fakeGemini("ok");
    await callGemini("klic", "Odpověz trenérovi");
  });

  it("přepínač SMS: bez klíče zapnout nejde, s klíčem ano, hráč na něj nemůže", async () => {
    const post = (mode: string, token: string, e: Bindings) =>
      app.request(`/api/admin/claude-sms?mode=${mode}`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }, e);
    expect((await post("on", adminToken, env)).status).toBe(503);
    const withKey = { ...env, ANTHROPIC_API_KEY: "c-key" } as Bindings;
    expect((await post("on", playerToken, withKey)).status).toBe(403);
    expect((await post("ano", adminToken, withKey)).status).toBe(400);
    expect(await (await post("on", adminToken, withKey)).json()).toEqual({ ok: true, on: true });
    expect(await (await post("off", adminToken, withKey)).json()).toEqual({ ok: true, on: false });
  });

  it("hráč bez admin práv spotřebu neuvidí", async () => {
    const res = await app.request("/api/admin/gemini-usage", { headers: { Authorization: `Bearer ${playerToken}` } }, env);
    expect(res.status).toBe(403);
  });

  it("bez nastavení (skripty, testy) se jen volá Gemini a nic se nezapisuje", async () => {
    configureGeminiUsage(undefined);
    fakeGemini("ok");
    const before = await usageRow();
    await callGemini("klic", "Odpověz trenérovi");
    expect(await usageRow()).toEqual(before);
  });
});
