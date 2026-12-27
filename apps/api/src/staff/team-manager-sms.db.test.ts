/**
 * SMS s vedoucím mužstva (staff/team-manager-sms.ts): odpovídá podle skutečných dat, i když model nejede,
 * text modelu s cizím jménem nebo částkou se nepoužije a propuštěnému psát nejde.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { answerTopic, loadManagerFacts, managerReplyProblem, topicOf } from "./team-manager-sms";
import { greetAsTeamManager, loadTeamManager, type TeamManager } from "./team-manager";

// Prodleva „píše…“ je v testu zbytečná, stav vlákna zůstává skutečný.
vi.mock("../sponsors/owner-typing", async (original) => {
  const actual = await original<typeof import("../sponsors/owner-typing")>();
  return {
    ...actual,
    replyAfterTyping: (...[database, convId, text, reply]: Parameters<typeof actual.replyAfterTyping>) =>
      actual.replyAfterTyping(database, convId, text, (active, _pace, release) => reply(active, async () => undefined, release)),
  };
});

let testDb: DistrictTestDb;
let db: D1Database;
let manager: TeamManager;
let send: (convId: string, body: unknown) => Promise<{ status: number; body: any }>;
let open: (convId: string) => Promise<any>;
const waits: Promise<unknown>[] = [];
const kvStore = new Map<string, string>([["ai_provider", "off"]]);
const model = vi.fn(async () => ({ response: JSON.stringify({ text: "O tom nic nevím, trenére." }) }));

const convOf = async () => (await db.prepare("SELECT id FROM conversations WHERE participant_id = 'st-mgr'").first<{ id: string }>())!.id;
const answers = async () => (await db.prepare(
  "SELECT body FROM messages WHERE sender_type = 'system' AND json_extract(metadata, '$.type') = 'manager_reply' ORDER BY rowid",
).all<{ body: string }>()).results.map((r) => r.body);

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home", gameDate: "2027-01-15T04:00:00.000Z" });
  await seedClub(db, { id: "away", userId: "ai" });
  await db.batch([
    db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('cal', 'l-Prachatice', 91, 5, 'saturday', '2027-01-16T17:00:00.000Z', 'scheduled')"),
    db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES ('m1', 'l-Prachatice', 'cal', 5, 'home', 'away', 'scheduled')"),
    db.prepare("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i1', 'home-p3', 'home', 'koleno', 'Koleno', 'stredni', 9, 12), ('i2', 'home-p4', 'home', 'sval', 'Sval', 'lehke', 1, 5)"),
    db.prepare("UPDATE players SET suspended_matches = 2 WHERE id = 'home-p5'"),
    db.prepare("INSERT INTO fine_schedules (team_id, status) VALUES ('home', 'active')"),
    db.prepare("INSERT INTO fines (id, team_id, player_id, source, source_ref, value_kind, amount_czk, status, game_date) VALUES ('f1', 'home', 'home-p6', 'auto', 'a', 'czk', 150, 'refused', '2027-01-10'), ('f2', 'home', 'home-p6', 'auto', 'b', 'czk', 50, 'refused', '2027-01-12'), ('f3', 'home', 'home-p7', 'auto', 'c', 'czk', 80, 'paid', '2027-01-12')"),
    db.prepare("UPDATE teams SET fine_fund_balance = 1200, training_attendance = ?, last_training_result = ? WHERE id = 'home'").bind(
      JSON.stringify({ "home-p8": { attended: 6, total: 20 }, "home-p9": { attended: 19, total: 20 }, "home-p10": { attended: 0, total: 2 }, "gone-player": { attended: 0, total: 30 } }),
      JSON.stringify({ attendance: [{ playerId: "home-p8", playerName: "Jan Hráčhome8", attended: false, reason: "Auto nejelo" }, { playerId: "home-p9", playerName: "Jan Hráčhome9", attended: true }] })),
    db.prepare("INSERT INTO conversations (id, team_id, type, title) VALUES ('cabin', 'home', 'squad_group', '⚽ vs Klub away')"),
    db.prepare(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at) VALUES
      ('x1', 'cabin', 'player', 'home-p1', 'Jan', 'Musím do práce', '{"type":"attendance","response":"no","timing":"day_before","calendarId":"cal"}', datetime('now')),
      ('x2', 'cabin', 'player', 'home-p2', 'Jan', 'Nemůžu', '{"type":"attendance","response":"no","timing":"day_before","calendarId":"cal"}', datetime('now')),
      ('x3', 'cabin', 'player', 'home-p2', 'Jan', 'Tak přijdu', '{"type":"attendance","response":"yes","timing":"manager_call","byManager":1,"calendarId":"cal"}', datetime('now', '+20 seconds'))`),
  ]);

  const { messagingRouter } = await import("../routes/messaging");
  const { createSession } = await import("../auth/session");
  const kv = {
    get: async (key: string, type?: unknown) => { const v = kvStore.get(key) ?? null; return v && type ? JSON.parse(v) : v; },
    put: async (key: string, value: string) => { kvStore.set(key, value); }, delete: async (key: string) => { kvStore.delete(key); },
  } as unknown as KVNamespace;
  const env = { DB: db, SESSION_KV: kv, CACHE_KV: kv, AI: { run: model } } as unknown as Bindings;
  const token = await createSession(kv, "u-home", "home@example.test", "home");
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const app = new Hono<{ Bindings: Bindings }>();
  app.route("/api", messagingRouter);
  const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); }, passThroughOnException: () => undefined } as unknown as ExecutionContext;
  send = async (convId, body) => {
    const res = await app.request(`/api/teams/home/conversations/${convId}`, { method: "POST", headers, body: JSON.stringify(body) }, env, ctx);
    await Promise.all(waits.splice(0));
    return { status: res.status, body: await res.json() };
  };
  open = async (convId) => (await app.request(`/api/teams/home/conversations/${convId}`, { headers }, env, ctx)).json();
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => {
  await db.prepare("DELETE FROM messages WHERE conversation_id != 'cabin'").run();
  await db.prepare("DELETE FROM conversations WHERE type = 'system'").run();
  await db.prepare("DELETE FROM staff_members").run();
  await db.prepare(
    `INSERT INTO staff_members (id, district, team_id, extra_role, profession, first_name, last_name, gender, age, communication, work_rate, weekly_wage, signing_fee, avatar)
     VALUES ('mgr', 'Prachatice', 'home', 'team_manager', 'sef_fanklubu', 'Václav', 'Rod', 'm', 50, 13, 9, 230, 900, '{}')`,
  ).run();
  manager = (await loadTeamManager(db, "home"))!;
});

describe("co vedoucí ví", () => {
  it("kdo nepřijde na zápas a proč, koho přemluvil", async () => {
    const text = answerTopic(await loadManagerFacts(db, "home"), "match", manager);
    // Druh omluvenky už z losu nejde dohledat (kádr se od včerejška změnil): platí, co hráč napsal do kabiny.
    expect(text).toContain("Jan Hráčhome1 („Musím do práce“)");
    expect(text).toContain("Jan Hráčhome3 (zraněný, ještě asi 9 dní)");
    expect(text).toContain("Jan Hráčhome5 (stopka)");
    expect(text).toMatch(/přemluvil.*Jan Hráčhome2/);
    // Zítra už bude zdravý, neomluvil se.
    expect(text).not.toContain("Hráčhome4");
    expect(text).not.toMatch(/[{}–—]|undefined|null/);
  });

  it("kdo dluží na pokutách a co je v kase", async () => {
    const text = answerTopic(await loadManagerFacts(db, "home"), "fines", manager);
    expect(text).toContain("Jan Hráčhome6 200 Kč");
    expect(text).toContain("1 200 Kč");
    expect(text).not.toContain("Hráčhome7");
  });

  it("kdo vynechává tréninky; bývalí hráči a dva tréninky se nepočítají", async () => {
    const text = answerTopic(await loadManagerFacts(db, "home"), "training", manager);
    expect(text).toContain("Jan Hráčhome8 (6 z 20)");
    expect(text).toContain("auto nejelo");
    expect(text).not.toMatch(/Hráčhome9|Hráčhome10/);
  });

  it("neznámý dotaz: řekne, co ví, a nic si nevymyslí", async () => {
    const text = answerTopic(await loadManagerFacts(db, "home"), null, manager);
    expect(text).toMatch(/nevím/i);
    expect(text).toMatch(/pokut/);
  });

  it("téma pozná z běžné věty", () => {
    expect(topicOf("Čau, kdo zítra nepřijde?")).toBe("match");
    expect(topicOf("kolik je v kase a kdo dluží")).toBe("fines");
    expect(topicOf("Kdo se fláká na trénincích?")).toBe("training");
    expect(topicOf("kdo chybí na tréninku")).toBe("training");
    expect(topicOf("Jak se má manželka?")).toBeNull();
  });
});

describe("kontrola textu modelu", () => {
  it("cizí jméno, vymyšlená částka a slib neprojdou", async () => {
    const facts = await loadManagerFacts(db, "home");
    const check = (body: string) => managerReplyProblem(body, facts);
    expect(check("Trenére, chybí Hráčhome1 a Hráčhome3.")).toBeNull();
    expect(check("Trenére, chybí i Hráčhome9.")).toContain("Hráčhome9");
    expect(check("Hráčhome6 dluží 200 Kč.")).toBeNull();
    expect(check("Hráčhome6 dluží 900 Kč.")).toContain("900");
    expect(check("")).toBeTruthy();
  });

  it("zopakovaná minulá odpověď neprojde", async () => {
    const facts = await loadManagerFacts(db, "home");
    const debt = "Hráčhome6 dluží 200 Kč.";
    expect(managerReplyProblem(debt, facts, "hráčhome6 dluží 200 Kč")).toContain("opakuje");
    expect(managerReplyProblem(debt, facts, "Zítra hrajeme doma.")).toBeNull();
  });
});

describe("vlákno v telefonu", () => {
  it("nabízí hotové otázky a odpoví i bez modelu", async () => {
    await greetAsTeamManager(db, "home");
    const convId = await convOf();
    const detail = await open(convId);
    expect(detail).toMatchObject({ canReply: true, channel: "sms" });
    expect(detail.quickQuestions.map((q: { id: string }) => q.id)).toEqual(["match", "fines", "training"]);
    const res = await send(convId, { body: detail.quickQuestions[1].text, optionId: "fines" });
    expect(res.status).toBeLessThan(300);
    expect((await answers())[0]).toContain("Jan Hráčhome6 200 Kč");
    await send(convId, { body: "A kdo mi zítra nepřijde?" });
    expect((await answers())[1]).toContain("Jan Hráčhome1");
    expect((await open(convId)).aiThreadActive).toBe(false);
  }, 60_000);

  it("na zápas, pokuty, tréninky a hráče odpoví data bez modelu a zdarma, model stojí kredit jen na ostatní", async () => {
    kvStore.set("ai_provider", "workers-ai");
    try {
      await greetAsTeamManager(db, "home");
      const convId = await convOf();
      const free = await send(convId, { body: "Přijde zítra Hráčhome1 a kolik nás chybí?" });
      expect(free.status).toBeLessThan(300);
      expect((await answers())[0]).toContain("Musím do práce");
      await db.prepare("UPDATE players SET last_name = 'Kolafa' WHERE id = 'home-p8'").run();
      const aboutPlayer = await send(convId, { body: "Postavil bys Kolafu?" });
      expect((await answers())[1]).toContain("Jan Kolafa: na zápas přijde, na tréninku byl 6krát z 20.");
      expect(aboutPlayer.body.credit?.zbyva ?? aboutPlayer.body.credit).toEqual(free.body.credit?.zbyva ?? free.body.credit);
      expect(model).not.toHaveBeenCalled();
      const paid = await send(convId, { body: "Jak se má manželka?" });
      expect(model).toHaveBeenCalled();
      expect((await answers())[2]).toBe("O tom nic nevím, trenére.");
      expect(paid.body.credit.zbyva).toBe(paid.body.credit.denni - paid.body.credit.cenaSms);
    } finally {
      kvStore.set("ai_provider", "off");
    }
  }, 60_000);

  it("propuštěnému psát nejde a kredit zůstane", async () => {
    await greetAsTeamManager(db, "home");
    const convId = await convOf();
    await db.prepare("UPDATE staff_members SET team_id = NULL, extra_role = NULL WHERE id = 'mgr'").run();
    const detail = await open(convId);
    expect(detail).toMatchObject({ canReply: false, readOnly: true });
    expect(detail.quickQuestions).toBeUndefined();
    const res = await send(convId, { body: "Haló?" });
    expect(res.status).toBe(409);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND sender_type = 'user'").bind(convId).first()).toEqual({ n: 0 });
  });
});
