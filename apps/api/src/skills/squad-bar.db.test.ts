/** Laťky kádru áčka: průměr, nejslabší z jedenácti nejlepších a nejlepší. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { loadSquadBar } from "./squad-bar";

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  await seedClub(db, { id: "club", players: 13 });
  await seedClub(db, { id: "small", players: 3 });
  await seedClub(db, { id: "empty", players: 0 });
  await seedU21Team(db, "club", { players: 2 });
  // Hodnocení 41 až 53, šestý odešel. Dorostenci mají 90 a do laťky áčka nepatří.
  await db.prepare("UPDATE players SET overall_rating = 40 + CAST(substr(id, 7) AS INTEGER) WHERE team_id = 'club'").run();
  await db.prepare("UPDATE players SET status = 'released' WHERE id = 'club-p6'").run();
  await db.prepare("UPDATE players SET overall_rating = 90 WHERE team_id = 'club-u21'").run();
}, 180_000);
afterAll(async () => { await ctx?.dispose(); });

describe("laťky kádru", () => {
  it("do sestavy se leze přes nejslabšího z jedenácti nejlepších", async () => {
    expect(await loadSquadBar(db, "club")).toEqual({ average: 47, eleventh: 42, best: 53 });
  });

  it("s menším kádrem je laťka jeho nejslabší hráč, bez hráčů 45", async () => {
    expect(await loadSquadBar(db, "small")).toEqual({ average: 40, eleventh: 40, best: 40 });
    expect(await loadSquadBar(db, "empty")).toEqual({ average: 40, eleventh: 45, best: 50 });
  });
});
