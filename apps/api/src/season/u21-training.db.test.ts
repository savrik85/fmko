/**
 * Rozpis U21 v ostrém provozu: noční trénink, placení, slib docházky v SMS a rozpočet se řídí
 * jedním rozpisem. Áčko trénuje v úterý (technika) a ve čtvrtek (taktika), U21 hraje v úterý a v pátek.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../index";
import { loadTrainings, recordAttendancePledge } from "../messaging/attendance-pledge";
import { gameRouter } from "../routes/game";
import { createDistrictDb, seedClub, seedMatch, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { executeDailyTick } from "./daily-tick";
import { loadU21TrainingDates, loadU21TrainingWeek } from "./u21-training";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

/** Jak dlouhý trénink mužstvo toho dne mělo proti běžnému, podle příjmení prvního hráče. */
const trainedLength = vi.hoisted(() => new Map<string, number | undefined>());
/** Násobek počtu pokusů o zlepšení a věk hráčů, podle příjmení prvního hráče. */
const attempts = vi.hoisted(() => new Map<string, Array<{ age: number; mul: number | undefined }>>());
vi.mock("./training", async (importOriginal) => {
  const real = await importOriginal<typeof import("./training")>();
  return {
    ...real,
    simulateTraining: (...args: Parameters<typeof real.simulateTraining>) => {
      trainedLength.set(args[1][0]!.lastName, args[2].length);
      attempts.set(args[1][0]!.lastName, args[1].map((p, i) => ({ age: p.age, mul: args[6]?.playingTimeMul?.[i] })));
      return real.simulateTraining(...args);
    },
  };
});

const [MON, TUE, WED, THU, FRI] = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"];
const CLUB_PLAN = JSON.stringify({ 2: { type: "technique", intensity: "hard" }, 4: { type: "tactics", intensity: "normal" } });

let ctx: DistrictTestDb;
let db: D1Database;
const marks = new Map<string, string>();
const env = () => ({ DB: db, CACHE_KV: {
  get: async (key: string) => marks.get(key) ?? null, put: async (key: string, value: string) => { marks.set(key, value); },
  delete: async (key: string) => { marks.delete(key); }, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
} }) as unknown as Bindings;

const tick = (day: string, options = {}) => executeDailyTick(env(), new Date(`${day}T03:00:00.000Z`), options);
const trainedOn = async (teamId: string) => (await db.prepare("SELECT last_training_at AS at FROM teams WHERE id = ?").bind(teamId).first<{ at: string | null }>())?.at?.slice(0, 10) ?? null;
const paid = async (clubId: string, day: string) => (await db.prepare("SELECT description FROM transactions WHERE team_id = ? AND type = 'training_cost' AND substr(game_date, 1, 10) = ? ORDER BY description")
  .bind(clubId, day).all<{ description: string }>()).results.map((r) => r.description);
const trainedTypes = async (teamId: string, day: string) => (await db.prepare("SELECT DISTINCT training_type AS type FROM training_log WHERE team_id = ? AND substr(game_date, 1, 10) = ?")
  .bind(teamId, day).all<{ type: string }>()).results.map((r) => r.type);

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  // Sloupec, který migrace v repu nemají a databáze hry ano.
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  await db.prepare("INSERT OR REPLACE INTO game_clock (id, offset_days) VALUES (1, 0)").run();
  const monday = `${MON}T16:00:00.000Z`;
  for (const id of ["club", "friendly"]) await seedClub(db, { id, players: 3, gameDate: monday });
  await seedClub(db, { id: "idle", players: 0, gameDate: monday });
  await seedClub(db, { id: "robot", players: 3, gameDate: monday, userId: "ai" });
  await seedClub(db, { id: "closed", players: 3, gameDate: monday, district: "Strakonice", userId: "ai" });
  await db.prepare("UPDATE leagues SET waiting = 1 WHERE id = 'l-Strakonice'").run();
  await db.prepare("UPDATE teams SET training_plan = ? WHERE id IN ('club', 'friendly', 'closed')").bind(CLUB_PLAN).run();
  await db.prepare("UPDATE teams SET training_type = NULL WHERE id = 'idle'").run();
  for (const id of ["club", "friendly", "robot", "closed", "idle"]) await seedU21Team(db, id, { players: 14 });
  await db.prepare("UPDATE teams SET training_type = NULL WHERE id = 'idle-u21'").run();
  for (const day of [TUE, FRI]) {
    await seedMatch(db, { id: `a-${day}`, day, home: "club-u21", away: "robot-u21", leagueId: "l-Prachatice-u21" });
    await seedMatch(db, { id: `b-${day}`, day, home: "friendly-u21", away: "idle-u21", leagueId: "l-Prachatice-u21" });
  }
  // Hráč áčka letos odehrál pět zápasů za výběr veteránů své ligy.
  await db.batch([
    db.prepare("INSERT INTO veteran_cups (id, season_number, status, voting_ends_at, nomination_ends_at, rounds) VALUES ('vet-s91', 91, 'playing', '', '', 6)"),
    db.prepare("INSERT INTO veteran_squads (id, cup_id, league_id, name, group_no, strength) VALUES ('vet-s91-l', 'vet-s91', 'l-Prachatice', 'Liga', 1, 50)"),
    db.prepare("INSERT INTO veteran_players (squad_id, player_id, team_id, position, place, apps) SELECT 'vet-s91-l', id, team_id, position, 1, 5 FROM players WHERE team_id = 'club' ORDER BY id LIMIT 1"),
  ]);
  // Přátelák ve středu, kam by se jinak přesunul úterní trénink.
  await seedMatch(db, { id: "f-1", day: WED, home: "friendly-u21", away: "idle-u21" });
}, 180_000);
afterAll(async () => { await ctx.dispose(); });

