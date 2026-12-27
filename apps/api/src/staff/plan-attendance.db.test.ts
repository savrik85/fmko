/**
 * Plány, které zabírají jen na tréninku: docházka u jména ve formuláři a jedno varování po prvním týdnu
 * (staff/training-attendance.ts, staff/staff-tasks.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { skipsTraining } from "@okresni-masina/shared";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { addDays, createStaffTask, loadStaffTaskPlayers, runStaffTasks } from "./staff-tasks";
import { firstWeekWarning } from "./training-attendance";

let testDb: DistrictTestDb;
let db: D1Database;
const START = "2027-01-08";
const at = (days: number) => `${addDays(START, days)}T16:00:00.000Z`;

const setAttendance = (counts: Record<string, [number, number]>, teamId = "home") => db.prepare("UPDATE teams SET training_attendance = ? WHERE id = ?")
  .bind(JSON.stringify(Object.fromEntries(Object.entries(counts).map(([id, [attended, total]]) => [id, { attended, total }]))), teamId).run();
const assign = (over: Partial<Parameters<typeof createStaffTask>[1]> = {}) =>
  createStaffTask(db, { teamId: "home", staffId: "fit", taskType: "weight_plan", playerId: "home-p1", durationDays: 14, gameDate: at(0), ...over });
const sms = async () => (await db.prepare("SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.participant_id = 'st-fit' ORDER BY m.rowid")
  .all<{ body: string }>()).results.map((r) => r.body);
const run = async (from: number, to: number) => { for (let d = from; d <= to; d++) await runStaffTasks(db, at(d)); };

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home", gameDate: at(0) });
  await seedClub(db, { id: "young", players: 2 });
  await db.prepare("UPDATE teams SET team_type = 'u21', parent_team_id = 'home' WHERE id = 'young'").run();
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => {
  for (const t of ["messages", "conversations", "staff_tasks", "staff_members", "injuries", "transactions"]) await db.prepare(`DELETE FROM ${t}`).run();
  await db.batch([
    db.prepare("UPDATE teams SET budget = 40000, training_attendance = '{}'"),
    db.prepare(`UPDATE players SET team_id = 'home', physical = '{"height":180,"weight":105,"bodyType":"normal"}' WHERE id = 'home-p1'`),
    db.prepare(`INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, coaching, work_rate, weekly_wage, signing_fee, avatar)
      VALUES ('fit', 'Prachatice', 'home', 'kondicni_trener', 'maser', 'Petr', 'Svoboda', 'm', 45, 13, 13, 230, 900, '{}')`),
  ]);
});

describe("docházka ve výběru hráče", () => {
  it("áčko i U21 ze svého týmu, pod osm tréninků nic", async () => {
    await setAttendance({ "home-p1": [4, 10], "home-p2": [9, 10], "home-p3": [1, 7], "young-p1": [0, 30] });
    await setAttendance({ "young-p1": [6, 20] }, "young");
    const players = new Map((await loadStaffTaskPlayers(db, "home", START, null)).map((x) => [x.id, x.attendance]));
    expect(players.get("home-p1")).toEqual({ attended: 4, total: 10 });
    expect(players.get("home-p3")).toBeNull();
    expect(players.get("home-p4")).toBeNull();
    expect(players.get("young-p1")).toEqual({ attended: 6, total: 20 });
  });
  it("málo je pod 60 %", () => {
    expect(skipsTraining({ attended: 5, total: 10 })).toBe(true);
    expect(skipsTraining({ attended: 6, total: 10 })).toBe(false);
    expect(skipsTraining(null)).toBe(false);
  });
});

describe("varování po prvním týdnu", () => {
  it("kdo trénoval nejvýš jednou, o tom přijde jedna SMS", async () => {
    await setAttendance({ "home-p1": [10, 20] });
    expect(await assign()).toMatchObject({ ok: true });
    await run(1, 6);
    await setAttendance({ "home-p1": [11, 23] });
    expect(await sms()).toEqual([]);
    await run(7, 7);
    await run(7, 9);
    const texts = await sms();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Jan Hráčhome1");
    expect(texts[0]).toContain("byl za první týden plánu jen na jednom ze 3 tréninků");
    expect(texts[0]).not.toMatch(/[{}–—]|undefined|null/);
  });

  it("kdo chodí, o tom nic nepřijde", async () => {
    await setAttendance({ "home-p1": [10, 20] });
    await assign();
    await setAttendance({ "home-p1": [12, 23] });
    await run(1, 10);
    expect(await sms()).toEqual([]);
  });

  it("zraněný: řekne, že za to může zranění", async () => {
    await assign();
    await setAttendance({ "home-p1": [0, 3] });
    await db.prepare("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i1', 'home-p1', 'home', 'koleno', 'Koleno', 'stredni', 9, 12)").run();
    await run(1, 8);
    expect(await sms()).toEqual([expect.stringMatching(/zraněn/)]);
  });

  it("netrénovalo se vůbec: neukazuje na hráče", async () => {
    await setAttendance({ "home-p1": [10, 20] });
    await assign();
    await run(1, 8);
    expect(await sms()).toEqual([expect.stringMatching(/netrénovalo/)]);
  });

  it("hráč mezitím přešel mezi áčkem a U21: počty se nedají srovnat, mlčí", async () => {
    await setAttendance({ "home-p1": [10, 20] });
    await assign();
    await db.prepare("UPDATE players SET team_id = 'young' WHERE id = 'home-p1'").run();
    await run(1, 9);
    expect(await sms()).toEqual([]);
  });

  it("plány zadané před nasazením a sezení s psychologem se nehlásí", async () => {
    await assign();
    await db.prepare("UPDATE staff_tasks SET params = json_remove(params, '$.attendanceAtStart')").run();
    await run(1, 9);
    expect(await sms()).toEqual([]);
  });
});

describe("varování po prvním týdnu plánu", () => {
  const start = { attended: 10, total: 20 };
  const warn = (attended: number, total: number, injured = false) => firstWeekWarning("Jan Mikeš", start, { attended: 10 + attended, total: 20 + total }, injured);
  it("větu skládá česky podle toho, kolikrát se trénovalo a kolikrát přišel", () => {
    expect(warn(0, 1)).toContain("Jan Mikeš nebyl za první týden plánu na jediném tréninku.");
    expect(warn(0, 3)).toContain("Jan Mikeš nebyl za první týden plánu ani na jednom ze 3 tréninků.");
    expect(warn(1, 5)).toContain("Jan Mikeš byl za první týden plánu jen na jednom z 5 tréninků.");
    expect(warn(0, 3, true)).toContain("za první týden plánu netrénoval ani jednou");
    expect(warn(1, 1)).toContain("na něm byl");
    expect(warn(2, 3)).toBeNull();
  });
});

describe("konec sezení u psychologa", () => {
  it("náladu řekne slovy, ne číslem", async () => {
    await db.prepare(`INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, coaching, work_rate, weekly_wage, signing_fee, avatar)
      VALUES ('psy', 'Prachatice', 'home', 'psycholog', 'psycholog', 'Hana', 'Tichá', 'f', 45, 13, 13, 230, 900, '{}')`).run();
    await db.prepare(`UPDATE players SET life_context = '{"condition":100,"morale":25}' WHERE id = 'home-p1'`).run();
    expect(await createStaffTask(db, { teamId: "home", staffId: "psy", taskType: "psych_session", playerId: "home-p1", durationDays: 7, gameDate: at(0) })).toMatchObject({ ok: true });
    await run(1, 8);
    const [text] = (await db.prepare("SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.participant_id = 'st-psy' ORDER BY m.rowid DESC")
      .all<{ body: string }>()).results.map((r) => r.body);
    expect(text).toMatch(/je za námi\. Nálada: .*, odchod neřeší\.$/);
    expect(text.replace("Jan Hráčhome1", "")).not.toMatch(/\d/);
  });
});
