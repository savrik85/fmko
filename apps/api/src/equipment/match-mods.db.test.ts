/**
 * Kdo a co pomáhá týmu v zápase (loadMatchMods) na skutečné D1. U21 má vlastní vybavení a k tomu
 * trenéra brankářů, kondičního trenéra a lékaře klubu, stejně jako áčko.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { loadMatchMods } from "./match-mods";

let ctx: DistrictTestDb;
let db: D1Database;

const STAFF_COLUMNS = "id, district, team_id, role, profession, first_name, last_name, age, coaching, judgement, communication, weekly_wage, signing_fee, avatar, medicine, work_rate, charm";
const hire = (clubId: string, role: string) => db.prepare(
  `INSERT INTO staff_members (${STAFF_COLUMNS}) VALUES (?, 'Prachatice', ?, ?, 'trenér', 'Jan', 'Novák', 50, 16, 16, 16, 200, 900, '{}', 16, 16, 16)`,
).bind(`${clubId}-${role}`, clubId, role).run();

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  for (const id of ["club", "bare"]) {
    await seedClub(db, { id, players: 0 });
    await seedU21Team(db, id);
  }
  for (const role of ["trener_brankaru", "kondicni_trener", "lekar", "sef_fanklubu"]) await hire("club", role);
}, 120_000);
afterAll(async () => { await ctx.dispose(); });

describe("pomoc v zápase U21", () => {
  it("trenér brankářů, kondiční trenér a lékař pomohou stejně jako áčku", async () => {
    const [senior, reserve] = await Promise.all([loadMatchMods(db, "club", false), loadMatchMods(db, "club-u21", false)]);
    expect(senior.gkBonus).toBeGreaterThan(0);
    expect(senior.conditionDrainMod).toBeGreaterThan(0);
    expect(senior.injurySeverityMod).toBeGreaterThan(0);
    expect(reserve).toMatchObject({ gkBonus: senior.gkBonus, conditionDrainMod: senior.conditionDrainMod, injurySeverityMod: senior.injurySeverityMod });
  });

  it("fanklub chodí jen na áčko", async () => {
    expect((await loadMatchMods(db, "club", true)).crowdMod).toBeGreaterThan(0);
    expect((await loadMatchMods(db, "club-u21", true)).crowdMod).toBe(0);
  });

  it("k tomu se přičte vlastní vybavení U21, ne vybavení áčka", async () => {
    await db.prepare("INSERT INTO equipment (id, team_id, jerseys, jerseys_condition, goalkeeper_gear, goalkeeper_gear_condition) VALUES ('e-1', 'club', 3, 100, 0, 50), ('e-2', 'club-u21', 1, 100, 2, 100)").run();
    const [senior, reserve] = await Promise.all([loadMatchMods(db, "club", false), loadMatchMods(db, "club-u21", false)]);
    expect(reserve.gkBonus).toBe(senior.gkBonus + 3);
    expect(senior.moraleMod).toBe(8);
    expect(reserve.moraleMod).toBe(3);
  });

  it("klub bez zaměstnanců U21 nic nepřidá", async () => {
    expect(await loadMatchMods(db, "bare-u21", true)).toMatchObject({ gkBonus: 0, conditionDrainMod: 0, injurySeverityMod: 0, crowdMod: 0 });
  });
});
