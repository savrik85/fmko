/**
 * Kolik z vlákna vidí hráč, když trenérovi odpovídá (ai-player-chat.ts `REPLY_HISTORY_LIMIT`):
 * v rozhovoru, který začal hráč (ai-player-spawn.ts), i když napsal první trenér (coach-initiated.ts).
 *
 * Prod 29. 12. (Malenice): trenér napsal Lukáčovi, že si na něj kabina stěžuje a přijde o pásku.
 * Večer mu na „Však jsem ti psal!!!“ Lukáč odpověděl, že o důvodu „tam nestálo ani slovko“. Do zadání
 * šlo jen posledních 6 zpráv a jednu z nich zabrala systémová poznámka o slibu.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";

vi.mock("../lib/ai-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ai-provider")>()),
  isAiEnabled: vi.fn(async () => true),
  aiContextFromEnv: vi.fn(async () => ({ provider: "gemini" })),
  generateText: vi.fn(),
}));
vi.mock("./chat-kontext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-kontext")>()),
  zpozdeniOdpovedi: () => 0,
}));
vi.mock("./left-on-read", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./left-on-read")>()),
  leftOnReadChance: () => 0,
}));

import { Hono } from "hono";
import { generateText } from "../lib/ai-provider";
import { messagingRouter } from "../routes/messaging";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";

const TEAM = "team-malenice";
const PLAYER = "p-lukac";
const CONV = "conv-lukac";
const REASON = "hodně hráčů z kabiny si na tebe stěžovalo, že jsi nepříjemný";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", messagingRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let token: string;
let background: Promise<unknown>[] = [];

/** Čas zprávy před `minutes` minutami. */
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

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
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  // Sloupec je na produkci přidaný ručně, v migracích chybí.
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('user-malenice', 'malenice@example.test', 'x')"),
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('s4', 4, 'active')"),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, game_date) VALUES (?, 'user-malenice', 'p06', 'TJ CHORE MALENICE', 50000, '2026-12-29T16:00:00.000Z')").bind(TEAM),
    db.prepare(
      `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar, status, coach_relationship, weekly_wage)
       VALUES (?, ?, 'Milan', 'Lukáč', 31, 'DEF', 40, '{}', '{}', '{}', '{}', '{}', 'active', 50, 400)`,
    ).bind(PLAYER, TEAM),
    db.prepare("INSERT INTO conversations (id, team_id, type, title, participant_id) VALUES (?, ?, 'player', 'Milan Lukáč', ?)").bind(CONV, TEAM, PLAYER),
  ]);
  token = await createSession(env.SESSION_KV, "user-malenice", "malenice@example.test", null);
}, 120_000);

afterAll(async () => { await mf.dispose(); });

beforeEach(async () => {
  background = [];
  vi.mocked(generateText).mockReset();
  vi.mocked(generateText).mockImplementation(async (_ctx, prompt) => {
    if (String(prompt).includes("KONKRÉTNÍ slib")) return JSON.stringify({ kind: "none", quote: "" });
    return JSON.stringify({ body: "Dobre, tréner.", conversation_complete: false });
  });
  await db.batch([
    db.prepare("DELETE FROM messages WHERE conversation_id = ?").bind(CONV),
    db.prepare("UPDATE teams SET phone_credit = 36, phone_credit_date = '2026-12-29' WHERE id = ?").bind(TEAM),
    db.prepare("UPDATE conversations SET ai_thread_active = 0, ai_thread_state = NULL WHERE id = ?").bind(CONV),
  ]);
});

type Sender = "user" | "player" | "system";
async function seed(messages: Array<[Sender, number, string]>) {
  await db.batch(messages.map(([sender, minutes, body], i) => db.prepare(
    "INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at, read) VALUES (?, ?, ?, ?, 'x', ?, ?, 1)",
  ).bind(`m-${i}`, CONV, sender, sender === "player" ? PLAYER : sender === "user" ? TEAM : null, body, ago(minutes))));
}

