/**
 * Záložka Rozvoj U21 na skutečné D1: tréninky týdne po dnech, kdo je vede a kolik kdo hrál.
 * Tým hraje v úterý a v pátek, klub trénuje v pondělí, ve středu a v pátek.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";
import { clearDistrictDb, createDistrictDb, seedClub, seedMatch, seedU21Coach, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { developmentRouter } from "./development";

const TODAY = "2026-12-29";
const PLAYED = ["2026-12-18", "2026-12-22", "2026-12-25"];
const PLAN = JSON.stringify({ 1: { type: "technique", intensity: "normal" }, 3: { type: "conditioning", intensity: "hard" }, 5: { type: "tactics", intensity: "normal" } });

let ctx: DistrictTestDb;
let db: D1Database;
let sessions: KVNamespace;
const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", developmentRouter);

interface Page {
  week: { sessions: unknown[]; matches: string[]; coach: unknown };
  hraci: Array<{ id: string; playingTime: unknown; wantsFirstTeam: string | null }>;
}
const load = async (clubId = "club") => {
  const token = await createSession(sessions, `u-${clubId}`, `${clubId}@example.test`, clubId);
  const res = await app.request(`/api/teams/${clubId}/u21/rozvoj`, { headers: { Authorization: `Bearer ${token}` } }, { DB: db, SESSION_KV: sessions } as unknown as Bindings);
  expect(res.status).toBe(200);
  return await res.json() as Page;
};
const played = (playerId: string, day: string, minutes: number) => db.prepare(
  "INSERT INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, ?, ?, 'club-u21', ?)",
).bind(`${playerId}-${day}`, `y-${day}`, playerId, minutes).run();
const playingTime = async (playerId: string) => (await load()).hraci.find((p) => p.id === playerId)?.playingTime;

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  const entries = new Map<string, string>();
  sessions = {
    get: async (key: string, type?: unknown) => { const v = entries.get(key) ?? null; return v && type ? JSON.parse(v) : v; },
    put: async (key: string, value: string) => { entries.set(key, value); }, delete: async (key: string) => { entries.delete(key); },
  } as unknown as KVNamespace;
}, 180_000);
afterAll(async () => { await ctx?.dispose(); });

beforeEach(async () => {
  await db.prepare("DELETE FROM match_player_stats").run();
  await clearDistrictDb(db);
  for (const id of ["club", "rival"]) {
    await seedClub(db, { id, players: 12, gameDate: `${TODAY}T16:00:00.000Z` });
    await seedU21Team(db, id, { players: 3 });
  }
  await db.prepare("UPDATE teams SET training_plan = ? WHERE id = 'club'").bind(PLAN).run();
  for (const day of PLAYED) await seedMatch(db, { id: `y-${day}`, day, home: "club-u21", away: "rival-u21", leagueId: "l-Prachatice-u21", status: "simulated" });
  for (const day of ["2026-12-29", "2027-01-01", "2027-01-05"]) await seedMatch(db, { id: `y-${day}`, day, home: "rival-u21", away: "club-u21", leagueId: "l-Prachatice-u21" });
});

describe("tréninky týdne", () => {
  it("po dnech od pondělí, co padlo na zápas, je přesunuté a lehké", async () => {
    expect((await load()).week).toEqual({
      sessions: [
        { date: "2026-12-28", typeLabel: "Technika", intensity: "normal", movedFrom: null },
        { date: "2026-12-30", typeLabel: "Kondice", intensity: "hard", movedFrom: null },
        { date: "2026-12-31", typeLabel: "Taktika", intensity: "light", movedFrom: 5 },
      ],
      matches: ["2026-12-29", "2027-01-01"], coach: null,
    });
  });

  it("s trenérem řekne, kdo je vede, a čtení nic neuloží", async () => {
    await seedU21Coach(db, "club");
    await db.prepare("UPDATE staff_members SET first_name = 'Zuzana', last_name = 'Papoušková', gender = 'f' WHERE id = 'club-coach'").run();
    const { week } = await load();
    expect(week.coach).toEqual({ id: "club-coach", name: "Zuzana Papoušková", roleLabel: "Trenérka U21" });
    expect(week.sessions).toHaveLength(3);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM u21_coach_weeks").first()).toEqual({ n: 0 });
  });
});

describe("kdo si říká o áčko", () => {
  const plea = (id: string, extra: object = {}) => db.prepare("UPDATE players SET life_context = ? WHERE id = ?")
    .bind(JSON.stringify({ morale: 50, firstTeamPlea: { teamId: "club-u21", day: "2026-12-20", count: 1 }, ...extra }), id).run();
  const wants = async () => Object.fromEntries((await load()).hraci.map((p) => [p.id, p.wantsFirstTeam]));

  it("rozliší, kdo si jen řekl, kdo trucuje a kdo nic", async () => {
    await plea("club-y1");
    await plea("club-y2", { leftOutSulk: { since: "2026-12-27", until: "2027-01-03", matchId: "m", teamId: "club-u21", reason: "wants_first_team" } });
    expect(await wants()).toEqual({ "club-y1": "asked", "club-y2": "sulking", "club-y3": null });
  });

  it("po měsíci nebo z jiného klubu už to neplatí", async () => {
    await plea("club-y1", { firstTeamPlea: { teamId: "club-u21", day: "2026-11-20", count: 1 } });
    await plea("club-y2", { firstTeamPlea: { teamId: "rival-u21", day: "2026-12-20", count: 1 } });
    expect(await wants()).toEqual({ "club-y1": null, "club-y2": null, "club-y3": null });
  });
});

describe("minuty hráče", () => {
  it("kolik odehrál a co to dělá s růstem", async () => {
    for (const day of PLAYED) await played("club-y1", day, 90);
    await played("club-y2", PLAYED[0], 45);
    expect(await playingTime("club-y1")).toEqual({ minutes: 270, matches: 3, factor: 1.035 });
    expect(await playingTime("club-y2")).toEqual({ minutes: 45, matches: 3, factor: 0.714 });
    expect(await playingTime("club-y3")).toEqual({ minutes: 0, matches: 3, factor: 0.65 });
  });

  it("po méně než třech zápasech se růst nehodnotí", async () => {
    await db.prepare("DELETE FROM matches WHERE id = 'y-2026-12-18'").run();
    expect(await playingTime("club-y1")).toEqual({ minutes: 0, matches: 2, factor: null });
  });
});
