/** Vývěska Grémia: pokuty z jednoho zasedání jsou jeden řádek a je z něj poznat, které kluby je dostaly. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import competitionRouter from "../routes/competition";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { runCompetitionMeetings } from "./meeting";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const LEAGUE = "l-Prachatice";
const WEDNESDAY = "2027-01-13T16:00:00.000Z";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", competitionRouter);

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  await db.batch(["news", "competition_meetings", "competition_elections", "competition_sanctions", "competition_governance", "competition_rules", "stadiums"]
    .map((table) => db.prepare(`DELETE FROM ${table}`)));
  await clearDistrictDb(db);
  await db.prepare("INSERT INTO competition_governance (league_id, enabled, enabled_from_season) VALUES (?, 1, ?)").bind(LEAGUE, SEASON).run();
  await db.prepare("INSERT INTO competition_rules (id, league_id, season_number, min_pitch_condition, squad_min, fine_rule) VALUES ('r', ?, ?, 30, 1, 1000)")
    .bind(LEAGUE, SEASON).run();
}, 60_000);

/** Klub se zanedbaným trávníkem (pod hranicí 30), případně i bez hráčů (hranice je 1). */
const neglected = async (id: string, players = 1) => {
  await seedClub(db, { id, players, gameDate: WEDNESDAY });
  await db.prepare("INSERT INTO stadiums (id, team_id, pitch_condition) VALUES (?, ?, 5)").bind(`st-${id}`, id).run();
};
/** Řádky vývěsky s pokutami po středečním zasedání. */
const finesOnBoard = async () => {
  await runCompetitionMeetings(db, WEDNESDAY);
  const res = await app.request(`/api/competition/${LEAGUE}/decisions`, {}, { DB: db } as unknown as Bindings);
  expect(res.status).toBe(200);
  const { decisions } = await res.json() as { decisions: Array<Record<string, unknown>> };
  return decisions.filter((d) => d.kind === "compliance").map(({ title, resultNote, clubs }) => ({ title, resultNote, clubs }));
};

describe("pokuty na vývěsce Grémia", () => {
  it("víc pokut vypíše kluby jmény, ne slovem z důvodu pokuty", async () => {
    for (const id of ["a", "b", "c"]) await neglected(id);
    expect(await finesOnBoard()).toEqual([{
      title: "3 pokuty za porušení pravidel soutěže", resultNote: null,
      clubs: [{ id: "a", name: "Klub a" }, { id: "b", name: "Klub b" }, { id: "c", name: "Klub c" }],
    }]);
  });

  it("od pěti výš je to „5 pokut“", async () => {
    for (const id of ["a", "b", "c", "d", "e"]) await neglected(id);
    expect((await finesOnBoard()).map((row) => row.title)).toEqual(["5 pokut za porušení pravidel soutěže"]);
  });

  it("klub se dvěma pokutami je v řádku jednou", async () => {
    await neglected("a", 0);
    await neglected("b");
    expect(await finesOnBoard()).toEqual([{
      title: "3 pokuty za porušení pravidel soutěže", resultNote: null,
      clubs: [{ id: "a", name: "Klub a" }, { id: "b", name: "Klub b" }],
    }]);
  });

  it("jediná pokuta zůstává celou větou i s důvodem", async () => {
    await neglected("a");
    expect(await finesOnBoard()).toEqual([{
      title: "Hřiště pod hranicí soutěže Klub a", clubs: undefined,
      resultNote: `Stav trávníku 5 ze 100, soutěž si odhlasovala minimum 30. Pokuta ${(1000).toLocaleString("cs")} Kč.`,
    }]);
  });
});
