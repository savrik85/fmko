/**
 * Minuty za poslední čtyři týdny ze skutečné databáze a jejich vliv na noční trénink.
 * Klub hraje proti AI klubu v lize dospělých i v lize U21, navíc jeden pohár, přátelák a halový turnaj.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../index";
import { individualTrainingMul } from "../staff/staff-tasks";
import { createDistrictDb, seedClub, seedMatch, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { executeDailyTick } from "./daily-tick";
import { loadPlayingTime } from "./playing-time";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const trainedWith = vi.hoisted(() => new Map<string, { plan: number; playing: number }>());
vi.mock("./training", async (importOriginal) => {
  const real = await importOriginal<typeof import("./training")>();
  return {
    ...real,
    simulateTraining: (...args: Parameters<typeof real.simulateTraining>) => {
      args[1].forEach((p, i) => trainedWith.set(p.lastName, { plan: args[6]?.individualMul?.[i] ?? 1, playing: args[6]?.playingTimeMul?.[i] ?? 1 }));
      return real.simulateTraining(...args);
    },
  };
});

const YESTERDAY = "2027-01-13";
const TODAY = "2027-01-14";
/** Liga dospělých: první zápas je 29 dní zpátky, poslední dnes. */
const LEAGUE = ["2026-12-16", "2026-12-17", "2026-12-20", "2026-12-27", "2027-01-03", "2027-01-10", TODAY];
const CUP = "2027-01-06";
const YOUTH = ["2026-12-18", "2026-12-22", "2026-12-29", "2027-01-05"];

let ctx: DistrictTestDb;
let db: D1Database;

const stats = (matchId: string, playerId: string, teamId: string, minutes: number) => db.prepare(
  "INSERT INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, ?, ?, ?, ?)",
).bind(`${matchId}:${playerId}`, matchId, playerId, teamId, minutes);
const joined = (playerId: string, teamId: string, at: string) => db.prepare(
  "INSERT INTO player_contracts (id, player_id, team_id, season_id, joined_at) VALUES (?, ?, ?, 's-now', ?)",
).bind(`c-${playerId}-${teamId}`, playerId, teamId, at);
const absent = (table: "matches" | "cup_matches", matchId: string, ...ids: string[]) => db.prepare(`UPDATE ${table} SET absences = ? WHERE id = ?`)
  .bind(JSON.stringify(ids.map((playerId) => ({ playerId, name: "Petr", reason: "Zranění", smsText: "", teamId: "club" }))), matchId);
