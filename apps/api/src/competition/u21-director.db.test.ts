/**
 * Ředitel U21: šestá volená funkce ve vedení soutěže. Přibyla uprostřed rozehrané sezóny, proto se
 * poprvé volí až na začátku té další a do té doby ho zastupuje prezident. Návrhy v jeho odboru
 * mění peníze celé soutěže, takže je hlídá stejný strop rozpočtu jako ostatní.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import competitionRouter from "../routes/competition";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { DEFAULT_RULES, type CompetitionRules } from "./defaults";
import { recordCompetitionEntry } from "./ledger";
import { actsFor, openElections } from "./officials";
import { nextSeasonRules, validateProposal } from "./proposals";
import { applyGovernanceRollover } from "./rollover";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const LEAGUE = "l-Prachatice";
const DAY = "2027-01-13T04:00:00.000Z";
const CLUBS = Array.from({ length: 9 }, (_, i) => `c${i + 1}`);
const OTHER_ROLES = ["disciplinarni", "hospodarska", "integrita", "predseda", "rozhodcich"];

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  await db.batch(["competition_ledger", "competition_proposals", "competition_rules", "competition_governance", "competition_officials",
    "competition_elections", "competition_candidacies", "competition_election_ballots", "competition_sponsor_offers", "season_end_progress"]
    .map((table) => db.prepare(`DELETE FROM ${table}`)));
  await clearDistrictDb(db);
  for (const id of CLUBS) await seedClub(db, { id, players: 0, gameDate: DAY });
  await db.batch([
    db.prepare("INSERT INTO competition_governance (league_id, enabled, enabled_from_season) VALUES (?, 1, ?)").bind(LEAGUE, SEASON),
    db.prepare("INSERT INTO competition_rules (id, league_id, season_number) VALUES ('r', ?, ?)").bind(LEAGUE, SEASON),
  ]);
}, 60_000);

/** Volání rozhraní grémia pod přihlášeným uživatelem. */
const app = new Hono<{ Bindings: Bindings }>().route("/api", competitionRouter);
const call = async (path: string, userId: string, body?: unknown) => {
  const res = await app.request(path, {
    method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json", Authorization: "Bearer x" },
  }, { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId, teamId: null }) } } as unknown as Bindings);
  return { status: res.status, body: await res.json() as any };
};

const elections = async (season = SEASON) => (await db.prepare(
  "SELECT role, status FROM competition_elections WHERE league_id = ? AND season_number = ? ORDER BY role",
).bind(LEAGUE, season).all<{ role: string; status: string }>()).results;
const openRoles = async (season = SEASON) => (await elections(season)).filter((e) => e.status === "open").map((e) => e.role);
const elect = (role: string, teamId: string, status = "active") => db.prepare(
  "INSERT INTO competition_officials (id, league_id, role, team_id, season_number, status) VALUES (?, ?, ?, ?, ?, ?)",
).bind(`o-${role}-${teamId}`, LEAGUE, role, teamId, SEASON, status).run();

/** Rozpis soutěže: kolik má kol a kolik z nich už se hrálo. */
const rounds = (total: number, played: number) => db.batch(Array.from({ length: total }, (_, i) => db.prepare(
  "INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, ?, 'monday', ?, ?)",
).bind(`sc-${i}`, LEAGUE, SEASON, i + 1, `2027-01-04T17:00:${String(i).padStart(2, "0")}.000Z`, i < played ? "simulated" : "scheduled")));

