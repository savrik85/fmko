/**
 * „Píše…“ znamená, že odpověď přijde. Skutečná routa zprávy trenéra a odpověď hráče na D1
 * (Miniflare, všechny migrace), model podvržený.
 *
 * Prod 19. 11. až 3. 12.: hráč „psal“ a nic nepřišlo. Hotová odpověď se na konci rozhovoru zahodila
 * (Adam Turek, „Taky věřím, že jim zavaříme“) a „píše…“ svítilo i hráči, který si zprávu jen četl (Dominik Hruška, 14 s).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";

const control = vi.hoisted(() => ({ chance: (_closing: boolean): number => 0, readMs: 0 }));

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
  leftOnReadChance: (i: { closing: boolean }) => control.chance(i.closing),
  readDelayMs: () => control.readMs,
}));

import { Hono } from "hono";
import { generateText } from "../lib/ai-provider";
import { messagingRouter } from "../routes/messaging";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";

const TEAM = "eb9538ef-63ae-43b6-acfb-2b3a69159e1f";
const KOVALCUK = "p-kovalcuk";
const ZIKA = "p-zika";
const CONV_K = "conv-kovalcuk";
const CONV_Z = "conv-zika";
const GAME_DATE = "2026-11-29";
const REPLY = "Nu, trenér, djakuju, vydržet dlouho 😊";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", messagingRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let token: string;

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
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('user-rohlik', 'rohlik@example.test', 'x')"),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, game_date) VALUES (?, 'user-rohlik', 'p06', 'FK Rohlík Vršovice', 50000, ?)").bind(TEAM, GAME_DATE),
    // Vztahy z kopie produ 22. 11.: Kovalčuk 50, Zíka 30.
    ...[[KOVALCUK, "Ivan", "Kovalčuk", 50, CONV_K], [ZIKA, "Jakub", "Zíka", 30, CONV_Z]].flatMap(([id, first, last, rel, conv]) => [
      db.prepare(
        `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar, status, coach_relationship)
         VALUES (?, ?, ?, ?, 27, 'MID', 40, '{}', '{}', '{}', '{}', '{}', 'active', ?)`,
      ).bind(id, TEAM, first, last, rel),
      db.prepare("INSERT INTO conversations (id, team_id, type, title, participant_id) VALUES (?, ?, 'player', ?, ?)").bind(conv, TEAM, `${first} ${last}`, id),
    ]),
  ]);
  token = await createSession(env.SESSION_KV, "user-rohlik", "rohlik@example.test", null);
}, 120_000);

afterAll(async () => { await mf.dispose(); });

/** Vlákno o nových kopačkách z E2E (r9, Kovalčuk): fotka, trenér, odpověď. Další odpověď je poslední. */
async function bootsThread(): Promise<void> {
  const started = new Date(Date.now() - 20 * 60_000).toISOString();
  await db.prepare("DELETE FROM messages WHERE conversation_id = ?").bind(CONV_K).run();
  await db.prepare("UPDATE conversations SET ai_thread_active = 1, ai_thread_state = ? WHERE id = ?").bind(JSON.stringify({
    trigger: "casual", scenario_id: "casual_new_boots", max_replies: 2, current_replies: 1, awaiting: "coach",
    initiated_at: started, player_id: KOVALCUK, resolution: null,
  }), CONV_K).run();
  const at = (min: number) => new Date(Date.parse(started) + min * 60_000).toISOString();
  await db.batch([
    db.prepare("INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at, read) VALUES ('k1', ?, 'player', ?, 'Ivan Kovalčuk', ?, ?, 1)")
      .bind(CONV_K, KOVALCUK, "Nu, trenér, podívej se, co jsem si koupil! Nové kopačky na umělku 😊", at(0)),
    db.prepare("INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, sent_at, read) VALUES ('k2', ?, 'user', 'Trenér', ?, ?, 1)")
      .bind(CONV_K, "Ivane, to zní dobře, ať ti slouží.", at(2)),
    db.prepare("INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at, read) VALUES ('k3', ?, 'player', ?, 'Ivan Kovalčuk', ?, ?, 1)")
      .bind(CONV_K, KOVALCUK, "Nu, trenér, djakuju za odpověď! Už se těším, až v nich nastoupím do zápasu proti Břevnovu 😊", at(3)),
  ]);
}

const headers = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

