/**
 * Odměny za umístění U21: procento z toho, co dospělá soutěž platí za stejné místo. Peníze jdou na účet
 * áčka z pokladny soutěže, v soutěži bez pokladny odnikud jako u dospělých. A prémie, o kterou se kluby
 * dělí podle minut hráčů do 18 let.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import competitionRouter from "../routes/competition";
import u21Router from "../routes/u21";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { removePlayer } from "../transfers/remove-player";
import { readBalance, recordCompetitionEntry } from "../competition/ledger";
import { u21LeagueOf } from "../competition/rules";
import { applyU21MinutesBonus, applyU21PlaceRewards, splitMinutesPot, u21SeasonReward, youngMinutes, type U21PayoutInput } from "./u21-rewards";
import { runEndSeasonStep } from "./end-season";
import { buildTeamRecap } from "./season-recap";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const SENIOR = "l-Prachatice";
const YOUTH = "l-u21";
const DAY = "2027-02-05T04:00:00.000Z";
/** Pořadí v tabulce U21 je pořadí v tomhle seznamu, pátý klub nemá trenéra. */
const CLUBS = Array.from({ length: 14 }, (_, i) => `c${String(i + 1).padStart(2, "0")}`);
const AI_CLUB = "c05";
const START_BUDGET = 40_000;
const INPUT: U21PayoutInput = { leagueId: SENIOR, u21LeagueId: YOUTH, level: "okresni_prebor", seasonNumber: SEASON, gameDate: DAY };

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

/** Odehraná soutěž, ve které první porazí posledního nejvíc, druhý předposledního o gól míň… */
async function playTable(leagueId: string, teamOf: (club: string) => string): Promise<void> {
  const calendarId = `sc-${leagueId}`;
  await db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, 1, 'thursday', '2027-02-04T16:00:00.000Z', 'simulated')")
    .bind(calendarId, leagueId, SEASON).run();
  await db.batch(CLUBS.slice(0, 7).map((club, i) => db.prepare(
    "INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, home_score, away_score, status) VALUES (?, ?, ?, 1, ?, ?, ?, 0, 'simulated')",
  ).bind(`m-${leagueId}-${i}`, leagueId, calendarId, teamOf(club), teamOf(CLUBS[13 - i]), 7 - i)));
}

/** Otevřená pokladna soutěže se sazebníkem a zůstatkem. */
async function openTreasury(balance: number, rules: Record<string, number> = {}): Promise<void> {
  await db.prepare("INSERT INTO competition_governance (league_id, enabled, enabled_from_season) VALUES (?, 1, ?)").bind(SENIOR, SEASON).run();
  const fields = Object.keys(rules);
  await db.prepare(`INSERT INTO competition_rules (id, league_id, season_number${fields.map((f) => `, ${f}`).join("")}) VALUES ('r', ?, ?${fields.map(() => ", ?").join("")})`)
    .bind(SENIOR, SEASON, ...fields.map((f) => rules[f])).run();
  await recordCompetitionEntry(db, { leagueId: SENIOR, seasonNumber: SEASON, type: "subsidy", amount: balance, description: "dotace", gameDate: DAY, referenceId: "sub" });
}

let playerSeq = 0;
/** Hráč daného věku odehraje za U21 klubu minuty v jednom zápase kola. Vrací jeho id. */
async function playMinutes(club: string, age: number, minutes: number, matchId?: string): Promise<string> {
  const id = `young-${++playerSeq}`;
  const place = CLUBS.indexOf(club);
  await db.batch([
    db.prepare(`INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar)
      VALUES (?, ?, 'Jan', ?, ?, 'MID', 30, '{}', '{}', '{}', '{}', '{}')`).bind(id, `${club}-u21`, id, age),
    db.prepare("INSERT INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, ?, ?, ?, ?)")
      .bind(`mps-${id}`, matchId ?? `m-${YOUTH}-${Math.min(place, 13 - place)}`, id, `${club}-u21`, minutes),
  ]);
  return id;
}