/** Všechny zápasy, které klub za tu dobu odehrál, i ty, které se nepočítají. */
const everything = (playerId: string, club: string) => [
  ...LEAGUE.map((day) => stats(`l-${day}`, playerId, club, 90)),
  ...(club === "club" ? [stats("cup-1", playerId, "cup-club", 90)] : []),
  stats("friendly", playerId, club, 90),
  stats("golden-1", playerId, club, 60),
];

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  // Sloupec, který migrace v repu nemají a databáze hry ano.
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  await db.prepare("INSERT OR REPLACE INTO game_clock (id, offset_days) VALUES (1, 0)").run();
  await seedClub(db, { id: "club", players: 2, gameDate: "2027-01-12T16:00:00.000Z" });
  await seedClub(db, { id: "robot", players: 2, gameDate: "2027-01-12T16:00:00.000Z", userId: "ai" });
  await seedU21Team(db, "club", { players: 9 });
  await seedU21Team(db, "robot", { players: 3 });
  for (const day of LEAGUE) await seedMatch(db, { id: `l-${day}`, day, home: "club", away: "robot", leagueId: "l-Prachatice", status: "simulated" });
  for (const day of YOUTH) await seedMatch(db, { id: `y-${day}`, day, home: "robot-u21", away: "club-u21", leagueId: "l-Prachatice-u21", status: "simulated" });
  await seedMatch(db, { id: "friendly", day: "2027-01-08", home: "club", away: "robot", status: "simulated" });
  await seedMatch(db, { id: "planned", day: "2027-01-09", home: "club", away: "robot", leagueId: "l-Prachatice" });
  await db.batch([
    db.prepare("INSERT INTO cup_competitions (id, season_number, name, total_rounds) VALUES ('cup', 91, 'Pohár', 4)"),
    db.prepare("INSERT INTO cup_teams (id, cup_id, team_id, name, strength) VALUES ('cup-club', 'cup', 'club', 'Klub', 40)"),
    db.prepare("INSERT INTO cup_teams (id, cup_id, name, strength, is_big_club) VALUES ('cup-big', 'cup', 'Velkoklub', 70, 1)"),
    db.prepare(`INSERT INTO cup_matches (id, cup_id, round, bracket_pos, home_cup_team_id, away_cup_team_id, status, scheduled_at)
       VALUES ('cup-1', 'cup', 1, 1, 'cup-big', 'cup-club', 'simulated', ?)`).bind(`${CUP}T11:00:00.000Z`),
    // y1 hraje v áčku všechno, y6 nic. y3 přišel z U21, y5 měl zranění, y7 a y8 jsou noví.
    db.prepare("UPDATE players SET team_id = 'club' WHERE id IN ('club-y1', 'club-y3', 'club-y5', 'club-y6', 'club-y7', 'club-y8')"),
    // y4 a y9 jsou na hostování v AI klubu, smlouva doma jim běží dál.
    db.prepare("UPDATE players SET team_id = 'robot', loan_from_team_id = 'club' WHERE id IN ('club-y4', 'club-y9')"),
    db.prepare("UPDATE players SET team_id = 'robot' WHERE id IN ('robot-y1', 'robot-y2')"),
    joined("club-y4", "club", "2025-01-01 10:00:00"), joined("club-y4", "robot", "2026-12-18T09:00:00.000Z"),
    joined("club-y9", "club", "2025-01-01 10:00:00"), joined("club-y9", "robot", "2027-01-02T09:00:00.000Z"),
    joined("club-y7", "club", "2026-12-30 10:00:00"), joined("club-y8", "club", "2026-12-30T10:00:00.000Z"),
    joined("club-y1", "club", "2025-01-01 10:00:00"),
  ]);
  await db.batch([
    ...everything("club-y1", "club"), ...everything("robot-y1", "robot"),
    ...YOUTH.map((day) => stats(`y-${day}`, "club-y2", "club-u21", 90)),
    ...YOUTH.slice(0, 2).map((day) => stats(`y-${day}`, "club-y3", "club-u21", 90)),
    ...["2027-01-03", "2027-01-10"].map((day) => stats(`l-${day}`, "club-y3", "club", 90)),
    stats("l-2026-12-20", "club-y4", "robot", 45), stats("l-2027-01-10", "club-y4", "robot", 45),
    // Zápas, který y7 hrál ještě jinde, s novým klubem nesouvisí.
    stats("l-2026-12-27", "club-y7", "robot", 90), stats("l-2027-01-03", "club-y7", "club", 30),
    absent("matches", "l-2026-12-20", "club-y5"), absent("matches", "l-2026-12-27", "club-y5", "club-y6-nekdo-jiny"),
    absent("cup_matches", "cup-1", "club-y5"),
  ]);
}, 180_000);
afterAll(async () => { await ctx.dispose(); });