describe("rozpis týdne z databáze", () => {
  it("bere plán áčka, ne výchozí hodnoty v řádku U21", async () => {
    const week = await loadU21TrainingWeek(db, "club-u21", FRI);
    expect(week.monday).toBe(MON);
    expect([...week.matchWeekdays].sort()).toEqual([2, 5]);
    expect(week.sessions).toEqual([
      { weekday: 3, type: "technique", intensity: "light", movedFrom: 2, length: 0.6 },
      { weekday: 4, type: "tactics", intensity: "normal", movedFrom: null },
    ]);
  });

  it("dá konkrétní dny i přes hranici týdne, každý týden podle jeho zápasů", async () => {
    // Příští týden U21 nehraje, takže se trénuje podle plánu v úterý a ve čtvrtek.
    expect([...await loadU21TrainingDates(db, "club-u21", THU, "2027-01-21")].sort()).toEqual([THU, "2027-01-19", "2027-01-21"]);
  });
});

describe("noční běh", () => {
  it("v úterý trénuje jen áčko, U21 hraje a neplatí se za ni", async () => {
    await tick(TUE);
    expect(await trainedOn("club")).toBe(TUE);
    expect(await trainedOn("club-u21")).toBeNull();
    expect(await paid("club", TUE)).toEqual(["Trénink"]);
  }, 60_000);

  it("ve středu trénuje U21 techniku přesunutou z úterý a zaplatí se právě jednou", async () => {
    await tick(WED);
    expect(await trainedOn("club")).toBe(TUE);
    expect(await trainedOn("club-u21")).toBe(WED);
    expect(await trainedTypes("club-u21", WED)).toEqual(["technique"]);
    expect(await paid("club", WED)).toEqual(["Trénink, dorost U21"]);
  }, 60_000);

  it("přesunutý trénink je zkrácený, ten podle plánu celý", async () => {
    const length = async (teamId: string) => {
      const { results } = await db.prepare("SELECT last_name AS name FROM players WHERE team_id = ?").bind(teamId).all<{ name: string }>();
      const trained = results.filter((p) => trainedLength.has(p.name));
      expect(trained.length, teamId).toBeGreaterThan(0);
      return trainedLength.get(trained[0]!.name);
    };
    expect(await length("club-u21")).toBe(0.6);
    expect(await length("robot-u21")).toBe(0.6);
    expect(await length("club")).toBeUndefined();
  });

  it("mladí v klubu, jehož hráč hrál za výběr veteránů, mají na tréninku víc pokusů, starší ne", async () => {
    const groups = async (teamId: string) => {
      const { results } = await db.prepare("SELECT last_name AS name FROM players WHERE team_id = ?").bind(teamId).all<{ name: string }>();
      return attempts.get(results.map((p) => p.name).find((name) => attempts.has(name))!)!;
    };
    const young = (await groups("club-u21")).filter((p) => p.age <= 21);
    expect(young.length).toBeGreaterThan(0);
    for (const p of young) expect(p.mul).toBeCloseTo(1.1);
    for (const p of await groups("robot-u21")) expect(p.mul ?? 1).toBe(1);
    for (const p of (await groups("club")).filter((x) => x.age > 21)) expect(p.mul).toBeUndefined();
  });

  it("AI klub má stejný rozpis: výchozí úterý se přesune na středu", async () => {
    expect(await trainedOn("robot-u21")).toBe(WED);
    expect(await trainedTypes("robot-u21", WED)).toEqual(["conditioning"]);
    expect(await paid("robot", WED)).toHaveLength(1);
  });

  it("přátelák ve středu trénink vezme a nic se neplatí", async () => {
    expect(await trainedOn("friendly-u21")).toBeNull();
    expect(await paid("friendly", WED)).toEqual([]);
  });

  it("klub, kde trénink nemá áčko ani U21, netrénuje, čekající liga taky ne a neplatí", async () => {
    expect(await trainedOn("idle-u21")).toBeNull();
    expect(await paid("idle", WED)).toEqual([]);
    expect(await trainedOn("closed-u21")).toBeNull();
    expect(await paid("closed", TUE)).toEqual([]);
  });

  it("vynucené druhé spuštění téhož dne U21 znovu nepotrénuje", async () => {
    const trainings = () => db.prepare(
      "SELECT (SELECT COUNT(*) FROM training_log WHERE team_id = 'club-u21') AS gains, (SELECT COUNT(*) FROM condition_log WHERE team_id = 'club-u21' AND source = 'training') AS tired, (SELECT group_concat(skills) FROM players WHERE team_id = 'club-u21') AS skills",
    ).first<{ gains: number; tired: number; skills: string }>();
    const before = await trainings();
    expect(before!.tired).toBeGreaterThan(0);
    await tick(WED, { force: true });
    expect(await trainings()).toEqual(before);
  }, 60_000);
});