/** Hraje se letos v U21 o postup a odměny? */
const setStakes = (on: boolean) => db.prepare("UPDATE seasons SET u21_stakes = ? WHERE number = ?").bind(on ? 1 : 0, SEASON).run();

const count = async (sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<{ n: number }>())!.n;
/** Kolik klub od začátku testu dostal, v pořadí tabulky. */
async function gains(): Promise<number[]> {
  const rows = await db.prepare("SELECT id, budget FROM teams WHERE team_type = 'senior' ORDER BY id").all<{ id: string; budget: number }>();
  return rows.results.map((r) => r.budget - START_BUDGET);
}

beforeEach(async () => {
  await db.batch(["competition_ledger", "competition_grants", "competition_proposals", "competition_rules", "competition_governance", "season_end_progress",
    "season_recap", "league_history"].map((t) => db.prepare(`DELETE FROM ${t}`)));
  await clearDistrictDb(db);
  for (const club of CLUBS) await seedClub(db, { id: club, players: 0, budget: START_BUDGET, gameDate: DAY, ...(club === AI_CLUB ? { userId: "ai" } : {}) });
  await db.prepare("INSERT INTO leagues (id, season_id, district, name, league_type, parent_league_id) VALUES (?, 's-now', 'Prachatice U21', 'Liga U21', 'u21', ?)").bind(YOUTH, SENIOR).run();
  await db.batch(CLUBS.map((club) => db.prepare(
    "INSERT INTO teams (id, user_id, village_id, name, league_id, budget, game_date, team_type, parent_team_id) SELECT ?, user_id, village_id, name || ' U21', ?, 0, game_date, 'u21', id FROM teams WHERE id = ?",
  ).bind(`${club}-u21`, YOUTH, club)));
  await playTable(YOUTH, (club) => `${club}-u21`);
  await setStakes(true);
}, 60_000);

