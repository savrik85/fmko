/** Co redakce ví o skautech klubů a na co se kvůli tomu trenérů ptá, na skutečné D1 se všemi migracemi. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pressKnows } from "../scouting/scout-sightings";
import { createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { loadTopPlayers } from "./interview-generator";
import { askedBefore, loadScandals } from "./press-scandals";
import { loadScoutStories } from "./scout-leads";

let testDb: DistrictTestDb;
let db: D1Database;
const SINCE = new Date("2026-12-20T00:00:00Z");

/** Číslo hlášení, o kterém redakce ví (nebo neví). */
function reportId(tag: string, known = true): string {
  for (let i = 0; i < 1000; i++) if (pressKnows(`${tag}-${i}`) === known) return `${tag}-${i}`;
  throw new Error("žádné vhodné číslo hlášení");
}

async function insertReport(tag: string, o: { scoutClub: string; playerId: string; clubName: string; day: string; known?: boolean; assignmentId?: string | null }) {
  const id = reportId(tag, o.known);
  await db.prepare(
    `INSERT INTO scout_reports (id, team_id, assignment_id, source, club_name, distance_km, player_data, first_name, last_name, age, position,
       rating_lo, rating_hi, expires_at, created_game_date, created_at)
     VALUES (?, ?, ?, 'village_club', ?, 5, ?, 'X', 'Y', 20, 'MID', 40, 50, '2027-03-01', ?, ?)`,
  ).bind(id, o.scoutClub, o.assignmentId === undefined ? "as-away" : o.assignmentId, o.clubName, JSON.stringify({ gamePlayerId: o.playerId }), o.day, `${o.day}T05:00:00Z`).run();
  return id;
}

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  const gameDate = "2026-12-30T16:00:00.000Z";
  await seedClub(db, { id: "home", gameDate });
  await seedClub(db, { id: "away", gameDate });
  await seedClub(db, { id: "far", district: "Strakonice", gameDate });
  await seedU21Team(db, "home", { players: 2 });
  await db.prepare(
    `INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, weekly_wage, signing_fee, avatar)
     VALUES ('sc-far', 'Strakonice', 'far', 'skaut', 'skaut', 'Jana', 'Bystrá', 'f', 40, 300, 900, '{}'),
            ('sc-away', 'Prachatice', 'away', 'skaut', 'skaut', 'Karel', 'Oko', 'm', 40, 300, 900, '{}')`,
  ).run();
  await db.prepare(
    `INSERT INTO scout_assignments (id, team_id, staff_id, age_min, age_max, radius_km, weekly_cost, weeks_total, started_game_date, positions)
     VALUES ('as-far', 'far', 'sc-far', 15, 40, 60, 500, 1, '2026-12-20', '["MID"]'), ('as-away', 'away', 'sc-away', 15, 40, 60, 500, 1, '2026-12-20', NULL)`,
  ).run();
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => {
  for (const t of ["scout_reports", "coach_interviews", "player_stats"]) await db.prepare(`DELETE FROM ${t}`).run();
});

