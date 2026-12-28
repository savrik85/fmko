/**
 * Odměny za umístění U21: procento z toho, co dospělá soutěž platí za stejné místo. Peníze jdou na účet
 * áčka z pokladny soutěže, v soutěži bez pokladny odnikud jako u dospělých.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import u21Router from "../routes/u21";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { readBalance, recordCompetitionEntry } from "../competition/ledger";
import { u21LeagueOf } from "../competition/rules";
import { applyU21PlaceRewards, u21SeasonReward, type U21PayoutInput } from "./u21-rewards";
import { runEndSeasonStep } from "./end-season";
import { buildTeamRecap } from "./season-recap";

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

const count = async (sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<{ n: number }>())!.n;
/** Kolik klub od začátku testu dostal, v pořadí tabulky. */
async function gains(): Promise<number[]> {
  const rows = await db.prepare("SELECT id, budget FROM teams WHERE team_type = 'senior' ORDER BY id").all<{ id: string; budget: number }>();
  return rows.results.map((r) => r.budget - START_BUDGET);
}

beforeEach(async () => {
  await db.batch(["competition_ledger", "competition_grants", "competition_proposals", "competition_rules", "competition_governance", "season_end_progress",
    "season_recap", "league_history", "manager_attr_log"].map((t) => db.prepare(`DELETE FROM ${t}`)));
  await clearDistrictDb(db);
  for (const club of CLUBS) await seedClub(db, { id: club, players: 0, budget: START_BUDGET, gameDate: DAY, ...(club === AI_CLUB ? { userId: "ai" } : {}) });
  await db.prepare("INSERT INTO leagues (id, season_id, district, name, league_type, parent_league_id) VALUES (?, 's-now', 'Prachatice U21', 'Liga U21', 'u21', ?)").bind(YOUTH, SENIOR).run();
  await db.batch(CLUBS.map((club) => db.prepare(
    "INSERT INTO teams (id, user_id, village_id, name, league_id, budget, game_date, team_type, parent_team_id) SELECT ?, user_id, village_id, name || ' U21', ?, 0, game_date, 'u21', id FROM teams WHERE id = ?",
  ).bind(`${club}-u21`, YOUTH, club)));
  await playTable(YOUTH, (club) => `${club}-u21`);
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
    // Peníze ano, body reputace ne: ty dává umístění áčka.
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

  it("přerušená výplata se po zopakování srovná s nepřerušenou, i když pokladna krátí", async () => {
    await openTreasury(25_494, { place_decay: 0.7 });
    let credits = 0;
    const failing = new Proxy(db, {
      get(target, key) {
        if (key !== "prepare") return Reflect.get(target, key, target);
        return (sql: string) => {
          if (sql.startsWith("UPDATE teams SET budget") && ++credits === 4) throw new Error("výpadek databáze");
          return target.prepare(sql);
        };
      },
    });
    await expect(applyU21PlaceRewards(failing, INPUT)).rejects.toThrow("výpadek databáze");
    expect((await gains()).filter((v) => v > 0)).toHaveLength(3);

    expect(await applyU21PlaceRewards(db, INPUT)).toBe(11);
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
    expect(await u21SeasonReward(db, "c04")).toEqual({ position: 4, amount: 7_680, minutesBonus: 0 });
    await openTreasury(500_000, { place_decay: 0.7 });
    expect(await u21SeasonReward(db, "c04")).toEqual({ position: 4, amount: 5_145, minutesBonus: 0 });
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
    expect(await load("c01")).toEqual({ status: 200, body: { seasonReward: { position: 1, amount: 15_000, minutesBonus: 0 } } });
    expect(await load("nikdo")).toEqual({ status: 200, body: { seasonReward: null } });
  });
});

describe("konec sezóny", () => {
  it("vyplatí nejdřív dospělé, potom U21 a teprve ze zbytku přebytek", async () => {
    await openTreasury(1_000_000, { place_decay: 0.7 });
    await db.prepare(
      "INSERT INTO competition_proposals (id, league_id, season_number, kind, gesce, title, payload, proposed_by_team_id, status, opened_game_date) VALUES ('p', ?, ?, 'grant', 'hospodarska', 'Přebytek', '{\"grantKind\":\"surplus\",\"amount\":50}', 'c01', 'passed', ?)",
    ).bind(SENIOR, SEASON, DAY).run();
    await playTable(SENIOR, (club) => club);

    for (let i = 0; i < 4 && (await count("SELECT COUNT(*) AS n FROM season_end_progress WHERE phase = 'rewards' AND status = 'done'")) === 0; i++) {
      expect((await runEndSeasonStep(db, undefined)).status).toBe("done");
    }
    const order = await db.prepare("SELECT type, COUNT(*) AS n, SUM(amount) AS total FROM competition_ledger WHERE type != 'subsidy' GROUP BY type ORDER BY MIN(rowid)").all<{ type: string; n: number; total: number }>();
    expect(order.results.slice(0, 2)).toEqual([
      { type: "place_reward", n: 14, total: -509_875 },
      { type: "u21_place_reward", n: 14, total: -50_988 },
    ]);
    // Přebytek se dělí z toho, co zbylo i po U21.
    expect(order.results[2]).toEqual({ type: "grant", n: 14, total: -14 * Math.floor((1_000_000 - 509_875 - 50_988) * 0.5 / 14) });
  });

  it("přehled sezóny nese místo U21 a odměnu za něj", async () => {
    await applyU21PlaceRewards(db, INPUT);
    await db.prepare("INSERT INTO league_history (id, league_id, season_number, final_standings) VALUES ('h', ?, ?, ?)")
      .bind(SENIOR, SEASON, JSON.stringify(CLUBS.map((club, i) => ({ pos: i + 1, teamId: club, teamName: club })))).run();
    await buildTeamRecap(db, "c03", SENIOR, SEASON);
    const recap = await db.prepare("SELECT data FROM season_recap WHERE team_id = 'c03'").first<{ data: string }>();
    expect(JSON.parse(recap!.data).u21).toEqual({ position: 3, totalTeams: 14, reward: 9_600, minutesBonus: 0 });

    await db.prepare("DELETE FROM teams WHERE id = 'c04-u21'").run().catch(async () => {
      await db.batch([db.prepare("DELETE FROM matches"), db.prepare("DELETE FROM teams WHERE id = 'c04-u21'")]);
    });
    await buildTeamRecap(db, "c04", SENIOR, SEASON);
    const without = await db.prepare("SELECT data FROM season_recap WHERE team_id = 'c04'").first<{ data: string }>();
    expect(JSON.parse(without!.data).u21).toBeNull();
  });
});
