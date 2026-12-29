/** Laťky kádru áčka: nejslabší z jedenácti nejlepších, lavička a nejlepší. */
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
  await seedClub(db, { id: "wide", players: 26 });
  await seedU21Team(db, "club", { players: 2 });
  // Hodnocení 41 až 53, šestý odešel. Dorostenci mají 90 a do laťky áčka nepatří.
  await db.prepare("UPDATE players SET overall_rating = 40 + CAST(substr(id, 7) AS INTEGER) WHERE team_id = 'club'").run();
  await db.prepare("UPDATE players SET status = 'released' WHERE id = 'club-p6'").run();
  await db.prepare("UPDATE players SET overall_rating = 90 WHERE team_id = 'club-u21'").run();
  // Široký kádr: hodnocení 41 až 66, jedenáctý má 56 a třiadvacátý 44.
  await db.prepare("UPDATE players SET overall_rating = 40 + CAST(substr(id, 7) AS INTEGER) WHERE team_id = 'wide'").run();
}, 180_000);
afterAll(async () => { await ctx?.dispose(); });

describe("laťky kádru", () => {
  it("do sestavy se leze přes nejslabšího z jedenácti nejlepších", async () => {
    expect(await loadSquadBar(db, "club")).toEqual({ eleventh: 42, bench: 34, best: 53 });
  });

  it("s menším kádrem je laťka jeho nejslabší hráč, bez hráčů 45", async () => {
    expect(await loadSquadBar(db, "small")).toEqual({ eleventh: 40, bench: 32, best: 40 });
    expect(await loadSquadBar(db, "empty")).toEqual({ eleventh: 45, bench: 37, best: 50 });
  });

  it("na lavičku stačí o osm bodů míň než do sestavy, ale ne míň, než má třiadvacátý hráč kádru", async () => {
    const bench = async () => (await loadSquadBar(db, "wide")).bench;
    expect(await bench()).toBe(48);
    // Vyrovnaný kádr: jedenáctý má 56 a třiadvacátý 52, s osmačtyřicítkou by se kluk na lavičku nevešel.
    await db.prepare("UPDATE players SET overall_rating = MAX(52, overall_rating) WHERE team_id = 'wide'").run();
    expect(await bench()).toBe(52);
  });
});
