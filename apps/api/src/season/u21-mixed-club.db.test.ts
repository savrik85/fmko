/**
 * Klub, jehož U21 po vlastním postupu nebo sestupu hraje jinou soutěž než jeho áčko. Rozhoduje soutěž, ve které
 * hraje U21, ne ta, ve které hraje áčko.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { deleteLeague } from "../league/delete-league";
import competitionRouter from "../routes/competition";
import { clearDistrictDb, createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { runEndSeasonStep } from "./end-season";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const TOP = "l-top";
const LOWER = "l-third";
/** U21 klubu a1 sestoupila do III. třídy, U21 klubu b1 postoupila do přeboru. */
const TABLES: Record<string, string[]> = {
  [TOP]: ["a1", "a2", "a3", "a4"],
  [LOWER]: ["b1", "b2", "b3", "b4"],
  [`${TOP}-u21`]: ["b1-u21", "a2-u21", "a3-u21", "a4-u21"],
  [`${LOWER}-u21`]: ["a1-u21", "b2-u21", "b3-u21", "b4-u21"],
};

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  await db.batch(["competition_ledger", "competition_rules", "competition_governance", "season_end_progress", "season_recap", "league_history"]
    .map((table) => db.prepare(`DELETE FROM ${table}`)));
  await clearDistrictDb(db);
  await db.prepare("UPDATE seasons SET u21_stakes = 1 WHERE number = ?").bind(SEASON).run();
  await db.batch([[TOP, "okresni_prebor"], [LOWER, "okresni_soutez"]].map(([id, level]) =>
    db.prepare("INSERT INTO leagues (id, season_id, district, name, level) VALUES (?, 's-now', 'Prachatice', ?, ?)").bind(id, id, level)));
  for (const leagueId of [TOP, LOWER]) {
    for (const id of TABLES[leagueId]) {
      await seedClub(db, { id, leagueId, players: 0 });
      await seedU21Team(db, id);
    }
  }
  await db.batch([
    db.prepare("UPDATE teams SET league_id = ? WHERE id = 'a1-u21'").bind(`${LOWER}-u21`),
    db.prepare("UPDATE teams SET league_id = ? WHERE id = 'b1-u21'").bind(`${TOP}-u21`),
  ]);
  // Jedno kolo, po kterém pořadí v tabulce odpovídá pořadí v TABLES.
  for (const [leagueId, order] of Object.entries(TABLES)) {
    await db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, 1, 'thursday', '2027-05-06T16:00:00.000Z', 'simulated')")
      .bind(`sc-${leagueId}`, leagueId, SEASON).run();
    await db.batch([0, 1].map((i) => db.prepare(
      "INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, home_score, away_score, status) VALUES (?, ?, ?, 1, ?, ?, ?, 0, 'simulated')",
    ).bind(`m-${leagueId}-${i}`, leagueId, `sc-${leagueId}`, order[i], order[3 - i], 2 - i)));
  }
}, 60_000);

describe("klub s U21 v jiné soutěži", () => {
  it("má v kalkulačce sazeb částky soutěže, ve které hraje U21", async () => {
    const app = new Hono<{ Bindings: Bindings }>().route("/api", competitionRouter);
    const impact = async (teamId: string) => {
      const res = await app.request(`/api/teams/${teamId}/competition/impact?kind=u21_reward_pct&value=20`, { headers: { Authorization: "Bearer x" } },
        { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId: `u-${teamId}`, teamId: null }) } } as unknown as Bindings);
      return (await res.json() as { delta: { u21Reward: number; placeReward: number } }).delta;
    };
    expect(await impact("b1")).toMatchObject({ u21Reward: 15_000, placeReward: 0 });
    expect(await impact("a1")).toMatchObject({ u21Reward: 12_750, placeReward: 0 });
  });

  it("nedovolí smazat jednu z obou soutěží, zůstala by po něm půlka", async () => {
    const dry = await deleteLeague(db, LOWER, { dryRun: true });
    expect(dry.blockers).toEqual(["2 klubů, jejichž U21 hraje jinou soutěž než áčko"]);
    expect((await deleteLeague(db, LOWER, { dryRun: false, expectedHumanTeams: dry.humanTeams?.length })).ok).toBe(false);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM teams").first<{ n: number }>())!.n).toBe(16);
  });

  // Poslední: konec sezóny po sobě nechá řádky, které clearDistrictDb nemaže.
  it("má v souhrnu sezóny odměnu, kterou jeho U21 dostala v té druhé soutěži", async () => {
    const recapOf = async (teamId: string) => {
      const row = await db.prepare("SELECT data FROM season_recap WHERE team_id = ? AND season_number = ?").bind(teamId, SEASON).first<{ data: string }>();
      return row ? (JSON.parse(row.data) as { u21?: unknown }).u21 : undefined;
    };
    for (let step = 0; step < 60 && ((await recapOf("a1")) === undefined || (await recapOf("b1")) === undefined); step++) {
      await runEndSeasonStep(db, undefined);
    }
    expect({ a1: await recapOf("a1"), b1: await recapOf("b1") }).toEqual({
      a1: { position: 1, totalTeams: 4, reward: 12_750, minutesBonus: 0 },
      b1: { position: 1, totalTeams: 4, reward: 15_000, minutesBonus: 0 },
    });
  });
});
