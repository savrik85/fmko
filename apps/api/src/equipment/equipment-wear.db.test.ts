/**
 * Denní opotřebení vybavení na skutečné D1: bod za den, prádelna ho zpomalí, a to i rezervě klubu.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { WEARING_CATEGORIES, wearEquipment } from "./equipment-wear";

let ctx: DistrictTestDb;
let db: D1Database;

const WASHED = ["w1", "w2", "w3"];
const columns = WEARING_CATEGORIES.map((c) => `${c}, ${c}_condition`).join(", ");
/** Všechno vybavení úrovně 1 ve stejném stavu. */
const own = (teamId: string, condition: number) => db.prepare(
  `INSERT INTO equipment (id, team_id, ${columns}, team_van, team_van_condition) VALUES (?, ?, ${WEARING_CATEGORIES.map(() => `1, ${condition}`).join(", ")}, 1, ${condition})`,
).bind(`e-${teamId}`, teamId).run();
/** Součet ztracených bodů týmu a dodávka zvlášť. */
async function lost(teamId: string, from: number): Promise<{ worn: number; van: number }> {
  const row = await db.prepare("SELECT * FROM equipment WHERE team_id = ?").bind(teamId).first<Record<string, number>>();
  if (!row) throw new Error(`tým ${teamId} nemá vybavení`);
  return { worn: WEARING_CATEGORIES.filter((c) => c !== "laundry").reduce((sum, c) => sum + from - row[`${c}_condition`], 0), van: from - row.team_van_condition };
}
const ITEMS = WEARING_CATEGORIES.length - 1;

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  for (const id of ["plain", ...WASHED]) {
    await seedClub(db, { id, players: 0 });
    await seedU21Team(db, id);
  }
}, 120_000);
afterAll(async () => { await ctx.dispose(); });
beforeEach(async () => { await db.prepare("DELETE FROM equipment").run(); });

describe("denní opotřebení", () => {
  it("každá věc ztratí bod, dodávka ne a co klub nemá, to se neopotřebuje", async () => {
    await own("plain", 60);
    await own("plain-u21", 60);
    await db.prepare("UPDATE equipment SET laundry = 0, jerseys = 0 WHERE team_id = 'plain'").run();
    await wearEquipment(db);
    expect(await lost("plain", 60)).toEqual({ worn: ITEMS - 1, van: 0 });
    // Vlastní pračku U21 nemá, i kdyby ji řádek vybavení měl: pere se u klubu.
    expect(await lost("plain-u21", 60)).toEqual({ worn: ITEMS, van: 0 });
  });

  it("pod pět procent stav neklesne", async () => {
    await own("plain", 5);
    await wearEquipment(db);
    expect((await lost("plain", 5)).worn).toBe(0);
  });

  it("prádelna klubu zpomalí i vybavení U21", async () => {
    for (const id of WASHED) {
      await own(id, 60);
      await own(`${id}-u21`, 60);
      await db.prepare("UPDATE equipment SET laundry = CASE team_id WHEN ? THEN 3 ELSE 0 END, laundry_condition = 100 WHERE team_id IN (?, ?)").bind(id, id, `${id}-u21`).run();
    }
    await wearEquipment(db);
    // Prádelna 3 ve stavu 100 % ušetří 45 % bodů: ze 69 věcí tří klubů v průměru 31, nikdy nula.
    for (const suffix of ["", "-u21"]) {
      const worn = (await Promise.all(WASHED.map((id) => lost(`${id}${suffix}`, 60)))).reduce((sum, l) => sum + l.worn, 0);
      expect(worn).toBeGreaterThan(ITEMS * WASHED.length * 0.25);
      expect(worn).toBeLessThan(ITEMS * WASHED.length * 0.85);
    }
  });
});