describe("applyU21PlaceRewards", () => {
  it("soutěž bez pokladny dá každému klubu desetinu dospělé odměny za stejné místo, i klubu bez trenéra", async () => {
    const reputation = await db.prepare("SELECT id, reputation FROM teams ORDER BY id").all();
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(14);

    const paid = await gains();
    expect(paid.slice(0, 3)).toEqual([15_000, 12_000, 9_600]);
    expect(paid[CLUBS.indexOf(AI_CLUB)]).toBe(6_144);
    expect(paid[13]).toBe(825);
    expect(paid.reduce((s, v) => s + v, 0)).toBe(71_703);
    expect(await count("SELECT COUNT(*) AS n FROM teams WHERE team_type = 'u21' AND budget != 0")).toBe(0);
    expect(await db.prepare("SELECT type, amount, description, game_date FROM transactions WHERE reference_id = 'season-91-u21rwd-c04'").first())
      .toEqual({ type: "season_reward", amount: 7_680, description: "Odměna U21 za 91. sezónu (4. místo)", game_date: DAY });
    // Jen peníze, reputaci U21 za místo přidává u21-reputation.ts.
    expect(await db.prepare("SELECT id, reputation FROM teams ORDER BY id").all().then((r) => r.results)).toEqual(reputation.results);
    expect(await count("SELECT COUNT(*) AS n FROM manager_attr_log")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM competition_ledger")).toBe(0);
  });

  it("otevřená pokladna platí podle svého sazebníku a každou odměnu má v knize", async () => {
    await openTreasury(500_000, { place_decay: 0.7 });
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(14);

    const paid = await gains();
    expect(paid.slice(0, 3)).toEqual([15_000, 10_500, 7_350]);
    expect(paid[13]).toBe(600);
    expect(await readBalance(db, SENIOR)).toBe(500_000 - 50_988);
    expect(await db.prepare("SELECT balance_cache FROM competition_governance").first()).toEqual({ balance_cache: 500_000 - 50_988 });
    expect(await db.prepare("SELECT league_id, season_number, type, amount, description, team_id FROM competition_ledger WHERE reference_id = 'u21rwd-91-c02'").first())
      .toEqual({ league_id: SENIOR, season_number: SEASON, type: "u21_place_reward", amount: -10_500, description: "Odměna U21 za 2. místo", team_id: "c02" });
  });

  it("nesplacenou půjčku od soutěže odměna U21 nesráží", async () => {
    await openTreasury(500_000);
    await db.prepare("INSERT INTO competition_grants (id, league_id, season_number, team_id, kind, amount, game_date) VALUES ('g', ?, ?, 'c01', 'loan', 8000, ?)").bind(SENIOR, SEASON, DAY).run();
    await applyU21PlaceRewards(db, INPUT);
    expect((await gains())[0]).toBe(15_000);
    expect(await count("SELECT COUNT(*) AS n FROM competition_grants WHERE repaid = 0")).toBe(1);
  });

  it("při nule procent se nevyplatí nic", async () => {
    await openTreasury(500_000, { u21_reward_pct: 0 });
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM transactions")).toBe(0);
    expect(await readBalance(db, SENIOR)).toBe(500_000);
  });

  it("když pokladna nestačí, zkrátí se všem stejně a do mínusu nejde", async () => {
    await openTreasury(25_494, { place_decay: 0.7 });
    await applyU21PlaceRewards(db, INPUT);

    const paid = await gains();
    expect(paid.slice(0, 3)).toEqual([7_500, 5_200, 3_600]);
    expect(await readBalance(db, SENIOR)).toBe(25_494 - paid.reduce((s, v) => s + v, 0));
    expect(await readBalance(db, SENIOR)).toBeGreaterThanOrEqual(0);
    expect(await db.prepare("SELECT description FROM transactions WHERE reference_id = 'season-91-u21rwd-c01'").first())
      .toEqual({ description: "Odměna U21 za 91. sezónu (1. místo), kráceno na 50 %" });
  });

  it.each([
    ["pohyb na účtu klubu", "transactions", "season-91-u21rwd-c04"],
    ["výdaj v knize soutěže", "competition_ledger", "u21rwd-91-c04"],
  ])("když se nepodaří zapsat %s, nedostane nikdo nic a zopakování vyplatí každého jednou, i když pokladna krátí", async (_what, table, reference) => {
    await openTreasury(25_494, { place_decay: 0.7 });
    await db.prepare(`CREATE TRIGGER broken_write BEFORE INSERT ON ${table} WHEN NEW.reference_id = '${reference}' BEGIN SELECT RAISE(ABORT, 'výpadek databáze'); END`).run();
    try {
      await expect(applyU21PlaceRewards(db, INPUT)).rejects.toThrow("výpadek databáze");
    } finally {
      await db.prepare("DROP TRIGGER broken_write").run();
    }
    expect(await gains()).toEqual(CLUBS.map(() => 0));
    expect(await readBalance(db, SENIOR)).toBe(25_494);

    expect(await applyU21PlaceRewards(db, INPUT)).toBe(14);
    const paid = await gains();
    expect(paid.slice(0, 5)).toEqual([7_500, 5_200, 3_600, 2_500, 1_800]);
    expect(await readBalance(db, SENIOR)).toBe(25_494 - paid.reduce((s, v) => s + v, 0));

    // Další běh už nikomu nic nepřidá.
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(0);
    expect(await gains()).toEqual(paid);
  });

  it("klubu, který peníze dostal a do knihy se to zapsat nestihlo, se zápis doplní", async () => {
    await openTreasury(500_000, { place_decay: 0.7 });
    await applyU21PlaceRewards(db, INPUT);
    await db.prepare("DELETE FROM competition_ledger WHERE reference_id = 'u21rwd-91-c03'").run();
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(0);
    expect(await readBalance(db, SENIOR)).toBe(500_000 - 50_988);
  });

  it("soutěž U21, která letos nehrála, odměny nedává", async () => {
    await db.prepare("DELETE FROM matches").run();
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM transactions")).toBe(0);
  });
});

describe("splitMinutesPot", () => {
  it("rozdělí prémii podle podílu minut", () => {
    const even = splitMinutesPot(28_000, new Map(CLUBS.map((club) => [club, 900])));
    expect([...even.values()]).toEqual(CLUBS.map(() => 2_000));
    // Průměr ligy je 2 600 minut, první klub má polovinu.
    const half = splitMinutesPot(28_000, new Map(CLUBS.map((club, i) => [club, i === 0 ? 1_300 : 2_700])));
    expect(half.get("c01")).toBe(1_000);
  });

  it("součet nikdy nepřekročí prémii a bez minut se nedělí nic", () => {
    const uneven = splitMinutesPot(10_000, new Map([["a", 1], ["b", 1], ["c", 1]]));
    expect([...uneven.values()]).toEqual([3_333, 3_333, 3_333]);
    expect(splitMinutesPot(10_000, new Map([["a", 0], ["b", 0]])).size).toBe(0);
    expect(splitMinutesPot(10_000, new Map()).size).toBe(0);
    expect(splitMinutesPot(0, new Map([["a", 90]])).size).toBe(0);
  });
});

describe("youngMinutes", () => {
  it("sčítá minuty hráčů do 18 let klubu, za jehož U21 je odehráli", async () => {
    await playMinutes("c01", 18, 90);
    await playMinutes("c01", 16, 45);
    await playMinutes("c01", 19, 90);
    await playMinutes("c02", 21, 90);
    const moved = await playMinutes("c03", 17, 70);
    await db.prepare("UPDATE players SET team_id = 'c09' WHERE id = ?").bind(moved).run();
    expect([...await youngMinutes(db, YOUTH, SEASON)].sort()).toEqual([["c01", 135], ["c03", 70]]);
  });

  it("počítá i hráče, kterého klub mezitím propustil", async () => {
    const [young, old] = [await playMinutes("c01", 17, 900), await playMinutes("c01", 20, 90)];
    for (const id of [young, old]) expect(await removePlayer(db, id, "released", { toFreeAgent: true })).toMatchObject({ ok: true });
    expect(await count("SELECT COUNT(*) AS n FROM players WHERE id IN (?, ?)", young, old)).toBe(0);
    expect(await youngMinutes(db, YOUTH, SEASON)).toEqual(new Map([["c01", 900]]));
  });

  it("nepočítá minulou sezónu ani jiné soutěže", async () => {
    await playTable(SENIOR, (club) => club);
    await db.batch([
      db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('sc-old', ?, ?, 1, 'thursday', '2026-07-02T16:00:00.000Z', 'simulated')").bind(YOUTH, SEASON - 1),
      db.prepare("INSERT INTO matches (id, league_id, calendar_id, home_team_id, away_team_id, home_score, away_score, status) VALUES ('m-old', ?, 'sc-old', 'c01-u21', 'c02-u21', 1, 0, 'simulated')").bind(YOUTH),
    ]);
    await playMinutes("c01", 17, 90, "m-old");
    await playMinutes("c01", 17, 90, `m-${SENIOR}-0`);
    expect(await youngMinutes(db, YOUTH, SEASON)).toEqual(new Map());
  });

  it("rozhoduje věk v sezóně, i když hráč mezitím zestárl v jiné soutěži, která už končí", async () => {
    await seedClub(db, { id: "far", district: "Strakonice", players: 0, gameDate: DAY });
    const sold = await playMinutes("c01", 18, 90);
    await db.batch([
      db.prepare("UPDATE players SET team_id = 'far', age = 19 WHERE id = ?").bind(sold),
      db.prepare("INSERT INTO season_end_progress (league_id, season_number, phase, status) VALUES ('l-Strakonice', ?, 'departures', 'done')").bind(SEASON),
    ]);
    expect(await youngMinutes(db, YOUTH, SEASON)).toEqual(new Map([["c01", 90]]));
  });
});

describe("applyU21MinutesBonus", () => {
  it("odhlasovanou prémii rozdělí klubům z pokladny a podruhé nic nepřidá", async () => {
    await openTreasury(500_000, { u21_minutes_pot: 30_000 });
    await playMinutes("c04", 17, 60);
    await playMinutes(AI_CLUB, 18, 30);
    expect(await applyU21MinutesBonus(db, INPUT)).toBe(2);

    const paid = await gains();
    expect([paid[3], paid[4]]).toEqual([20_000, 10_000]);
    expect(await readBalance(db, SENIOR)).toBe(470_000);
    expect(await db.prepare("SELECT type, amount, description FROM transactions WHERE reference_id = 'season-91-u21min-c04'").first())
      .toEqual({ type: "season_reward", amount: 20_000, description: "Prémie U21 za minuty hráčů do 18 let" });
    expect(await db.prepare("SELECT type, amount, description, team_id FROM competition_ledger WHERE reference_id = 'u21min-91-c04'").first())
      .toEqual({ type: "u21_minutes_bonus", amount: -20_000, description: "Prémie U21 za minuty hráčů do 18 let", team_id: "c04" });

    expect(await applyU21MinutesBonus(db, INPUT)).toBe(0);
    expect(await gains()).toEqual(paid);
    expect(await readBalance(db, SENIOR)).toBe(470_000);
  });

  it("bez odhlasované prémie nebo bez mladých na hřišti se nevyplatí nic", async () => {
    await playMinutes("c04", 17, 60);
    expect(await applyU21MinutesBonus(db, INPUT)).toBe(0);
    await openTreasury(500_000);
    expect(await applyU21MinutesBonus(db, INPUT)).toBe(0);
    await db.batch([db.prepare("UPDATE competition_rules SET u21_minutes_pot = 30000"), db.prepare("UPDATE players SET age = 20")]);
    expect(await applyU21MinutesBonus(db, INPUT)).toBe(0);
    expect(await readBalance(db, SENIOR)).toBe(500_000);
  });

  it("když po odměnách za umístění nezbývá dost, zkrátí se všem stejně", async () => {
    await openTreasury(50_988 + 15_000, { place_decay: 0.7, u21_minutes_pot: 30_000 });
    await playMinutes("c04", 17, 60);
    await playMinutes("c06", 17, 30);
    await applyU21PlaceRewards(db, INPUT);
    const before = await gains();
    await applyU21MinutesBonus(db, INPUT);
    const after = await gains();
    expect([after[3] - before[3], after[5] - before[5]]).toEqual([10_000, 5_000]);
    expect(await readBalance(db, SENIOR)).toBe(0);
  });
});

describe("u21LeagueOf", () => {
  it("najde soutěž U21 podle dospělé, jen když běží", async () => {
    expect(await u21LeagueOf(db, SENIOR)).toBe(YOUTH);
    expect(await u21LeagueOf(db, YOUTH)).toBeNull();
    await db.prepare("UPDATE leagues SET status = 'finished' WHERE id = ?").bind(YOUTH).run();
    expect(await u21LeagueOf(db, SENIOR)).toBeNull();
  });
});

describe("u21SeasonReward", () => {
  it("řekne místo a kolik za něj klub na konci sezóny dostane", async () => {
    expect(await u21SeasonReward(db, "c04")).toEqual({ position: 4, amount: 7_680, minutesBonus: null });
    await openTreasury(500_000, { place_decay: 0.7 });
    expect(await u21SeasonReward(db, "c04")).toEqual({ position: 4, amount: 5_145, minutesBonus: null });
  });

  it("odhlasovanou prémii za minuty přidá podle toho, co mladí zatím odehráli, i když odměny za místo nejsou", async () => {
    await openTreasury(500_000, { u21_reward_pct: 0, u21_minutes_pot: 30_000 });
    expect(await u21SeasonReward(db, "c04")).toEqual({ position: 4, amount: 0, minutesBonus: 0 });
    await playMinutes("c04", 17, 60);
    await playMinutes("c06", 17, 30);
    expect(await u21SeasonReward(db, "c04")).toEqual({ position: 4, amount: 0, minutesBonus: 20_000 });
  });

  it("mlčí, když není co slíbit: nulový podíl, U21 bez zápasu nebo klub bez U21", async () => {
    await openTreasury(500_000, { u21_reward_pct: 0 });
    expect(await u21SeasonReward(db, "c04")).toBeNull();
    await db.batch([db.prepare("UPDATE competition_rules SET u21_reward_pct = 10"), db.prepare("DELETE FROM matches")]);
    expect(await u21SeasonReward(db, "c04")).toBeNull();
    await db.prepare("DELETE FROM teams WHERE id = 'c04-u21'").run();
    expect(await u21SeasonReward(db, "c04")).toBeNull();
  });

  it("stránka U21 si ho načte zvlášť", async () => {
    const app = new Hono<{ Bindings: Bindings }>().route("/api", u21Router);
    const load = async (teamId: string) => {
      const res = await app.request(`/api/teams/${teamId}/u21/season-reward`, {}, { DB: db } as unknown as Bindings);
      return { status: res.status, body: await res.json() };
    };
    expect(await load("c01")).toEqual({ status: 200, body: { seasonReward: { position: 1, amount: 15_000, minutesBonus: null }, nextSeason: null } });
    expect(await load("nikdo")).toEqual({ status: 200, body: { seasonReward: null, nextSeason: null } });
    // Letos se o nic nehraje, od příští sezóny ano. Postupovat není kam, okres má jedinou soutěž.
    await setStakes(false);
    expect(await load("c01")).toEqual({ status: 200, body: { seasonReward: null, nextSeason: { movement: false } } });
  });
});

describe("sezóna, ve které se o U21 ještě nehraje", () => {
  const app = new Hono<{ Bindings: Bindings }>().route("/api", competitionRouter);
  const load = async (path: string) => await (await app.request(`/api${path}`, {}, { DB: db } as unknown as Bindings)).json() as {
    u21Stakes: boolean; freeBalance: number; outstanding: { u21Placement: number; u21Minutes: number }; rules: Record<string, number>;
  };

  it("nevyplatí odměny ani prémii, s pokladnou ani bez ní, a stránce nic neslíbí", async () => {
    await setStakes(false);
    await playMinutes("c04", 17, 60);
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(0);
    expect(await u21SeasonReward(db, "c04")).toBeNull();

    await openTreasury(500_000, { u21_minutes_pot: 30_000 });
    expect(await applyU21PlaceRewards(db, INPUT)).toBe(0);
    expect(await applyU21MinutesBonus(db, INPUT)).toBe(0);
    expect(await u21SeasonReward(db, "c04")).toBeNull();
    expect(await gains()).toEqual(CLUBS.map(() => 0));
    expect(await readBalance(db, SENIOR)).toBe(500_000);
  });

  it("peníze pro U21 nejsou v závazcích pokladny, ale sazby zůstanou vidět, ať o nich jde hlasovat", async () => {
    await openTreasury(3_000_000, { u21_minutes_pot: 30_000 });
    const [played, grants] = [await load(`/competition/${SENIOR}`), await load("/teams/c01/competition/grants")];
    expect(played).toMatchObject({ u21Stakes: true, outstanding: { u21Placement: 71_703, u21Minutes: 30_000 } });

    await setStakes(false);
    const idle = await load(`/competition/${SENIOR}`);
    expect(idle).toMatchObject({ u21Stakes: false, outstanding: { u21Placement: 0, u21Minutes: 0 }, rules: { u21_reward_pct: 10, u21_minutes_pot: 30_000 } });
    expect(idle.freeBalance - played.freeBalance).toBe(71_703 + 30_000);
    expect((await load("/teams/c01/competition/grants")).freeBalance - grants.freeBalance).toBe(71_703 + 30_000);
  });

  it("konec sezóny dá U21 body reputace za místo, peníze ne", async () => {
    await setStakes(false);
    await openTreasury(1_000_000, { place_decay: 0.7, u21_minutes_pot: 20_000 });
    await playMinutes("c01", 17, 90);
    await playTable(SENIOR, (club) => club);
    await db.prepare("UPDATE teams SET reputation = 45 WHERE team_type = 'u21'").run();
    for (let i = 0; i < 4 && (await count("SELECT COUNT(*) AS n FROM season_end_progress WHERE phase = 'rewards' AND status = 'done'")) === 0; i++) {
      expect((await runEndSeasonStep(db, undefined)).status).toBe("done");
    }
    const types = await db.prepare("SELECT DISTINCT type FROM competition_ledger ORDER BY type").all<{ type: string }>();
    expect(types.results.map((r) => r.type)).toEqual(["place_reward", "subsidy"]);
    expect(await count("SELECT reputation AS n FROM teams WHERE id = 'c01-u21'")).toBe(50);
  });
});

describe("kalkulačka dopadu návrhu", () => {
  /** Co by návrh udělal s rozpočtem čtvrtého klubu tabulky U21. */
  const impact = async (kind: string, value: number) => {
    const app = new Hono<{ Bindings: Bindings }>().route("/api", competitionRouter);
    const res = await app.request(`/api/teams/c04/competition/impact?kind=${kind}&value=${value}`, { headers: { Authorization: "Bearer x" } },
      { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId: "u-c04", teamId: null }) } } as unknown as Bindings);
    return await res.json() as { u21Played: number; delta: Record<string, number> };
  };

  it("bere místo U21 v její tabulce a podíl minut, které klub dal mladým", async () => {
    await openTreasury(500_000);
    await playMinutes("c04", 17, 90);
    await playMinutes("c01", 18, 270);
    expect(await impact("u21_reward_pct", 20)).toMatchObject({ u21Played: 1, delta: { matchBonus: 0, placeReward: 0, entryFee: 0, u21Reward: 7_680, net: 7_680 } });
    expect((await impact("u21_minutes_pot", 40_000)).delta).toMatchObject({ u21Reward: 10_000, net: 10_000 });
    expect((await impact("place_top", 75_000)).delta).toMatchObject({ u21Reward: -3_840 });
  });

  it("než U21 začne hrát, počítá s průměrným klubem", async () => {
    await openTreasury(500_000);
    await db.prepare("DELETE FROM matches").run();
    // Sedmé místo ze čtrnácti: 150 000 × 0,8^6 = 39 322, desetina 3 932.
    expect(await impact("u21_reward_pct", 20)).toMatchObject({ u21Played: 0, delta: { u21Reward: 3_932 } });
    expect((await impact("u21_minutes_pot", 28_000)).delta).toMatchObject({ u21Reward: 2_000 });
  });
});

