/** Název výběru: místní při založení a do další sezóny zůstane. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { SQUAD_NAMES } from "./squad-names";
import { loadSquads } from "./store";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const START = new Date("2027-02-08T09:00:00Z");
const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const names = async (cupId = "vet-s91") => Object.fromEntries((await loadSquads(t.db, cupId)).map((s) => [s.league_id, s.name]));

describe("název při založení", () => {
  it("je místní, dvě ligy okresu mají každá jiný a silnější liga vybírá první", async () => {
    for (const [i, id] of ["la", "lb", "lc"].entries()) await seedVeteranLeague(t.db, { id, rating: 40 + i * 10 });
    await run("UPDATE leagues SET district = 'Prachatice', level = 'okresni_soutez' WHERE id = 'la'");
    await run("UPDATE leagues SET district = 'Prachatice' WHERE id = 'lb'");
    await run("UPDATE leagues SET district = 'Praha' WHERE id = 'lc'");
    await createVeteranCup(t.db, 91, START);
    expect(await names()).toEqual({ la: SQUAD_NAMES.Prachatice[1], lb: SQUAD_NAMES.Prachatice[0], lc: SQUAD_NAMES.Praha[0] });
    const squad = (await loadSquads(t.db, "vet-s91")).find((s) => s.league_id === "la")!;
    expect(squad.league_name).toBe("Liga la");
  });

  it("název ligy je vždycky ten dnešní, i když ho liga během sezóny změní", async () => {
    for (const id of ["la", "lb", "lc"]) await seedVeteranLeague(t.db, { id });
    await createVeteranCup(t.db, 91, START);
    await run("UPDATE leagues SET name = 'Kofola liga' WHERE id = 'la'");
    expect((await loadSquads(t.db, "vet-s91")).find((s) => s.league_id === "la")!.league_name).toBe("Kofola liga");
  });

  it("do další sezóny zůstane, i když se pořadí lig podle síly změní", async () => {
    for (const [i, id] of ["la", "lb", "lc"].entries()) await seedVeteranLeague(t.db, { id, rating: 40 + i * 10 });
    await run("UPDATE leagues SET district = 'Prachatice', level = 'okresni_soutez' WHERE id = 'la'");
    await run("UPDATE leagues SET district = 'Prachatice' WHERE id = 'lb'");
    await createVeteranCup(t.db, 91, START);
    const before = await names();
    await run("UPDATE veteran_cups SET status = 'finished'");
    await run("UPDATE season_calendar SET season_number = 92");
    await run("UPDATE players SET overall_rating = 90 WHERE team_id LIKE 'la-%'");
    await createVeteranCup(t.db, 92, new Date("2027-06-08T09:00:00Z"));
    expect(await names("vet-s92")).toEqual(before);
  });
});
