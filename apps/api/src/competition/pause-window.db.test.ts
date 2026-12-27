/**
 * Stopka rozhodčímu: komisař musí vidět, proč ji teď nedá a odkdy to půjde.
 * Podnět: v pravidlech stopka byla, ale tlačítko o svátcích beze slova zmizelo.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { MAX_PAUSES_PER_SEASON, nextRoundDraw, pauseBlock } from "./referee-roster";

let mf: Miniflare;
let db: D1Database;

const TODAY = "2026-12-27T16:00:00.000Z";

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB") as unknown as D1Database;
  for (const sql of [
    `CREATE TABLE leagues (id TEXT PRIMARY KEY, season_id TEXT, district TEXT, name TEXT, level TEXT,
       status TEXT DEFAULT 'active', league_type TEXT DEFAULT 'senior')`,
    `CREATE TABLE season_calendar (id TEXT PRIMARY KEY, league_id TEXT, season_number INTEGER, game_week INTEGER,
       scheduled_at TEXT, status TEXT DEFAULT 'scheduled')`,
    `INSERT INTO leagues (id, season_id, district, name, level, league_type) VALUES
       ('top', 's3', 'Prachatice', 'Přebor', 'okresni_prebor', 'senior'),
       ('lower', 's3', 'Prachatice', 'III. třída', 'okresni_soutez', 'senior'),
       ('u21', 's3', 'Prachatice U21', 'U21', 'okresni_prebor', 'u21')`,
  ]) await db.prepare(sql).run();
}, 30_000);
afterAll(async () => { await mf.dispose(); });
beforeEach(async () => { await db.prepare("DELETE FROM season_calendar").run(); });

const round = (id: string, league: string, week: number, day: string, season = 3, status = "scheduled") =>
  db.prepare("INSERT INTO season_calendar VALUES (?, ?, ?, ?, ?, ?)").bind(id, league, season, week, day, status).run();

describe("kdy los obsadí další kolo", () => {
  it("je dva dny před nejbližším kolem dospělých kterékoli soutěže okresu", async () => {
    await round("c1", "top", 18, "2027-01-04T17:00:00.000Z");
    await round("c2", "lower", 19, "2027-01-03T17:00:00.000Z");
    await round("c3", "u21", 19, "2026-12-30T17:00:00.000Z");
    expect(await nextRoundDraw(db, "top", TODAY)).toEqual({ gameWeek: 19, drawAt: "2027-01-01T17:00:00.000Z" });
  });

  it("nenechá se splést neodehraným kolem minulé sezóny ani odehranými koly", async () => {
    await round("old", "top", 26, "2026-07-15T16:00:00.000Z", 2);
    await round("done", "top", 17, "2026-12-24T17:00:00.000Z", 3, "simulated");
    await round("next", "top", 18, "2027-01-04T17:00:00.000Z");
    expect(await nextRoundDraw(db, "top", TODAY)).toEqual({ gameWeek: 18, drawAt: "2027-01-02T17:00:00.000Z" });
  });

  it("den losu, který už minul, neslibuje", async () => {
    await round("today", "top", 18, "2026-12-28T17:00:00.000Z");
    expect(await nextRoundDraw(db, "top", TODAY)).toEqual({ gameWeek: 18, drawAt: null });
  });

  it("po posledním kole vrátí null", async () => {
    expect(await nextRoundDraw(db, "top", TODAY)).toBeNull();
  });
});

describe("proč stopku teď dát nejde", () => {
  const next = { gameWeek: 19, drawAt: "2027-01-01T17:00:00.000Z" };
  const open = { hasRound: true, next: null, used: 0, check: { ok: true } };

  it("s obsazeným kolem a volnou stopkou nic nebrání", () => {
    expect(pauseBlock(open)).toBeNull();
  });

  it("mezi koly řekne, že se čeká na los, a kdy bude", () => {
    expect(pauseBlock({ ...open, hasRound: false, next })).toEqual({
      reason: "Stopku jde dát, až los obsadí nejbližší kolo.", from: "2027-01-01T17:00:00.000Z",
    });
  });

  it("po sezóně neslibuje žádné datum", () => {
    expect(pauseBlock({ ...open, hasRound: false })).toEqual({ reason: "Letos už se žádné kolo nehraje, stopka by neměla od čeho běžet.", from: null });
  });

  it("vyčerpané stopky mají přednost před čekáním na los", () => {
    expect(pauseBlock({ ...open, hasRound: false, next, used: MAX_PAUSES_PER_SEASON })?.reason)
      .toBe("Stopky máš za tuhle sezónu vyčerpané (3 ze 3).");
  });

  it("málo rozhodčích na kolo", () => {
    expect(pauseBlock({ ...open, check: { ok: false, reason: "Na kolo by zbylo jen 14 rozhodčích." } }))
      .toEqual({ reason: "Na kolo by zbylo jen 14 rozhodčích.", from: null });
  });
});
