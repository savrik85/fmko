/**
 * Nálada kabiny U21: pondělní krok kabiny a denní návrat k normálu. Prod 29. 12. 2026: pět potížistů
 * bralo klukům šest bodů týdně, psycholog ani gril na U21 nedosáhly a celý kádr seděl u dna.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { processKabina } from "./kabina";
import { driftMorale } from "./morale-drift";
import { liftU21Morale } from "./u21-morale-lift";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

let ctx: DistrictTestDb;
let db: D1Database;

const TROUBLE = { discipline: 20, temper: 80 };
const personality = (id: string, set: Record<string, number>) => db.prepare("UPDATE players SET personality = ? WHERE id = ?")
  .bind(JSON.stringify({ discipline: 60, temper: 40, leadership: 40, ...set }), id).run();
const setMorale = (id: string, morale: number) => db.prepare("UPDATE players SET life_context = json_set(life_context, '$.morale', ?) WHERE id = ?").bind(morale, id).run();
const morale = async (teamId: string) => {
  const rows = await db.prepare("SELECT id, json_extract(life_context, '$.morale') AS m FROM players WHERE team_id = ? ORDER BY rowid").bind(teamId).all<{ id: string; m: number }>();
  return rows.results.map((r) => r.m);
};
const grill = (teamId: string, level: number) => db.prepare("INSERT INTO equipment (id, team_id, club_grill, club_grill_condition) VALUES (?, ?, ?, 100)")
  .bind(`eq-${teamId}`, teamId, level).run();

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; });
afterAll(async () => { await ctx?.dispose(); });

beforeEach(async () => {
  await clearDistrictDb(db);
  await seedClub(db, { id: "club", players: 8 });
  await seedU21Team(db, "club", { players: 8 });
  for (let n = 1; n <= 8; n++) { await personality(`club-y${n}`, {}); await personality(`club-p${n}`, {}); }
});

describe("pondělní kabina", () => {
  it("v U21 dělá dusno jen ten nejhorší potížista, ostatní se nesčítají", async () => {
    for (const n of [1, 2, 3, 4]) await personality(`club-y${n}`, n === 2 ? { ...TROUBLE, temper: 95 } : TROUBLE);
    await processKabina(db, "club-u21", undefined, { u21: true });
    // Nálada byla 60. Nejhorší (y2) si náladu nekazí sám, ostatním ubere dva body.
    expect(await morale("club-u21")).toEqual([58, 60, 58, 58, 58, 58, 58, 58]);
  });

  it("tahoun v U21 dusno od potížistů vyrovná", async () => {
    for (const n of [1, 2, 3]) await personality(`club-y${n}`, TROUBLE);
    await personality("club-y8", { leadership: 80 });
    await processKabina(db, "club-u21", undefined, { u21: true });
    expect((await morale("club-u21")).slice(3, 7)).toEqual([60, 60, 60, 60]);
  });

  it("v áčku se potížisti sčítají dál, nejvýš šest bodů", async () => {
    for (const n of [1, 2, 3, 4]) await personality(`club-p${n}`, TROUBLE);
    await processKabina(db, "club");
    expect(await morale("club")).toEqual([44, 44, 44, 44, 44, 44, 44, 44]);
  });
});

describe("denní návrat nálady", () => {
  it("nálada se po bodu vrací k normálu, mezi 45 a 55 zůstává", async () => {
    for (const [n, m] of [[1, 30], [2, 44], [3, 45], [4, 50], [5, 55], [6, 56], [7, 80], [8, 100]] as const) await setMorale(`club-y${n}`, m);
    await driftMorale(db);
    expect(await morale("club-u21")).toEqual([31, 45, 45, 50, 55, 55, 79, 99]);
  });

  it("klubový gril drží náladu i klukům z U21, cizím ne", async () => {
    await seedClub(db, { id: "rival", players: 1 });
    await seedU21Team(db, "rival", { players: 1 });
    await grill("club", 3);
    for (const [n, m] of [[1, 40], [2, 50], [3, 51], [4, 60], [5, 62]] as const) { await setMorale(`club-y${n}`, m); await setMorale(`club-p${n}`, m); }
    for (const id of ["rival-y1", "rival-p1"]) await setMorale(id, 50);
    await driftMorale(db);
    // Nejlepší gril posouvá klid o šest bodů: 51 až 61.
    expect((await morale("club")).slice(0, 5)).toEqual([41, 51, 51, 60, 61]);
    expect((await morale("club-u21")).slice(0, 5)).toEqual([41, 51, 51, 60, 61]);
    expect([...await morale("rival"), ...await morale("rival-u21")]).toEqual([50, 50]);
  });
});

describe("jednorázové srovnání po opravě", () => {
  beforeEach(async () => {
    await seedClub(db, { id: "robot", players: 2, userId: "ai" });
    await seedU21Team(db, "robot", { players: 2 });
    for (const [n, m] of [[1, 20], [2, 49], [3, 50], [4, 70], [5, 25], [6, 30]] as const) await setMorale(`club-y${n}`, m);
    await db.prepare("UPDATE players SET life_context = json_set(life_context, '$.transferUnrest', json('{\"level\":60}')) WHERE id = 'club-y5'").run();
    await db.prepare("UPDATE players SET life_context = json_set(life_context, '$.leftOutSulk', json('{\"until\":\"2027-01-20\"}')) WHERE id = 'club-y6'").run();
    await setMorale("club-p1", 20);
    await setMorale("robot-y1", 33);
  });
  const boys = ["club-u21", "robot-u21"];

  it("nanečisto jen spočítá, koho se to týká", async () => {
    const plan = await liftU21Morale(db, { dryRun: true });
    expect(plan).toEqual({ dryRun: true, lifted: 3, teams: [
      { teamId: "club-u21", team: "Klub club U21", human: true, players: 8, lifted: 2, before: 45.5, after: 49.4 },
      { teamId: "robot-u21", team: "Klub robot U21", human: false, players: 2, lifted: 1, before: 46.5, after: 55 },
    ] });
    expect(await morale("club-u21")).toEqual([20, 49, 50, 70, 25, 30, 60, 60]);
  });

  it("naostro vrátí náladu na normál, kdo má vlastní důvod, tomu zůstane, a podruhé nic neudělá", async () => {
    expect((await liftU21Morale(db, { dryRun: false })).lifted).toBe(3);
    expect(await Promise.all(boys.map(morale))).toEqual([[50, 50, 50, 70, 25, 30, 60, 60], [50, 60]]);
    expect((await morale("club"))[0]).toBe(20);
    expect((await liftU21Morale(db, { dryRun: false })).lifted).toBe(0);
  });

  it("truc, který už skončil, důvod není", async () => {
    await db.prepare("UPDATE teams SET game_date = '2026-12-29T16:00:00.000Z' WHERE id = 'club-u21'").run();
    const sulkUntil = (id: string, until: string) => db.prepare("UPDATE players SET life_context = json_set(life_context, '$.morale', 30, '$.leftOutSulk', json(?)) WHERE id = ?")
      .bind(JSON.stringify({ until, teamId: "club-u21" }), id).run();
    await sulkUntil("club-y7", "2026-12-28");
    await sulkUntil("club-y8", "2026-12-29");
    await liftU21Morale(db, { dryRun: false });
    expect((await morale("club-u21")).slice(6)).toEqual([50, 30]);
  });
});
