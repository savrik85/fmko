/**
 * Docházka z nočního tréninku v kontextu hráče nad skutečnou D1: co denní tick zapíše, to hráč
 * v SMS ví. Kozák (produkce 30. 12.) na tréninku chyběl a trenérovi tvrdil opak.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../lib/ai-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ai-provider")>()),
  isAiEnabled: vi.fn(async () => false),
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
import type { Bindings } from "../index";
import { generateText, isAiEnabled } from "../lib/ai-provider";
import { messagingRouter } from "../routes/messaging";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { executeDailyTick } from "../season/daily-tick";
import { loadTeamContext } from "./ai-player-spawn";
import { trainingFactLines } from "./training-facts";

const [MON, WED] = ["2027-01-11", "2027-01-13"];
let ctx: DistrictTestDb;
let db: D1Database;
const marks = new Map<string, string>();
const env = () => ({ DB: db, CACHE_KV: {
  get: async (key: string) => marks.get(key) ?? null, put: async (key: string, value: string) => { marks.set(key, value); },
  delete: async (key: string) => { marks.delete(key); }, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
}, SESSION_KV: { get: async () => JSON.stringify({ userId: "u-club", teamId: "club" }) } }) as unknown as Bindings;

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  await db.prepare("INSERT OR REPLACE INTO game_clock (id, offset_days) VALUES (1, 0)").run();
  await seedClub(db, { id: "club", players: 16, gameDate: `${MON}T16:00:00.000Z` });
  await db.prepare("UPDATE teams SET training_plan = ? WHERE id = 'club'")
    .bind(JSON.stringify({ 3: { type: "technique", intensity: "normal" }, 5: { type: "tactics", intensity: "normal" } })).run();
  await executeDailyTick(env(), new Date(`${WED}T03:00:00.000Z`));
}, 180_000);
afterAll(async () => { vi.useRealTimers(); await ctx.dispose(); });

describe("trénink z denního ticku", () => {
  it("každý hráč ví, jestli na dnešním tréninku byl, a kdy je další", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${WED}T08:04:00.000Z`) });
    const stored = await db.prepare("SELECT last_training_result AS r FROM teams WHERE id = 'club'").first<{ r: string }>();
    const attendance = (JSON.parse(stored!.r) as { attendance: Array<{ playerId: string; attended: boolean; reason?: string }> }).attendance;
    expect(attendance.some((a) => a.attended)).toBe(true);
    expect(attendance.some((a) => !a.attended)).toBe(true);

    const context = await loadTeamContext(db, "club", "club");
    expect(context.trainingSchedule).toBe("ve středu a v pátek");
    for (const a of attendance) {
      const text = trainingFactLines(context.training, a.playerId, { now: new Date(), coachSees: true }).join("\n");
      expect(text).toContain("dnes, středa 13. 1.");
      expect(text).toContain("pátek 15. 1.");
      expect(text.includes("CHYBĚL")).toBe(!a.attended);
      if (!a.attended) expect(text).toContain(a.reason!);
    }
  });

  it("když mu trenér napíše, dostane model tatáž fakta do zadání odpovědi", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${WED}T08:04:00.000Z`) });
    const stored = await db.prepare("SELECT last_training_result AS r FROM teams WHERE id = 'club'").first<{ r: string }>();
    const missed = (JSON.parse(stored!.r) as { attendance: Array<{ playerId: string; attended: boolean; reason: string }> }).attendance.find((a) => !a.attended)!;
    await db.batch([
      db.prepare("INSERT INTO conversations (id, team_id, type, title, participant_id) VALUES ('conv', 'club', 'player', 'Hráč', ?)").bind(missed.playerId),
      db.prepare("UPDATE teams SET phone_credit = 36, phone_credit_date = ? WHERE id = 'club'").bind(WED),
    ]);
    vi.mocked(isAiEnabled).mockResolvedValue(true);
    vi.mocked(generateText).mockImplementation(async (_ctx, prompt) => JSON.stringify(
      String(prompt).includes("KONKRÉTNÍ slib") ? { kind: "none", quote: "" } : { body: "Sorry, trenére.", conversation_complete: false },
    ));

    const app = new Hono<{ Bindings: Bindings }>();
    app.route("/api", messagingRouter);
    const background: Promise<unknown>[] = [];
    const question = "Proč jsi nebyl na tréninku?";
    const res = await app.request("/api/teams/club/conversations/conv", {
      method: "POST", headers: { Authorization: "Bearer x", "Content-Type": "application/json" }, body: JSON.stringify({ body: question }),
    }, env(), { waitUntil: (p: Promise<unknown>) => { background.push(p); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext);
    expect(res.status).toBe(200);
    await Promise.allSettled(background);

    const prompt = vi.mocked(generateText).mock.calls.map((c) => String(c[1])).find((p) => p.includes(question) && p.includes("Tréninky týmu"));
    expect(prompt).toContain("- Poslední trénink (dnes, středa 13. 1.): CHYBĚL jsi.");
    expect(prompt).toContain(missed.reason);
    expect(prompt).toContain("Dnešní trénink už proběhl");
    expect(prompt).toContain("Další trénink: pátek 15. 1.");
  });
});
