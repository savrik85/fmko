/** Název výběru: místní při založení, vedoucí ho smí změnit a do další sezóny zůstane. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { saveSquadName, SQUAD_NAMES } from "./squad-names";
import { activeCup, loadSquads, type CupRow } from "./store";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const START = new Date("2027-02-08T09:00:00Z");
const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const names = async (cupId = "vet-s91") => Object.fromEntries((await loadSquads(t.db, cupId)).map((s) => [s.league_id, s.name]));

async function cupWithCoach(): Promise<CupRow> {
  for (const id of ["la", "lb", "lc"]) await seedVeteranLeague(t.db, { id, humans: 2 });
  await createVeteranCup(t.db, 91, START);
  await run("UPDATE veteran_cups SET status = 'nomination'");
  await run("UPDATE veteran_squads SET coach_team_id = league_id || '-c1'");
  return (await activeCup(t.db))!;
}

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
    await cupWithCoach();
    await run("UPDATE leagues SET name = 'Kofola liga' WHERE id = 'la'");
    expect((await loadSquads(t.db, "vet-s91")).find((s) => s.league_id === "la")!.league_name).toBe("Kofola liga");
  });
});

describe("změna názvu", () => {
  it("vedoucí si vybere vlastní, mezery navíc zmizí a do další sezóny zůstane", async () => {
    const cup = await cupWithCoach();
    expect(await saveSquadName(t.db, cup, "la-c1", "  Staří   lišáci ")).toEqual({ ok: true });
    expect((await names()).la).toBe("Staří lišáci");
    await run("UPDATE veteran_cups SET status = 'finished'");
    await run("UPDATE season_calendar SET season_number = 92");
    await createVeteranCup(t.db, 92, new Date("2027-06-08T09:00:00Z"));
    expect((await names("vet-s92")).la).toBe("Staří lišáci");
  });

  it("nikdo jiný ho nezmění a dva výběry se nejmenují stejně", async () => {
    const cup = await cupWithCoach();
    const before = await names();
    const error = async (teamId: string, name: string) => {
      const res = await saveSquadName(t.db, cup, teamId, name);
      return res.ok ? null : res.error;
    };
    expect(await error("la-c2", "Staří lišáci")).toBe("Výběr nevedeš.");
    expect(await error("la-c1", before.lb.toLocaleUpperCase("cs"))).toBe("Tak už se jmenuje jiný výběr.");
    expect(await error("la-c1", "Orli <b>")).toContain("písmena");
    expect(await names()).toEqual(before);
    // Vlastní název znovu projde, třeba když vedoucí jen opravuje velikost písmen.
    expect(await error("la-c1", before.la)).toBeNull();
  });
});