describe("co redakce ví o skautech", () => {
  it("návštěvy u jednoho hráče spojí do jednoho příběhu, nejnovější první", async () => {
    await insertReport("a", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home", day: "2026-12-21" });
    const latest = await insertReport("f", { scoutClub: "far", playerId: "home-p1", clubName: "Klub home", day: "2026-12-28", assignmentId: "as-far" });
    await insertReport("a2", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home", day: "2026-12-24" });
    expect(await loadScoutStories(db, SINCE)).toEqual([{
      reportId: latest, visitedAt: "2026-12-28T05:00:00Z",
      player: { id: "home-p1", name: "Jan Hráčhome1", position: "MID", isU21: false },
      club: { id: "home", name: "Klub home", leagueId: "l-Prachatice", human: true },
      visitors: [
        { id: "far", name: "Klub far", leagueId: "l-Strakonice", human: true, scoutGender: "f", wanted: ["MID"], targeted: false },
        { id: "away", name: "Klub away", leagueId: "l-Prachatice", human: true, scoutGender: "m", wanted: [], targeted: false },
      ],
    }]);
  });

  it("u hráče U21 zná mateřský klub; o nezachycené, staré a cizím přestupem překonané návštěvě neví", async () => {
    await insertReport("u", { scoutClub: "away", playerId: "home-y1", clubName: "Klub home U21", day: "2026-12-27" });
    await insertReport("hidden", { scoutClub: "away", playerId: "home-p2", clubName: "Klub home", day: "2026-12-27", known: false });
    await insertReport("old", { scoutClub: "away", playerId: "home-p3", clubName: "Klub home", day: "2026-12-01" });
    await insertReport("moved", { scoutClub: "away", playerId: "home-p4", clubName: "Klub jinde", day: "2026-12-27" });
    const stories = await loadScoutStories(db, SINCE);
    expect(stories.map((s) => [s.player.id, s.player.isU21, s.club.id])).toEqual([["home-y1", true, "home"]]);
  });
});

describe("halový turnaj", () => {
  it("skaut, který hráče viděl na turnaji O zlatého kapra, za ním nejezdí", async () => {
    await insertReport("carp", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home", day: "2026-12-28", assignmentId: null });
    expect(await loadScoutStories(db, SINCE)).toEqual([]);
  });
});

describe("na co se redakce ptá", () => {
  const scouting = async (teamId: string) => (await loadScandals(db, teamId)).filter((s) => s.kind === "scouting");

  it("trenéra hráče na cizího skauta, trenéra skauta na jeho cestu", async () => {
    await insertReport("f", { scoutClub: "far", playerId: "home-y1", clubName: "Klub home U21", day: "2026-12-28", assignmentId: "as-far" });
    expect(await scouting("home")).toEqual([{
      ref: "scouting:home-y1", kind: "scouting", names: ["Petr Mladýhome1"], weight: 5,
      fact: "Petr Mladýhome1 z U21 je v hledáčku, nedávno se na něj byla podívat skautka klubu Klub far.",
    }]);
    expect((await scouting("far")).map((s) => s.fact)).toEqual([
      "Petr Mladýhome1 z U21 klubu Klub home je v hledáčku, nedávno se na něj byla podívat skautka klubu Klub far.",
    ]);
    expect(await scouting("away")).toEqual([]);
  });

  it("když za hráčem jezdí víc klubů, řekne všechny a otázka má větší váhu", async () => {
    await insertReport("a", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home", day: "2026-12-21" });
    await insertReport("f", { scoutClub: "far", playerId: "home-p1", clubName: "Klub home", day: "2026-12-28" });
    expect(await scouting("home")).toMatchObject([{
      weight: 6, fact: "Jan Hráčhome1 je v hledáčku, v posledních týdnech se na něj byli podívat skauti klubů Klub far a Klub away.",
    }]);
  });

  it("po otázce na hospodu má hospoda v dalším rozhovoru pauzu", async () => {
    const interview = (id: string, at: string, ref: string) => db.prepare(
      `INSERT INTO coach_interviews (id, league_id, team_id, manager_id, match_calendar_id, game_week, questions, topics, expires_at, created_at)
       VALUES (?, 'l-Prachatice', 'home', 'm-home', ?, 1, '[]', ?, '2027-01-01', ?)`,
    ).bind(id, `cal-${id}`, JSON.stringify([{ key: "own_team" }, { key: "scandal", ref }]), at).run();
    await interview("i1", "2026-12-20T10:00:00Z", "pub:2026-12-19:tab:p1");
    expect(await askedBefore(db, "home")).toEqual({ usedRefs: new Set(["pub:2026-12-19:tab:p1"]), rest: new Set(["pub"]) });
    await interview("i2", "2026-12-23T10:00:00Z", "debt:1");
    expect(await askedBefore(db, "home")).toEqual({ usedRefs: new Set(["debt:1", "pub:2026-12-19:tab:p1"]), rest: new Set() });
  });

  it("o nejlepších hráčích ví i góly z téhle sezóny", async () => {
    await db.batch([
      db.prepare("UPDATE players SET overall_rating = 60 WHERE id = 'home-p5'"),
      db.prepare("INSERT OR IGNORE INTO seasons (id, number, status) VALUES ('s-old', 90, 'finished')"),
      db.prepare("INSERT INTO player_stats (id, player_id, team_id, season_id, appearances, goals) VALUES ('ps-1', 'home-p5', 'home', 's-now', 9, 7), ('ps-2', 'home-p5', 'home', 's-old', 20, 15)"),
    ]);
    const top = await loadTopPlayers(db, "home");
    expect(top).toHaveLength(3);
    expect(top[0]).toEqual({ name: "Jan Hráčhome5", position: "záložník", goals: 7 });
    expect(top[1].goals).toBeUndefined();
  });
});