/** Odešle zprávu trenéra a vrátí práci na pozadí, ať jde mezitím číst stav telefonu. */
async function send(text: string): Promise<{ finished: Promise<void> }> {
  const background: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { background.push(p); }, passThroughOnException: () => undefined, props: {} };
  const res = await app.request(`/api/teams/${TEAM}/conversations/${CONV_K}`, {
    method: "POST", headers: headers(), body: JSON.stringify({ body: text }),
  }, env, ctx as unknown as ExecutionContext);
  expect(res.status).toBe(200);
  const finished = (async () => {
    for (let done = 0; done < background.length;) {
      const batch = background.slice(done);
      done = background.length;
      await Promise.allSettled(batch);
    }
  })();
  return { finished };
}

/** Co ukazuje telefon: stav vlákna z detailu konverzace. */
async function phoneState(): Promise<string | undefined> {
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} };
  const res = await app.request(`/api/teams/${TEAM}/conversations/${CONV_K}`, { headers: headers() }, env, ctx as unknown as ExecutionContext);
  const body = await res.json() as { aiThreadActive: boolean; aiThreadState: { awaiting?: string } | null };
  return body.aiThreadActive ? body.aiThreadState?.awaiting : "closed";
}

/** Všechny stavy, které telefon ukázal, než práce na pozadí doběhla. */
async function statesUntil(finished: Promise<void>): Promise<Set<string | undefined>> {
  const seen = new Set<string | undefined>();
  let running = true;
  void finished.then(() => { running = false; });
  while (running) {
    seen.add(await phoneState());
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return seen;
}

const lastPlayerLine = async () => (await db.prepare(
  "SELECT body FROM messages WHERE conversation_id = ? AND sender_type = 'player' ORDER BY sent_at DESC LIMIT 1",
).bind(CONV_K).first<{ body: string }>())?.body;

const setReplies = (current: number) => db.prepare(
  "UPDATE conversations SET ai_thread_state = json_set(ai_thread_state, '$.current_replies', ?) WHERE id = ?",
).bind(current, CONV_K).run();

beforeEach(async () => {
  control.chance = () => 0;
  control.readMs = 0;
  vi.mocked(generateText).mockReset();
  vi.mocked(generateText).mockImplementation(async (_ctx, prompt) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (String(prompt).includes("KONKRÉTNÍ slib")) return JSON.stringify({ kind: "none", quote: "" });
    return JSON.stringify({ body: REPLY, conversation_complete: true });
  });
  await db.prepare("UPDATE teams SET phone_credit = 36, phone_credit_date = ? WHERE id = ?").bind(GAME_DATE, TEAM).run();
  await bootsThread();
});

describe("„píše…“ znamená, že odpověď přijde", () => {
  it("napsaná odpověď odejde, i když jí rozhovor končí (Turek, 2. 12.)", async () => {
    await setReplies(0);
    control.chance = (closing) => (closing ? 1 : 0);
    const { finished } = await send("Tak ať ti dlouho vydrží.");
    const seen = await statesUntil(finished);
    expect(seen).toContain("player");
    expect(await lastPlayerLine()).toBe(REPLY);
  }, 60_000);

  it("kdo si zprávu jen přečte, nikdy „nepíše“ (Hruška, 3. 12.)", async () => {
    control.chance = () => 1;
    control.readMs = 400;
    const { finished } = await send("Tak ať ti dlouho vydrží.");
    const seen = await statesUntil(finished);
    expect(seen).toContain("reading");
    expect(seen).not.toContain("player");
    expect(await lastPlayerLine()).not.toBe(REPLY);
    expect(await phoneState()).toBe("closed");
    const read = await db.prepare("SELECT json_extract(metadata, '$.readAt') AS at FROM messages WHERE conversation_id = ? AND body LIKE 'Tak ať%'")
      .bind(CONV_K).first<{ at: string | null }>();
    expect(read?.at).toBeTruthy();
  }, 60_000);

  it("když trenér během čtení napíše další zprávu, hráč odpoví", async () => {
    // Druhá zpráva musí dorazit, až když hráč čte. S pevnou prodlevou přišla na pomalém serveru v CI
    // dřív, hráč ji přečetl zároveň s první a nechal na přečteno obě.
    let startReading = () => {};
    const reading = new Promise<void>((resolve) => { startReading = resolve; });
    control.chance = () => { startReading(); return 1; };
    control.readMs = 4000;
    const first = await send("Tak ať ti dlouho vydrží.");
    await reading;
    const second = await send("A v neděli hraješ.");
    await Promise.all([first.finished, second.finished]);
    expect(await lastPlayerLine()).toBe(REPLY);
    const replies = await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND body = ?").bind(CONV_K, REPLY).first<{ n: number }>();
    expect(replies?.n).toBe(1);
  }, 60_000);
});
