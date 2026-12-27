/**
 * Masér vybírá sám (staff/match-squad.ts): bere nejunavenější z těch, kdo mají nastoupit, a když jsou
 * všichni odpočatí, vrátí peníze a neodpočívá. Opakovaný ranní běh nic nezdvojí.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { createStaffTask, loadStaffTaskViews, runStaffTasks } from "./staff-tasks";

let testDb: DistrictTestDb;
let db: D1Database;
const EVE = "2027-01-15T16:00:00.000Z";
const MATCH_DAY = "2027-01-16T16:00:00.000Z";
const p = (n: number) => `home-p${n}`;

const setCondition = (values: Record<number, number>) => db.batch(Object.entries(values).map(([n, value]) =>
  db.prepare("UPDATE players SET life_context = json_set(life_context, '$.condition', ?) WHERE id = ?").bind(value, p(Number(n)))));
const conditionOf = async () => new Map((await db.prepare("SELECT id, json_extract(life_context, '$.condition') AS c FROM players WHERE team_id = 'home'")
  .all<{ id: string; c: number }>()).results.map((r) => [r.id, r.c]));
/** Základ 1–11, lavička 12–14, hráči 15 a 16 mimo sestavu. */
const saveLineup = () => db.prepare(
  "INSERT INTO lineups (id, team_id, calendar_id, formation, tactic, players_data, bench_data, is_auto) VALUES ('lu', 'home', 'cal', '4-4-2', 'balanced', ?, ?, 0)",
).bind(JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ playerId: p(i + 1), matchPosition: "MID" }))), JSON.stringify([p(12), p(13), p(14)])).run();
const assign = (over: Partial<Parameters<typeof createStaffTask>[1]> = {}) =>
  createStaffTask(db, { teamId: "home", staffId: "mas", taskType: "massage_prep", autoPick: true, gameDate: EVE, ...over });
const budget = async () => (await db.prepare("SELECT budget FROM teams WHERE id = 'home'").first<{ budget: number }>())!.budget;
const task = () => db.prepare("SELECT status, end_reason, last_work_game_date AS worked, params FROM staff_tasks ORDER BY rowid DESC LIMIT 1")
  .first<{ status: string; end_reason: string | null; worked: string | null; params: string }>();
