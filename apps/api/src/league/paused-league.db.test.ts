/**
 * Zmrazení rozehrané ligy, kterou nikdo nehraje (Děčín 29. 12. 2026): rozpis zůstane, kola se
 * nehrají, a první trenér ligu zase rozjede. Skutečná D1 se všemi migracemi.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../index";
import { runWatchdog } from "../lib/watchdog";
import { findLeaguesWithDueRound, processLeagueRound } from "../season/league-round";
import { clearDistrictDb, createDistrictDb, seedClub, seedMatch, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { enqueueLeagueCatchUp, startWaitingLeague } from "./start-league";
import { closeWaitingLeague } from "./waiting-league";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const LEAGUE = "l-Děčín";
const U21 = `${LEAGUE}-u21`;
const NOW = new Date("2027-01-12T09:00:00.000Z");

let district: DistrictTestDb;
let db: D1Database;

const run = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args).run();
const waitingOf = async (id: string) => (await db.prepare("SELECT waiting FROM leagues WHERE id = ?").bind(id).first<{ waiting: number }>())!.waiting;
const roundsOf = async (id: string) => (await db.prepare("SELECT id, status, scheduled_at FROM season_calendar WHERE league_id = ? ORDER BY scheduled_at").bind(id)
  .all<{ id: string; status: string; scheduled_at: string }>()).results;

beforeAll(async () => {
  district = await createDistrictDb();
  db = district.db;
});
afterAll(async () => { await district.dispose(); });

beforeEach(async () => {
  await clearDistrictDb(db);
  await run("DELETE FROM bet_tickets");
  for (const id of ["dc-a", "dc-b"]) {
    await seedClub(db, { id, district: "Děčín", userId: "ai", gameDate: "2027-01-12T04:00:00.000Z" });
    await seedU21Team(db, id);
  }
  await seedMatch(db, { id: "played", day: "2026-12-24", home: "dc-a", away: "dc-b", leagueId: LEAGUE, status: "simulated" });
  await seedMatch(db, { id: "missed", day: "2027-01-04", home: "dc-b", away: "dc-a", leagueId: LEAGUE });
  await seedMatch(db, { id: "missed-2", day: "2027-01-11", home: "dc-a", away: "dc-b", leagueId: LEAGUE });
  await seedMatch(db, { id: "ahead", day: "2027-01-18", home: "dc-b", away: "dc-a", leagueId: LEAGUE });
  await seedMatch(db, { id: "u-missed", day: "2027-01-05", home: "dc-a-u21", away: "dc-b-u21", leagueId: U21 });
  await seedMatch(db, { id: "u-ahead", day: "2027-01-19", home: "dc-a-u21", away: "dc-b-u21", leagueId: U21 });
});

describe("zmrazení rozehrané ligy", () => {
  it("nanečisto ukáže počet pozastavených kol a nic nezapíše", async () => {
    expect(await closeWaitingLeague(db, LEAGUE, { dryRun: true })).toMatchObject({ ok: true, leagueIds: [LEAGUE, U21], pausedRounds: 5 });
    expect(await waitingOf(LEAGUE)).toBe(0);
  });

  it("zavře ligu i U21 a rozpis nechá být", async () => {
    const before = [await roundsOf(LEAGUE), await roundsOf(U21)];
    expect((await closeWaitingLeague(db, LEAGUE, { dryRun: false })).ok).toBe(true);
    expect([await waitingOf(LEAGUE), await waitingOf(U21)]).toEqual([1, 1]);
    expect([await roundsOf(LEAGUE), await roundsOf(U21)]).toEqual(before);
  });

  it("odmítne ligu s člověkem, s kolem, které se právě hraje, a s nevyřízenou sázkou", async () => {
    await run("INSERT INTO users (id, email, password_hash) VALUES ('u-human', 'human@test.invalid', 'x')");
    await run("UPDATE teams SET user_id = 'u-human' WHERE id = 'dc-a'");
    expect((await closeWaitingLeague(db, LEAGUE, { dryRun: false })).reason).toContain("lidský klub");
    await run("UPDATE teams SET user_id = 'ai' WHERE id = 'dc-a'");

    await run("UPDATE season_calendar SET status = 'lineup_locked' WHERE id = 'cal-missed'");
    expect((await closeWaitingLeague(db, LEAGUE, { dryRun: false })).reason).toContain("právě hraje");
    await run("UPDATE season_calendar SET status = 'scheduled' WHERE id = 'cal-missed'");

    await run(`INSERT INTO bet_tickets (id, team_id, league_id, season_number, calendar_id, stake, total_odds_x100, potential_payout, status, placed_game_date)
      VALUES ('bet', 'dc-a', ?, 91, 'cal-ahead', 100, 200, 200, 'open', '2027-01-08')`, LEAGUE);
    expect((await closeWaitingLeague(db, LEAGUE, { dryRun: false })).reason).toContain("sázk");
    expect(await waitingOf(LEAGUE)).toBe(0);
  });

  it("splatná kola se nehrají, ani když zpráva ve frontě zůstala z doby před zmrazením", async () => {
    expect((await findLeaguesWithDueRound(db)).map((l) => l.leagueId)).toEqual([LEAGUE, U21]);
    await closeWaitingLeague(db, LEAGUE, { dryRun: false });
    expect(await findLeaguesWithDueRound(db)).toEqual([]);
    const result = await processLeagueRound({ DB: db } as unknown as Bindings, LEAGUE);
    expect(result).toMatchObject({ status: "no-round", matches: 0 });
    expect((await roundsOf(LEAGUE)).map((r) => r.status)).toEqual(["simulated", "scheduled", "scheduled", "scheduled"]);
  });

  it("hlídač provozu na zmrazená kola nekřičí, na zapomenutá ano", async () => {
    await run("UPDATE season_calendar SET scheduled_at = '2020-01-01T17:00:00.000Z' WHERE id = 'cal-missed'");
    const codes = async () => (await runWatchdog({ DB: db } as unknown as Bindings)).problemy.map((p) => p.kod);
    expect(await codes()).toContain("zadne_kolo");
    await closeWaitingLeague(db, LEAGUE, { dryRun: false });
    expect(await codes()).not.toContain("zadne_kolo");
    // Trenér v lize, která se po jeho příchodu nerozjela: to už porucha je.
    await run("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('u-human', 'human@test.invalid', 'x')");
    await run("UPDATE teams SET user_id = 'u-human' WHERE id = 'dc-a'");
    expect(await codes()).toContain("zadne_kolo");
  });
});

describe("rozjezd zmrazené ligy", () => {
  it("běžící liga se znovu nespouští", async () => {
    expect((await startWaitingLeague(db, LEAGUE, { dryRun: false, now: NOW })).reason).toBe("Soutěž už rozpis má.");
  });

  it("otevře ligu i U21, rozpis nechá stejný a do fronty pošle jen zameškaná kola", async () => {
    await closeWaitingLeague(db, LEAGUE, { dryRun: false });
    const before = [await roundsOf(LEAGUE), await roundsOf(U21)];

    const dry = await startWaitingLeague(db, LEAGUE, { dryRun: true, now: NOW });
    expect(dry).toMatchObject({ ok: true, resumed: true, rounds: 4, overdue: 2, u21: { leagueId: U21, rounds: 2, overdue: 1 } });
    expect(await waitingOf(LEAGUE)).toBe(1);

    await run("UPDATE players SET life_context = json_set(life_context, '$.condition', 35) WHERE id IN ('dc-a-p1', 'dc-b-p1')");
    await seedClub(db, { id: "other", district: "Strakonice", userId: "ai" });
    await run("UPDATE players SET life_context = json_set(life_context, '$.condition', 35) WHERE id = 'other-p1'");
    const started = await startWaitingLeague(db, LEAGUE, { dryRun: false, now: NOW });
    expect(started).toMatchObject({ ok: true, resumed: true, overdue: 2 });
    // Během zmrazení regenerace neběží, po pauze ale nikdo nenastoupí unavený z posledního kola.
    const tired = await db.prepare("SELECT id FROM players WHERE json_extract(life_context, '$.condition') < 100").all<{ id: string }>();
    expect(tired.results.map((p) => p.id)).toEqual(["other-p1"]);
    expect([await waitingOf(LEAGUE), await waitingOf(U21)]).toEqual([0, 0]);
    expect([await roundsOf(LEAGUE), await roundsOf(U21)]).toEqual(before);

    const sent: Array<{ leagueId: string; delay: number }> = [];
    const env = { DB: db, MATCH_QUEUE: { send: async (body: { leagueId: string }, o?: { delaySeconds?: number }) => { sent.push({ leagueId: body.leagueId, delay: o?.delaySeconds ?? 0 }); } } } as unknown as Bindings;
    expect(await enqueueLeagueCatchUp(env, started, LEAGUE, NOW)).toBe(3);
    expect(sent.map((m) => m.leagueId)).toEqual([LEAGUE, LEAGUE, U21]);
  });
});