describe("ostatní čtou stejný rozpis", () => {
  const pledge = (when: "tue" | "wed" | "thu") => recordAttendancePledge(db, {
    clubTeamId: "club", convId: "conv", playerId: "club-y1", playerFirstName: "Petr", pledge: { event: "training", intent: "attend", when },
  });

  it("hráč U21 ví, že se trénuje ve středu a ve čtvrtek", async () => {
    await db.prepare("UPDATE teams SET game_date = ? WHERE id LIKE 'club%'").bind(`${MON}T16:00:00.000Z`).run();
    expect((await loadTrainings(db, "club-u21")).weekdays.sort()).toEqual([3, 4]);
    expect((await loadTrainings(db, "club")).weekdays.sort()).toEqual([2, 4]);
  });

  it("a slíbit může jen trénink, který bude", async () => {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO conversations (id, team_id, type, title, participant_id) VALUES ('conv', 'club', 'player', 'Petr', 'club-y1')"),
    ]);
    expect(await pledge("tue")).toBeNull();
    expect(await pledge("wed")).toMatchObject({ from: WED, until: WED, teamId: "club-u21" });
    expect(await pledge("thu")).toMatchObject({ from: THU, until: THU });
  });

  const session = JSON.stringify({ userId: "u-club", email: "club@test.invalid", teamId: "club", createdAt: MON });
  const youthTraining = async (database = db) => {
    const res = await gameRouter.fetch(new Request("http://test.invalid/teams/club/budget", { headers: { Authorization: "Bearer token" } }),
      { ...env(), DB: database, SESSION_KV: { get: async (key: string) => (key === "session:token" ? session : null) } } as unknown as Bindings,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
    expect(res.status).toBe(200);
    return ((await res.json()) as { weekly: { expenses: { youthTraining: number } } }).weekly.expenses.youthTraining;
  };

  it("rozpočet počítá U21 podle tréninků tohoto týdne od pondělí do pátku", async () => {
    // Pondělí, čtvrtek a středa místo úterý. Víkendový trénink je zdarma.
    await db.prepare("UPDATE teams SET training_plan = ? WHERE id = 'club'").bind(JSON.stringify({ 1: "technique", 2: "technique", 4: "tactics", 6: "conditioning" })).run();
    expect(await youthTraining()).toBe(3 * 400);
  });

  it("když se rozpis U21 nenačte, hráč odpoví a stránka Rozpočet se ukáže", async () => {
    const withoutSchedule = new Proxy(db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (sql.includes("AS club_training_type")) throw new Error("databáze neodpovídá");
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    await expect(loadU21TrainingWeek(withoutSchedule, "club-u21", MON)).rejects.toThrow("databáze neodpovídá");
    expect((await loadTrainings(withoutSchedule, "club-u21")).weekdays).toEqual([]);
    expect(await youthTraining(withoutSchedule)).toBe(0);
  });
});
