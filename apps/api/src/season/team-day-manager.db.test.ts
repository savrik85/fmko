/**
 * Celý noční běh jednoho klubu s vedoucím mužstva: den předem kabina a telefonáty, ráno druhé kolo.
 * Kontroluje, že koho vedoucí přemluvil, ten podle téhož výpočtu, který používá zápas, nechybí.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAbsentPlayersMap, recordedExcuses, settleAbsences } from "../events/match-absences";
import type { Bindings } from "../index";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { processTeamDay } from "./team-day";

let testDb: DistrictTestDb;
let db: D1Database;
let env: Bindings;
const DAY_BEFORE = "2027-01-15T04:00:00.000Z";
const MATCH_DAY = "2027-01-16T04:00:00.000Z";
const KICKOFF = "2027-01-16T17:00:00.000Z";
const ROUNDS = 1;

const teamRow = async (id: string) => (await db.prepare("SELECT t.*, v.size AS village_size, v.district AS village_district FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?").bind(id).first<Record<string, unknown>>())!;
interface Reply { sender_id: string; response: string; timing: string; manager: number | null }
const replies = async (teamId: string) => (await db.prepare(
  `SELECT m.sender_id, json_extract(m.metadata, '$.response') AS response, json_extract(m.metadata, '$.timing') AS timing, json_extract(m.metadata, '$.byManager') AS manager
     FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? AND c.type = 'squad_group' AND m.sender_type = 'player' ORDER BY m.sent_at, m.rowid`,
).bind(teamId).all<Reply>()).results;
const reports = async (teamId: string) => (await db.prepare(
  "SELECT m.body, json_extract(m.metadata, '$.phase') AS phase FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? AND json_extract(m.metadata, '$.type') = 'manager_report'",
).bind(teamId).all<{ body: string; phase: string }>()).results;

/** Klub s nezodpovědným kádrem: omluvenek je dost na to, aby měl vedoucí komu volat. */
async function seedMatchClub(id: string, withManager: boolean): Promise<void> {
  await seedClub(db, { id, players: 40, alcohol: 95, gameDate: "2027-01-14T04:00:00.000Z", leagueId: `l-${id}` });
  await seedClub(db, { id: `${id}-opp`, userId: "ai", players: 2, gameDate: "2027-01-14T04:00:00.000Z", leagueId: `l-${id}` });
  await db.batch([
    db.prepare("UPDATE players SET personality = ?, coach_relationship = 75, commute_km = 25 WHERE team_id = ?").bind(JSON.stringify({ alcohol: 95, temper: 60, discipline: 15, patriotism: 10, leadership: 20 }), id),
    db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, 91, ?, 'saturday', ?, 'scheduled')").bind(`cal-${id}`, `l-${id}`, ROUNDS, KICKOFF),
    db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES (?, ?, ?, ?, ?, ?, 'scheduled')").bind(`m-${id}`, `l-${id}`, `cal-${id}`, ROUNDS, id, `${id}-opp`),
  ]);
  if (withManager) await db.prepare(
    `INSERT INTO staff_members (id, district, team_id, extra_role, profession, first_name, last_name, gender, age, communication, work_rate, weekly_wage, signing_fee, avatar)
     VALUES (?, 'Prachatice', ?, 'team_manager', 'sef_fanklubu', 'Václav', 'Rod', 'm', 50, 18, 18, 230, 900, '{}')`,
  ).bind(`mgr-${id}`, id).run();
}

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  env = { DB: db, GEMINI_API_KEY: "", VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" } as unknown as Bindings;
  await seedMatchClub("with", true);
  await seedMatchClub("without", false);
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });

describe("noční běh s vedoucím mužstva", () => {
  it("den předem obvolá omluvené, ráno opozdilce, a zápas s přemluvenými počítá", async () => {
    await processTeamDay(env, await teamRow("with"), DAY_BEFORE);
    const evening = await replies("with");
    const excused = evening.filter((r) => r.response === "no").map((r) => r.sender_id);
    const persuaded = evening.filter((r) => r.manager === 1).map((r) => r.sender_id);
    expect(excused.length).toBeGreaterThan(3);
    expect(persuaded.length).toBeGreaterThan(0);
    expect(persuaded.every((id) => excused.includes(id))).toBe(true);
    // Odpověď přemluveného je v kabině až po jeho omluvence.
    for (const id of persuaded) expect(evening.filter((r) => r.sender_id === id).map((r) => r.response)).toEqual(["no", "yes"]);
    expect((await reports("with")).map((r) => r.phase)).toEqual(["day_before"]);

    // Ranní běh jde až další den: večerní zprávy posunout do minulosti.
    await db.prepare("UPDATE messages SET sent_at = datetime(sent_at, '-1 day')").run();
    await processTeamDay(env, await teamRow("with"), MATCH_DAY);
    const morning = (await replies("with")).slice(evening.length);
    const late = morning.filter((r) => r.response === "no").map((r) => r.sender_id);
    expect(late.length).toBeGreaterThan(0);
    // Koho vedoucí přemluvil den předem, ten se ráno znovu neomlouvá.
    expect(late.filter((id) => persuaded.includes(id))).toEqual([]);
    expect((await reports("with")).map((r) => r.phase)).toEqual(["day_before", "match_day"]);

    const allPersuaded = (await replies("with")).filter((r) => r.manager === 1).map((r) => r.sender_id);
    const ids = (await db.prepare("SELECT id FROM players WHERE team_id = 'with' ORDER BY overall_rating DESC").all<{ id: string }>()).results.map((r) => r.id);
    const drawn = await getAbsentPlayersMap(db, "with", { matchKey: "cal-with", isFriendly: false, scheduledAt: KICKOFF, gameDate: MATCH_DAY });
    const absent = settleAbsences(drawn, await recordedExcuses(db, "with", "cal-with"), ids);
    expect([...absent.keys()].filter((id) => allPersuaded.includes(id))).toEqual([]);
    expect(absent.size).toBe(excused.length + late.length - allPersuaded.length);
  }, 60_000);

  it("opakovaný běh téhož dne nic nepřidá", async () => {
    const before = [(await replies("with")).length, (await reports("with")).length];
    await processTeamDay(env, await teamRow("with"), MATCH_DAY);
    expect([(await replies("with")).length, (await reports("with")).length]).toEqual(before);
  }, 60_000);

  it("klub bez vedoucího má omluvenky jako dosud a nikdo mu nepíše", async () => {
    await processTeamDay(env, await teamRow("without"), DAY_BEFORE);
    await processTeamDay(env, await teamRow("without"), MATCH_DAY);
    const all = await replies("without");
    expect(all.filter((r) => r.response === "no").length).toBeGreaterThan(0);
    expect(all.some((r) => r.manager === 1)).toBe(false);
    expect(await reports("without")).toEqual([]);
  }, 60_000);

  it("propuštění vedoucího před zápasem přemluvené nevrátí mezi omluvené", async () => {
    const before = [...(await recordedExcuses(db, "with", "cal-with"))!.keys()].sort();
    await db.prepare("UPDATE staff_members SET team_id = NULL, role = NULL, extra_role = NULL WHERE id = 'mgr-with'").run();
    expect([...(await recordedExcuses(db, "with", "cal-with"))!.keys()].sort()).toEqual(before);
  });
});