/** Rozhovor začal hráč a čeká na trenéra, jako Lukáč na produkci. */
async function openPlayerThread() {
  await db.prepare("UPDATE conversations SET ai_thread_active = 1, ai_thread_state = ? WHERE id = ?").bind(JSON.stringify({
    trigger: "heard_criticism", scenario_id: "heard_criticism", max_replies: 3, current_replies: 0, awaiting: "coach",
    initiated_at: ago(2), player_id: PLAYER, resolution: null,
  }), CONV).run();
}

/** Trenér pošle SMS skutečnou routou; vrátí zadání, podle kterého model píše odpověď. */
async function replyPrompt(text: string): Promise<string> {
  const ctx = { waitUntil: (p: Promise<unknown>) => { background.push(p); }, passThroughOnException: () => undefined, props: {} };
  const res = await app.request(`/api/teams/${TEAM}/conversations/${CONV}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ body: text }),
  }, env, ctx as unknown as ExecutionContext);
  expect(res.status).toBe(200);
  await Promise.allSettled(background);
  const prompt = vi.mocked(generateText).mock.calls.map((c) => String(c[1])).find((p) => p.includes("Jsi Milan Lukáč") && p.includes(text));
  expect(prompt).toBeDefined();
  return prompt!;
}

describe.each([
  ["rozhovor začal hráč", openPlayerThread],
  ["první napsal trenér", async () => undefined],
])("historie vlákna v zadání odpovědi: %s", (_label, openThread) => {
  beforeEach(openThread);

  it("Lukáč ví, co mu trenér odpoledne vytkl, i když mezitím padlo pár zpráv", async () => {
    await seed([
      ["user", 250, `Ahoj Milane, ${REASON}. Seberu ti kapitánskou pásku.`],
      ["player", 249, "To snáď nemyslíš vážne, tréner?!"],
      ["user", 248, "Dobře, hledej si jiný klub"],
      ["player", 247, "Fajn, tréner, ako myslíš."],
      ["user", 240, "Přijď dneska na trénink, zkusíme si to vyříkat"],
      ["player", 239, "Dojdem, tréner."],
      ["system", 239, "📝 Milan slíbil, že přijde na trénink v úterý 5. 1."],
      ["player", 2, "Čo presne chceš riešiť? Povedz mi to do očí."],
    ]);
    const prompt = await replyPrompt("Však jsem ti psal!!!");
    expect(prompt).toContain(REASON);
    expect(prompt).not.toContain("Milan slíbil, že přijde");
    expect(prompt.indexOf(REASON)).toBeLessThan(prompt.indexOf("Přijď dneska na trénink"));
  }, 60_000);

  it("na zprávu, na kterou se trenér odvolá, hráč nesmí říct, že ji nedostal", async () => {
    await seed([["user", 250, `Ahoj Milane, ${REASON}.`], ["player", 249, "To snáď nemyslíš vážne, tréner?!"]]);
    expect(await replyPrompt("Však jsem ti psal!!!")).toContain("NETVRĎ, že ti to nenapsal");
  }, 60_000);

  it("systémové poznámky neuberou místo zprávám trenéra a hráče", async () => {
    await seed([
      ["user", 60, "Ty dresy vyper do pátku."],
      ...Array.from({ length: 12 }, (_, i): [Sender, number, string] => ["system", 50 - i, `📝 Poznámka ${i}`]),
    ]);
    expect(await replyPrompt("Tak co?")).toContain("Ty dresy vyper do pátku.");
  }, 60_000);

  it("dlouhé vlákno se pořád zkrátí: v zadání je posledních 12 zpráv, starší ne", async () => {
    await seed(Array.from({ length: 20 }, (_, i): [Sender, number, string] => [i % 2 ? "player" : "user", 100 - i, `Zpráva číslo ${i}.`]));
    const prompt = await replyPrompt("Tak co?");
    // Dvanáctá je ta, na kterou hráč odpovídá.
    const history = prompt.slice(0, prompt.lastIndexOf("Tak co?"));
    const seen = new Set([...history.matchAll(/Zpráva číslo (\d+)\./g)].map((m) => Number(m[1])));
    expect([...seen].filter((n) => n % 2 === 0).sort((a, b) => a - b)).toEqual([10, 12, 14, 16, 18]);
  }, 60_000);
});