const sms = async () => (await db.prepare(
  "SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.participant_id = 'st-mas' ORDER BY m.rowid",
).all<{ body: string }>()).results.map((r) => r.body);
const cooldown = async () => (await db.prepare("SELECT task_cooldown_until AS c FROM staff_members WHERE id = 'mas'").first<{ c: string | null }>())!.c;

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home", players: 16, gameDate: EVE });
  await seedClub(db, { id: "away", userId: "ai" });
  await db.batch([
    db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('cal', 'l-Prachatice', 91, 5, 'saturday', '2027-01-16T17:00:00.000Z', 'scheduled')"),
    db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES ('m1', 'l-Prachatice', 'cal', 5, 'home', 'away', 'scheduled')"),
    db.prepare("INSERT INTO conversations (id, team_id, type, title) VALUES ('cabin', 'home', 'squad_group', '⚽ vs Klub away')"),
  ]);
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => {
  for (const t of ["messages", "staff_tasks", "staff_members", "lineups", "injuries", "transactions", "condition_log"]) await db.prepare(`DELETE FROM ${t}`).run();
  await db.batch([
    db.prepare("DELETE FROM conversations WHERE type = 'system'"),
    db.prepare("UPDATE teams SET budget = 40000 WHERE id = 'home'"),
    db.prepare("UPDATE players SET suspended_matches = 0, life_context = json_set(life_context, '$.condition', 100)"),
    db.prepare("UPDATE players SET position = 'GK' WHERE id = 'home-p1'"),
    // Kabina už psala: omluvený je jen hráč 3.
    db.prepare(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at) VALUES
      ('x3', 'cabin', 'player', 'home-p3', 'Jan', 'Nemůžu', '{"type":"attendance","response":"no","timing":"day_before","calendarId":"cal"}', datetime('now')),
      ('x4', 'cabin', 'player', 'home-p4', 'Jan', 'Jsem tam', '{"type":"attendance","response":"yes","timing":"day_before","calendarId":"cal"}', datetime('now'))`),
    // Síla 8 + round(8 × 0,65) = plus 9.
    db.prepare(`INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, medicine, work_rate, weekly_wage, signing_fee, avatar)
      VALUES ('mas', 'Prachatice', 'home', 'maser', 'maser', 'Hana', 'Tichá', 'f', 45, 13, 13, 230, 900, '{}')`),
  ]);
});

describe("masér vybírá sám", () => {
  it("vezme nejunavenější ze základu, pak lavičku; omluvené, zraněné, stopky a hráče mimo sestavu vynechá", async () => {
    await saveLineup();
    await setCondition({ 2: 90, 3: 40, 4: 85, 5: 30, 6: 35, 7: 95, 12: 70, 13: 60, 15: 20 });
    await db.batch([
      db.prepare("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i5', 'home-p5', 'home', 'koleno', 'Koleno', 'stredni', 9, 12)"),
      db.prepare("UPDATE players SET suspended_matches = 1 WHERE id = 'home-p6'"),
    ]);
    expect(await assign()).toMatchObject({ ok: true });
    expect(await budget()).toBe(39700);
    expect((await loadStaffTaskViews(db, "home"))[0]).toMatchObject({ autoPick: true, playerNames: [] });

    await runStaffTasks(db, MATCH_DAY);
    const after = await conditionOf();
    expect([2, 4, 7, 12, 13].map((n) => after.get(p(n)))).toEqual([99, 94, 100, 79, 69]);
    expect([3, 5, 6, 15].map((n) => after.get(p(n)))).toEqual([40, 30, 35, 20]);
    expect((await loadStaffTaskViews(db, "home"))[0].playerNames).toHaveLength(5);

    await runStaffTasks(db, MATCH_DAY);
    expect((await conditionOf()).get(p(2))).toBe(99);
    expect(await budget()).toBe(39700);
  });

  it("bez uložené sestavy počítá s nejlepšími dostupnými", async () => {
    await db.prepare("UPDATE players SET overall_rating = 80 WHERE id IN ('home-p1','home-p2','home-p4','home-p5','home-p6','home-p7','home-p8','home-p9','home-p10','home-p11','home-p12')").run();
    await setCondition({ 2: 80, 16: 50 });
    await assign();
    await runStaffTasks(db, MATCH_DAY);
    const after = await conditionOf();
    expect(after.get(p(2))).toBe(89);
    // Šestnáctka je nejslabší, ale na lavičku se vejde, takže na ni dojde až po základu.
    const names = (await loadStaffTaskViews(db, "home"))[0].playerNames;
    expect(names).toEqual(["Jan Hráčhome2", "Jan Hráčhome16"]);
  });

  it("vybrat ručně jde dál", async () => {
    await setCondition({ 2: 80, 4: 50 });
    expect(await assign({ autoPick: false, playerIds: [p(2)] })).toMatchObject({ ok: true });
    await runStaffTasks(db, MATCH_DAY);
    const after = await conditionOf();
    expect([after.get(p(2)), after.get(p(4))]).toEqual([89, 50]);
  });
});

describe("všichni jsou odpočatí", () => {
  for (const [name, over] of [["vlastní výběr maséra", {}], ["ruční výběr", { autoPick: false, playerIds: [p(2), p(4)] }]] as const) {
    it(`${name}: napíše to, vrátí peníze jednou a neodpočívá`, async () => {
      await saveLineup();
      await assign(over as Partial<Parameters<typeof createStaffTask>[1]>);
      await runStaffTasks(db, MATCH_DAY);
      await runStaffTasks(db, MATCH_DAY);
      expect(await budget()).toBe(40000);
      expect(await task()).toMatchObject({ status: "cancelled", end_reason: "all_fresh", worked: null });
      expect(await cooldown()).toBeNull();
      const texts = await sms();
      expect(texts).toHaveLength(1);
      expect(texts[0]).toMatch(/odpočat/);
      expect(texts[0]).toContain("300 Kč");
      expect(texts[0]).not.toMatch(/[{}–—]/);
    });
  }

  it("dva souběžné ranní běhy vrátí peníze jednou", async () => {
    await saveLineup();
    await assign();
    await Promise.all([runStaffTasks(db, MATCH_DAY), runStaffTasks(db, MATCH_DAY)]);
    expect(await budget()).toBe(40000);
    expect(await sms()).toHaveLength(1);
  });

  it("v den zápasu se úkol ani nezadá a nic se nestrhne", async () => {
    await saveLineup();
    for (const over of [{}, { autoPick: false, playerIds: [p(2)] }]) {
      const res = await assign({ gameDate: MATCH_DAY, ...over });
      expect(res).toMatchObject({ ok: false, status: 409, reason: "all_fresh" });
      expect((res as { error: string }).error).toMatch(/odpočat/);
    }
    expect(await budget()).toBe(40000);
    expect(await task()).toBeNull();
  });
});

it("zadáno v den zápasu: unavené promasíruje hned", async () => {
  await saveLineup();
  await setCondition({ 2: 70 });
  expect(await assign({ gameDate: MATCH_DAY })).toMatchObject({ ok: true });
  expect((await conditionOf()).get(p(2))).toBe(79);
  expect(await budget()).toBe(39700);
});
