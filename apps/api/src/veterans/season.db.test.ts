/** Liga veteránů a přelom sezóny: nová se založí sama, nedohraná drží konec sezóny a do dvojic jdou veteráni jako ostatní. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runEndSeasonStep } from "../season/end-season";
import { processTeamDepartures } from "../season/season-departures";
import { writeProgress } from "../season/season-progress";
import { beginRollover, ROLLOVER_PHASES, rolloverPhaseKey, runRolloverStep } from "../season/season-rollover";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => {
  await t.db.prepare("DELETE FROM season_end_progress").run();
  await clearDistrictDb(t.db);
});
afterAll(async () => { await t.dispose(); });

beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lb" });
  await seedVeteranLeague(t.db, { id: "lc" });
});

describe("nová sezóna", () => {
  it("soutěž se založí hned za pohárem a s termíny podle začátku sezóny", async () => {
    expect(ROLLOVER_PHASES[ROLLOVER_PHASES.indexOf("cup") + 1]).toBe("veterans");
    await t.db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) SELECT 'next-' || id, id, 92, 1, 'monday', '2027-08-16T16:00:00.000Z', 'scheduled' FROM leagues").run();
    await beginRollover(t.db, 91);
    for (const phase of ROLLOVER_PHASES.slice(0, ROLLOVER_PHASES.indexOf("veterans"))) await writeProgress(t.db, rolloverPhaseKey(phase, 91), "done");
    const step = await runRolloverStep(t.db, 91);
    expect(step).toMatchObject({ phase: "veterans", status: "done" });
    expect(step.detail).toContain("3 výběry");
    const cup = await t.db.prepare("SELECT * FROM veteran_cups WHERE season_number = 92").first<{ status: string; nomination_ends_at: string }>();
    expect(cup?.status).toBe("nomination");
    expect(cup!.nomination_ends_at > new Date().toISOString()).toBe(true);
    // V noci se nic neposílá, to udělá až hodinový běh.
    expect((await t.db.prepare("SELECT COUNT(*) AS n FROM messages").first<{ n: number }>())!.n).toBe(0);
  });
});

describe("konec sezóny", () => {
  it("čeká na poslední zápas, i když ho správce spouští natvrdo", async () => {
    // Rozehraná liga: jedno kolo odehrané, druhé čeká.
    await t.db.batch([
      t.db.prepare("UPDATE season_calendar SET status = 'simulated' WHERE id = 'cal-la'"),
      t.db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('cal-la-2', 'la', 91, 2, 'monday', '2027-02-18T17:00:00.000Z', 'scheduled')"),
      ...["cal-la", "cal-la-2"].map((calendarId) => t.db.prepare(
        "INSERT INTO matches (id, league_id, calendar_id, home_team_id, away_team_id, status) VALUES (?, 'la', ?, 'la-c1', 'la-c2', ?)",
      ).bind(`m-${calendarId}`, calendarId, calendarId === "cal-la" ? "simulated" : "scheduled")),
    ]);
    await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
    for (const force of [false, true]) {
      const step = await runEndSeasonStep(t.db, undefined, { force });
      expect(step).toMatchObject({ allDone: true, ready: false });
      expect(step.detail).toContain("Liga veteránů ještě běží");
    }
    for (const status of ["finished", "cancelled"]) {
      await t.db.prepare("UPDATE veteran_cups SET status = ?").bind(status).run();
      expect((await runEndSeasonStep(t.db, undefined)).detail).toContain("sezóna ještě běží");
    }
  });
});

describe("Kdo zůstane?", () => {
  it("start za výběr nikoho nechrání, do dvojic jdou nejohroženější hráči jako vždycky", async () => {
    await seedClub(t.db, { id: "home", leagueId: "la", players: 17 });
    await t.db.batch(Array.from({ length: 8 }, (_, i) => t.db.prepare("UPDATE players SET age = ? WHERE id = ?").bind(40 - i, `home-p${i + 1}`)));
    await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
    await t.db.prepare("INSERT INTO veteran_players (squad_id, player_id, team_id, position, apps) VALUES ('vet-s91-la', 'home-p1', 'home', 'MID', 3)").run();

    const { duels } = await processTeamDepartures(t.db, "la", "home", 91);
    expect(duels.flatMap((d) => [d.a.playerId, d.b.playerId]).sort()).toEqual(["home-p1", "home-p2", "home-p3", "home-p4", "home-p5", "home-p6"]);
  });
});
