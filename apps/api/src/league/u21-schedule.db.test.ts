/**
 * Rozpis U21 po vlastním postupu: v jedné soutěži U21 se sejdou kluby, jejichž áčka hrají jiné dny. Den po áčku
 * jedněch by druhým vyšel na den jejich vlastního zápasu.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRng } from "../generators/rng";
import { clearDistrictDb, createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { regenerateU21Schedule } from "./u21-generator";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const START = new Date("2027-02-08T16:00:00.000Z");
const MONDAY_THURSDAY = [0, 3];
const WEDNESDAY_SUNDAY = [2, 6];
const clubsOf = (prefix: string) => Array.from({ length: 6 }, (_, i) => `${prefix}${i + 1}`);

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

/** Áčka odehrají deset kol, dvě týdně ve dnech `days` (0 = pondělí 15. 2. 2027). */
async function seedSeniorLeague(id: string, level: string, prefix: string, days: number[]): Promise<void> {
  await db.prepare("INSERT INTO leagues (id, season_id, district, name, level) VALUES (?, 's-now', 'Prachatice', ?, ?)").bind(id, id, level).run();
  for (const club of clubsOf(prefix)) {
    await seedClub(db, { id: club, leagueId: id, players: 0 });
    await seedU21Team(db, club);
  }
  for (let round = 0; round < 10; round++) {
    const at = new Date(Date.UTC(2027, 1, 15 + Math.floor(round / 2) * 7 + days[round % 2], 17)).toISOString();
    await db.batch([
      db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, 91, ?, 'monday', ?, 'scheduled')").bind(`sc-${id}-${round}`, id, round + 1, at),
      ...[1, 2, 3].map((i) => db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES (?, ?, ?, ?, ?, ?, 'scheduled')")
        .bind(`m-${id}-${round}-${i}`, id, `sc-${id}-${round}`, round + 1, `${prefix}${i}`, `${prefix}${7 - i}`)),
    ]);
  }
}

const moveU21 = (club: string, leagueId: string) => db.prepare("UPDATE teams SET league_id = ? WHERE id = ?").bind(leagueId, `${club}-u21`).run();

/** Dny v týdnu, kdy se hraje, a kluby, které mají áčko i U21 ve stejný den. */
async function inspect(u21LeagueId: string): Promise<{ weekdays: number[]; clashes: string[] }> {
  const rows = await db.prepare(
    `SELECT COALESCE(t.parent_team_id, t.id) AS club, t.team_type, sc.league_id, date(sc.scheduled_at) AS day, CAST(strftime('%w', sc.scheduled_at) AS INTEGER) AS weekday
       FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id JOIN teams t ON t.id IN (m.home_team_id, m.away_team_id)
      WHERE t.team_type = 'senior' OR sc.league_id = ?`,
  ).bind(u21LeagueId).all<{ club: string; team_type: string; league_id: string; day: string; weekday: number }>();
  const senior = new Set(rows.results.filter((r) => r.team_type === "senior").map((r) => `${r.club} ${r.day}`));
  const youth = rows.results.filter((r) => r.team_type === "u21");
  return {
    weekdays: [...new Set(youth.map((r) => r.weekday))].sort(),
    clashes: [...new Set(youth.filter((r) => senior.has(`${r.club} ${r.day}`)).map((r) => r.club))].sort(),
  };
}

beforeEach(async () => {
  await clearDistrictDb(db);
  await seedSeniorLeague("l-third", "okresni_soutez", "b", WEDNESDAY_SUNDAY);
  await seedSeniorLeague("l-top", "okresni_prebor", "a", MONDAY_THURSDAY);
}, 60_000);

describe("rozpis U21 a dny áček", () => {
  it("dokud U21 hraje tam co áčko, je kolo den po něm", async () => {
    await regenerateU21Schedule(db, "l-top-u21", createRng(1), START);
    await regenerateU21Schedule(db, "l-third-u21", createRng(1), START);
    expect(await inspect("l-top-u21")).toEqual({ weekdays: [2, 5], clashes: [] });
    expect(await inspect("l-third-u21")).toEqual({ weekdays: [1, 4], clashes: [] });
  });

  it("po výměně týmů se vybere den, kdy žádný klub nehraje áčkem i U21", async () => {
    for (const club of ["a5", "a6"]) await moveU21(club, "l-third-u21");
    for (const club of ["b1", "b2"]) await moveU21(club, "l-top-u21");
    await regenerateU21Schedule(db, "l-top-u21", createRng(1), START);
    await regenerateU21Schedule(db, "l-third-u21", createRng(1), START);
    // Den po středě a neděli je čtvrtek a pondělí, a to hrají áčka klubů z přeboru.
    expect(await inspect("l-third-u21")).toEqual({ weekdays: [2, 5], clashes: [] });
    expect(await inspect("l-top-u21")).toEqual({ weekdays: [2, 5], clashes: [] });
    const parents = await db.prepare("SELECT DISTINCT p.league_id FROM season_calendar y JOIN season_calendar p ON p.id = y.parent_calendar_id WHERE y.league_id = 'l-third-u21'").all<{ league_id: string }>();
    expect(parents.results).toEqual([{ league_id: "l-top" }]);
  });

  it("bez rozpisu áček začne úterým a pátkem po startu, podle sousední soutěže se neřídí", async () => {
    await db.batch([db.prepare("DELETE FROM matches WHERE league_id = 'l-third'"), db.prepare("DELETE FROM season_calendar WHERE league_id = 'l-third'")]);
    await regenerateU21Schedule(db, "l-third-u21", createRng(1), START);
    const first = await db.prepare("SELECT scheduled_at, parent_calendar_id FROM season_calendar WHERE league_id = 'l-third-u21' ORDER BY game_week LIMIT 1").first();
    expect(first).toEqual({ scheduled_at: "2027-02-09T16:00:00.000Z", parent_calendar_id: null });
    expect((await inspect("l-third-u21")).weekdays).toEqual([2, 5]);
  });
});