describe("minuty za čtyři týdny", () => {
  it("liga dospělých a pohár váží 1, přátelák, turnaj, dnešek ani 29 dní starý zápas se nepočítá", async () => {
    const time = await loadPlayingTime(db, "club", TODAY);
    expect(time.get("club-y1")).toEqual({ minutes: 540, matches: 6, played: 1, factor: expect.closeTo(1.2, 6) });
    expect(time.get("club-y6")).toEqual({ minutes: 0, matches: 6, played: 0, factor: expect.closeTo(0.65, 6) });
  });

  it("minuty v U21 váží 0,7", async () => {
    const time = await loadPlayingTime(db, "club-u21", TODAY);
    expect(time.get("club-y2")).toEqual({ minutes: 360, matches: 4, played: 1, factor: expect.closeTo(1.035, 6) });
  });

  it("kdo přešel z U21 do áčka, má minuty z obou", async () => {
    const time = await loadPlayingTime(db, "club", TODAY);
    expect(time.get("club-y3")).toEqual({
      minutes: 360, matches: 6, played: expect.closeTo(2 / 3, 6), factor: expect.closeTo(0.65 + 0.55 * (180 * 0.7 + 180) / 540, 6),
    });
  });

  it("na hostování se počítají zápasy klubu, kde hostuje, od příchodu", async () => {
    const time = await loadPlayingTime(db, "robot", TODAY);
    expect(time.get("club-y4")).toEqual({ minutes: 90, matches: 4, played: 0.25, factor: expect.closeTo(0.65 + 0.55 * 0.25, 6) });
    expect(time.get("club-y9")).toEqual({ minutes: 0, matches: 2, played: 0, factor: 1 });
  });

  it("nováček má jen zápasy a minuty po příchodu, v obou formátech data", async () => {
    const time = await loadPlayingTime(db, "club", TODAY);
    expect(time.get("club-y7")).toEqual({ minutes: 30, matches: 3, played: expect.closeTo(30 / 270, 6), factor: expect.closeTo(0.65 + 0.55 * 30 / 270, 6) });
    expect(time.get("club-y8")).toEqual({ minutes: 0, matches: 3, played: 0, factor: expect.closeTo(0.65, 6) });
  });

  it("zápas, ve kterém nemohl nastoupit, se nepočítá", async () => {
    expect((await loadPlayingTime(db, "club", TODAY)).get("club-y5")).toMatchObject({ matches: 3, played: 0 });
  });

  it("hráči nad 21 let v mapě nejsou", async () => {
    const time = await loadPlayingTime(db, "club", TODAY);
    expect(time.has("club-p1")).toBe(false);
    expect([...time.keys()].sort()).toEqual(["club-y1", "club-y3", "club-y5", "club-y6", "club-y7", "club-y8"]);
  });

  it("po narozeninách nad 21 let hráč z mapy zmizí", async () => {
    await db.prepare("UPDATE players SET age = 22 WHERE id = 'robot-y3'").run();
    expect((await loadPlayingTime(db, "robot-u21", TODAY)).size).toBe(0);
  });
});

describe("noční trénink", () => {
  it("kdo hraje, má 1,20krát víc pokusů o zlepšení, kdo sedí, 0,65krát, a plán trenéra mládeže zůstává zvlášť", async () => {
    const plan = JSON.stringify({ 3: { type: "technique", intensity: "normal" } });
    await db.batch([
      db.prepare("UPDATE teams SET training_plan = ? WHERE id IN ('club', 'robot')").bind(plan),
      db.prepare(`INSERT OR IGNORE INTO staff_members (id, district, team_id, role, profession, first_name, last_name, age, coaching, judgement, communication, weekly_wage, signing_fee, avatar)
         VALUES ('youth-coach', 'Prachatice', 'club', 'trener_mladeze', 'trener_mladeze', 'Jan', 'Mládežník', 45, 20, 20, 20, 300, 900, '{}')`),
      db.prepare(`INSERT OR IGNORE INTO staff_tasks (id, team_id, staff_id, task_type, kind, target_player_id, starts_game_date, ends_game_date)
         VALUES ('plan-1', 'club', 'youth-coach', 'youth_plan', 'weekly', 'club-y1', '2027-01-11', '2027-01-18')`),
    ]);
    const env = { DB: db, CACHE_KV: {
      get: async () => null, put: async () => undefined, delete: async () => undefined, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    } } as unknown as Bindings;
    await executeDailyTick(env, new Date(`${YESTERDAY}T03:00:00.000Z`), {});

    expect(trainedWith.get("Mladýclub1")).toEqual({ plan: expect.closeTo(individualTrainingMul(1), 6), playing: expect.closeTo(1.2, 6) });
    expect(trainedWith.get("Mladýclub6")).toEqual({ plan: 1, playing: expect.closeTo(0.65, 6) });
    expect(trainedWith.get("Mladýrobot1")).toEqual({ plan: 1, playing: expect.closeTo(1.2, 6) });
    expect(trainedWith.get("Mladýrobot2")).toEqual({ plan: 1, playing: expect.closeTo(0.65, 6) });
    expect(trainedWith.get("Hráčclub1")).toEqual({ plan: 1, playing: 1 });
  }, 60_000);
});
