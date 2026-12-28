/**
 * Přepsání výkopu už naplánovaných kol U21 z 18:00 na 17:00, nad skutečným schématem.
 * Na produkci zůstalo z první sezóny 36 neodehraných kol, ta se nesmí hýbat.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { moveU21Kickoffs } from "./u21-kickoff";

let ctx: DistrictTestDb;
const SEASON = 91;

const round = (id: string, leagueId: string, at: string, over: { season?: number; status?: string; matches?: boolean } = {}) => [
  ctx.db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, 1, 'friday', ?, ?)")
    .bind(id, leagueId, over.season ?? SEASON, at, over.status ?? "scheduled"),
  ...(over.matches === false ? [] : [
    ctx.db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES (?, ?, ?, 1, 'h', 'a', 'scheduled')").bind(`m-${id}`, leagueId, id),
  ]),
];

const kickoffs = async () => Object.fromEntries(
  (await ctx.db.prepare("SELECT id, scheduled_at FROM season_calendar ORDER BY id").all<{ id: string; scheduled_at: string }>()).results.map((r) => [r.id, r.scheduled_at]),
);

beforeAll(async () => {
  ctx = await createDistrictDb();
  await seedClub(ctx.db, { id: "h", leagueId: "a", players: 0 });
  await seedClub(ctx.db, { id: "a", leagueId: "a", players: 0 });
  await ctx.db.prepare("INSERT INTO leagues (id, season_id, district, name, league_type) VALUES ('a21', 's-now', 'Prachatice U21', 'Přebor U21', 'u21')").run();
}, 120_000);
afterAll(async () => { await ctx?.dispose(); });

beforeEach(async () => {
  await ctx.db.batch([
    ctx.db.prepare("DELETE FROM matches"), ctx.db.prepare("DELETE FROM season_calendar"),
    ...round("winter", "a21", "2027-01-05T17:00:00.000Z"),
    ...round("summer", "a21", "2027-07-06T16:00:00.000Z"),
    ...round("played", "a21", "2026-12-15T17:00:00.000Z", { status: "simulated" }),
    ...round("old-season", "a21", "2026-07-15T16:00:00.000Z", { season: 90 }),
    ...round("empty", "a21", "2027-01-08T17:00:00.000Z", { matches: false }),
    ...round("senior", "a", "2027-01-04T17:00:00.000Z"),
  ]);
});

describe("moveU21Kickoffs", () => {
  it("nanečisto jen vypíše, co by změnil", async () => {
    const before = await kickoffs();
    const res = await moveU21Kickoffs(ctx.db, { dryRun: true });
    expect(res.rounds).toBe(2);
    expect(res.sample).toEqual([
      { from: "2027-01-05T17:00:00.000Z", to: "2027-01-05T16:00:00.000Z" },
      { from: "2027-07-06T16:00:00.000Z", to: "2027-07-06T15:00:00.000Z" },
    ]);
    expect(await kickoffs()).toEqual(before);
  });

  it("přepíše jen čekající kola U21 běžící sezóny, která mají zápasy, a den nechá", async () => {
    const before = await kickoffs();
    expect((await moveU21Kickoffs(ctx.db, { dryRun: false })).rounds).toBe(2);
    expect(await kickoffs()).toEqual({ ...before, winter: "2027-01-05T16:00:00.000Z", summer: "2027-07-06T15:00:00.000Z" });
  });

  it("podruhé už nic nemění", async () => {
    await moveU21Kickoffs(ctx.db, { dryRun: false });
    const after = await kickoffs();
    expect(await moveU21Kickoffs(ctx.db, { dryRun: false })).toEqual({ rounds: 0, sample: [] });
    expect(await kickoffs()).toEqual(after);
  });
});