describe("konec sezóny", () => {
  it("vyplatí nejdřív dospělé, potom U21, prémii za minuty a teprve ze zbytku přebytek", async () => {
    await openTreasury(1_000_000, { place_decay: 0.7, u21_minutes_pot: 20_000 });
    await playMinutes("c01", 17, 90);
    await db.prepare(
      "INSERT INTO competition_proposals (id, league_id, season_number, kind, gesce, title, payload, proposed_by_team_id, status, opened_game_date) VALUES ('p', ?, ?, 'grant', 'hospodarska', 'Přebytek', '{\"grantKind\":\"surplus\",\"amount\":50}', 'c01', 'passed', ?)",
    ).bind(SENIOR, SEASON, DAY).run();
    await playTable(SENIOR, (club) => club);

    for (let i = 0; i < 4 && (await count("SELECT COUNT(*) AS n FROM season_end_progress WHERE phase = 'rewards' AND status = 'done'")) === 0; i++) {
      expect((await runEndSeasonStep(db, undefined)).status).toBe("done");
    }
    const order = await db.prepare("SELECT type, COUNT(*) AS n, SUM(amount) AS total FROM competition_ledger WHERE type != 'subsidy' GROUP BY type ORDER BY MIN(rowid)").all<{ type: string; n: number; total: number }>();
    expect(order.results.slice(0, 3)).toEqual([
      { type: "place_reward", n: 14, total: -509_875 },
      { type: "u21_place_reward", n: 14, total: -50_988 },
      { type: "u21_minutes_bonus", n: 1, total: -20_000 },
    ]);
    // Přebytek se dělí z toho, co zbylo i po U21.
    expect(order.results[3]).toEqual({ type: "grant", n: 14, total: -14 * Math.floor((1_000_000 - 509_875 - 50_988 - 20_000) * 0.5 / 14) });
  });

  it("přidá U21 reputaci za místo a za kluka, který se prosadil až v posledním týdnu", async () => {
    await playTable(SENIOR, (club) => club);
    await db.prepare("UPDATE teams SET reputation = 45 WHERE team_type = 'u21'").run();
    // Loni pět zápasů za U21, letos pět za áčko.
    const boy = await playMinutes("c01", 20, 1);
    for (const [team, season, league] of [["c01-u21", SEASON - 1, YOUTH], ["c01", SEASON, SENIOR]] as const) {
      await db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, 2, 'thursday', ?, 'simulated')")
        .bind(`extra-${team}`, league, season, `${season === SEASON ? "2027-02-04" : "2026-09-01"}T16:00:00.000Z`).run();
      for (let i = 0; i < 5; i++) await db.batch([
        db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, home_score, away_score, status) VALUES (?, ?, ?, 2, ?, ?, 0, 0, 'simulated')")
          .bind(`${team}-${i}`, league, `extra-${team}`, team, team.replace("c01", "c14")),
        db.prepare("INSERT INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, ?, ?, ?, 90)").bind(`${team}-${i}`, `${team}-${i}`, boy, team),
      ]);
    }
    for (let i = 0; i < 4 && (await count("SELECT COUNT(*) AS n FROM season_end_progress WHERE phase = 'rewards' AND status = 'done'")) === 0; i++) {
      expect((await runEndSeasonStep(db, undefined)).status).toBe("done");
    }
    const log = await db.prepare("SELECT team_id, delta, source FROM reputation_log WHERE team_id IN ('c01-u21', 'c14-u21') ORDER BY id").all();
    expect(log.results).toEqual([
      { team_id: "c01-u21", delta: 2, source: "u21_graduate" },
      { team_id: "c01-u21", delta: 5, source: "season_position" },
      { team_id: "c14-u21", delta: -5, source: "season_position" },
    ]);
    expect(await count("SELECT reputation AS n FROM teams WHERE id = 'c01-u21'")).toBe(52);
  });

  it("přehled sezóny nese místo U21, odměnu za něj i prémii za minuty", async () => {
    await openTreasury(500_000, { u21_minutes_pot: 30_000 });
    await playMinutes("c03", 17, 90);
    await applyU21PlaceRewards(db, INPUT);
    await applyU21MinutesBonus(db, INPUT);
    await db.prepare("INSERT INTO league_history (id, league_id, season_number, final_standings) VALUES ('h', ?, ?, ?)")
      .bind(SENIOR, SEASON, JSON.stringify(CLUBS.map((club, i) => ({ pos: i + 1, teamId: club, teamName: club })))).run();
    await buildTeamRecap(db, "c03", SENIOR, SEASON);
    const recap = await db.prepare("SELECT data FROM season_recap WHERE team_id = 'c03'").first<{ data: string }>();
    expect(JSON.parse(recap!.data).u21).toEqual({ position: 3, totalTeams: 14, reward: 9_600, minutesBonus: 30_000 });

    await db.prepare("DELETE FROM teams WHERE id = 'c04-u21'").run().catch(async () => {
      await db.batch([db.prepare("DELETE FROM matches"), db.prepare("DELETE FROM teams WHERE id = 'c04-u21'")]);
    });
    await buildTeamRecap(db, "c04", SENIOR, SEASON);
    const without = await db.prepare("SELECT data FROM season_recap WHERE team_id = 'c04'").first<{ data: string }>();
    expect(JSON.parse(without!.data).u21).toBeNull();
  });
});