describe("volba Ředitele U21", () => {
  it("okres, kterému v sezóně přibyl devátý trenér, ji vypíše hned na zasedání, dokud zbývá aspoň třetina kol", async () => {
    await rounds(26, 17);
    expect(await openElections(db, LEAGUE, SEASON, DAY)).toBe(6);
    expect(await openRoles()).toEqual([...OTHER_ROLES, "u21"]);
  });

  it("když zbývá míň než třetina kol, vypíšou se jen ostatní funkce", async () => {
    await rounds(26, 18);
    expect(await openElections(db, LEAGUE, SEASON, DAY)).toBe(5);
    expect(await openRoles()).toEqual(OTHER_ROLES);
    // Zasedání se vrací každou středu a nesmí ho vypsat ani napodruhé.
    expect(await openElections(db, LEAGUE, SEASON, "2027-01-20T04:00:00.000Z")).toBe(0);
    expect(await openRoles()).toEqual(OTHER_ROLES);
  });

  it("stránka ví, jestli se poprvé volí na nejbližším zasedání, nebo až v nové sezóně", async () => {
    const firstVote = async () => (await call("/api/teams/c3/competition", "u-c3")).body.roles.map((r: any) => r.firstVote);
    await rounds(26, 17);
    expect(await firstVote()).toEqual([null, null, null, null, null, "meeting"]);
    await db.prepare("UPDATE season_calendar SET status = 'simulated' WHERE game_week = 18").run();
    expect((await firstVote()).at(-1)).toBe("season");
    // Kde samospráva neběží, žádné zasedání nebude a prezident tam taky není.
    await db.prepare("UPDATE competition_governance SET enabled = 0").run();
    expect((await firstVote()).at(-1)).toBeNull();
    await db.prepare("UPDATE competition_governance SET enabled = 1").run();
    await openElections(db, LEAGUE, SEASON, DAY, { newSeason: true });
    expect((await firstVote()).at(-1)).toBeNull();
  });

  it("na začátku nové sezóny se vypíše i jeho", async () => {
    expect(await openElections(db, LEAGUE, SEASON, DAY, { newSeason: true })).toBe(6);
    expect(await openRoles()).toEqual([...OTHER_ROLES, "u21"]);
  });

  it("když se letos už jednou volil, vypíše zasedání i doplňovací volbu", async () => {
    await openElections(db, LEAGUE, SEASON, DAY, { newSeason: true });
    await db.prepare("UPDATE competition_elections SET status = 'failed', closed_game_date = ? WHERE role = 'u21'").bind(DAY).run();
    expect(await openElections(db, LEAGUE, SEASON, "2027-01-20T04:00:00.000Z")).toBe(1);
    expect(await openRoles()).toContain("u21");
  });

  it("okres s osmi trenéry ho nemá ani na začátku sezóny", async () => {
    await db.prepare("DELETE FROM managers WHERE team_id = 'c9'").run();
    await db.prepare("DELETE FROM teams WHERE id = 'c9'").run();
    await openElections(db, LEAGUE, SEASON, DAY, { newSeason: true });
    expect(await openRoles()).toEqual(["hospodarska", "predseda"]);
  });

  it("přechod do nové sezóny ho vypíše a dá o něm vědět všem trenérům", async () => {
    await applyGovernanceRollover(db, SEASON + 1, "2027-02-08T04:00:00.000Z");
    expect(await openRoles(SEASON + 1)).toEqual([...OTHER_ROLES, "u21"]);
    const sms = await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE body LIKE '%Začaly volby%Ředitel U21%'").first<{ n: number }>();
    expect(sms?.n).toBe(9);
  });
});

describe("ruční zapnutí grémia ve správě hry", () => {
  const enable = async () => {
    await db.batch([
      db.prepare("DELETE FROM competition_governance"), db.prepare("DELETE FROM competition_rules"),
      db.prepare("UPDATE users SET is_admin = 1 WHERE id = 'u-c1'"),
    ]);
    return (await call(`/api/admin/competition/${LEAGUE}/enable`, "u-c1", {})).status;
  };

  it("před prvním kolem vypíše volbu i na Ředitele U21", async () => {
    expect(await enable()).toBe(200);
    expect(await openRoles()).toEqual([...OTHER_ROLES, "u21"]);
  });

  it("v rozehrané sezóně ho nechá na příští", async () => {
    await db.batch([
      db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('sc', ?, ?, 1, 'monday', '2027-01-04T17:00:00.000Z', 'simulated')").bind(LEAGUE, SEASON),
      db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, home_score, away_score, status) VALUES ('m', ?, 'sc', 1, 'c1', 'c2', 1, 0, 'simulated')").bind(LEAGUE),
    ]);
    expect(await enable()).toBe(200);
    expect(await openRoles()).toEqual(OTHER_ROLES);
  });
});

describe("kdo rozhoduje v odboru U21", () => {
  it("než se poprvé zvolí, rozhoduje prezident", async () => {
    await elect("predseda", "c1");
    expect(await actsFor(db, LEAGUE, "c1", "u21", SEASON)).toEqual({ ok: true, asPresident: true });
    expect(await actsFor(db, LEAGUE, "c2", "u21", SEASON)).toEqual({
      ok: false, asPresident: false, reason: "Funkce Ředitel U21 je neobsazená, zastupuje ji prezident soutěže.",
    });
  });

  it("zvolený ředitel rozhoduje sám a prezident už ne", async () => {
    await elect("predseda", "c1");
    await elect("u21", "c2");
    expect(await actsFor(db, LEAGUE, "c2", "u21", SEASON)).toEqual({ ok: true, asPresident: false });
    expect(await actsFor(db, LEAGUE, "c1", "u21", SEASON)).toEqual({ ok: false, asPresident: false, reason: "Tuhle pravomoc má Ředitel U21." });
  });
});

describe("návrhy v odboru U21", () => {
  const RULES = { ...DEFAULT_RULES } as CompetitionRules;
  /** Přebor se čtrnácti kluby a zadaným volným zůstatkem. */
  const check = (kind: string, value: number, balance: number) => validateProposal({
    db, leagueId: LEAGUE, level: "okresni_prebor", seasonNumber: SEASON, currentRules: RULES, balance, kind, value,
    treasuries: [{ name: "Přebor", level: "okresni_prebor", teams: 14, balance, governing: true }],
  });

  it("třicet procent projde jen s volnými penězi v pokladně", async () => {
    expect(await check("u21_reward_pct", 30, 0)).toEqual({ ok: false, error: expect.stringMatching(/^Návrh nelze podat, pokladně by chybělo/) });
    expect(await check("u21_reward_pct", 30, 200_000)).toMatchObject({
      ok: true, gesce: "u21", majority: 0.5, effectiveFromSeason: SEASON + 1,
      // Každé místo se zaokrouhluje zvlášť: 215 106 Kč při třiceti procentech proti dnešním 71 703 Kč.
      budgetNote: `Dopad na rozpočet soutěže: −${(143_403).toLocaleString("cs")} Kč za sezónu.`,
    });
  });

  it("nad třicet procent se nedostane ani plná pokladna, na nulu ano", async () => {
    expect(await check("u21_reward_pct", 31, 5_000_000)).toEqual({ ok: false, error: "Hodnota musí být mezi 0 a 30." });
    expect(await check("u21_reward_pct", 0, 0)).toMatchObject({ ok: true });
  });

  it("prémie za minuty mladých jde nejvýš na 60 000 Kč a musí na ni být", async () => {
    expect(await check("u21_minutes_pot", 60_000, 0)).toMatchObject({ ok: false });
    expect(await check("u21_minutes_pot", 60_000, 60_000)).toMatchObject({ ok: true, gesce: "u21", majority: 0.5, effectiveFromSeason: SEASON + 1 });
    expect(await check("u21_minutes_pot", 60_001, 5_000_000)).toMatchObject({ ok: false, error: expect.stringMatching(/^Hodnota musí být mezi/) });
  });

  it("klub ho podá na stránce grémia a schválený platí od další sezóny", async () => {
    await recordCompetitionEntry(db, { leagueId: LEAGUE, seasonNumber: SEASON, type: "subsidy", amount: 2_000_000, description: "dotace", gameDate: DAY, referenceId: "sub" });
    const { body: state } = await call("/api/teams/c3/competition", "u-c3");
    expect(state.roles.at(-1)).toMatchObject({ role: "u21", label: "Ředitel U21", labelAkuzativ: "ředitele U21", holder: null });
    expect(state.proposalKinds.filter((k: any) => k.gesce === "u21").map((k: any) => [k.kind, k.label, k.current, k.min, k.max, k.unit, k.nextSeason])).toEqual([
      ["u21_reward_pct", "Podíl odměn U21", 10, 0, 30, "pct", true],
      ["u21_minutes_pot", "Prémie za minuty mladých", 0, 0, 60_000, "czk", true],
    ]);

    expect(await call("/api/teams/c3/competition/proposals", "u-c3", { kind: "u21_reward_pct", value: 20 })).toMatchObject({ status: 200, body: { ok: true } });
    expect(await db.prepare("SELECT gesce, title, status, effective_from_season FROM competition_proposals").first())
      .toEqual({ gesce: "u21", title: "Podíl odměn U21: 10 % → 20 %", status: "open", effective_from_season: SEASON + 1 });

    await db.prepare("UPDATE competition_proposals SET status = 'passed', closed_at = '2027-01-13T03:00:00Z'").run();
    expect((await nextSeasonRules(db, LEAGUE, RULES, SEASON + 1)).u21_reward_pct).toBe(20);
  });
});
