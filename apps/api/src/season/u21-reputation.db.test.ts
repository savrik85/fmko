/**
 * Vlastní reputace U21 nad skutečnou databází: co ji zvedá a sráží, komu pomáhá a jak začala.
 * Kluby mají v lize U21 i ve své soutěži zápasy s výsledkem a minutami, reputace áčka se nesmí hnout.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAcademyView, poachAction } from "../academy/service";
import { createRng } from "../generators/rng";
import type { Bindings } from "../index";
import { backfillU21ForLeague } from "../league/u21-generator";
import { finishMatchAftermath, type AftermathMatch } from "../multiplayer/match-aftermath-finish";
import u21Router from "../routes/u21";
import { createDistrictDb, clearDistrictDb, seedClub, seedMatch, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { signFreeAgent } from "../services/transfer-actions";
import { estimateWillingness, signAiNegotiation } from "../transfers/ai-negotiation";
import { computeInterestForOffer } from "../transfers/player-interest";
import type { AgencyDecision } from "../transfers/player-agency";
import type { VirtualPlayerData } from "../transfers/virtual-purchase";
import { applyStreakReputation } from "./reputation-sources";
import { processTeamDay } from "./team-day";
import { applyGraduateReputation, applyU21MatchReputation, applyU21SeasonReputation, loadU21Reputations, startU21Reputation } from "./u21-reputation";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const SENIOR = "l-Prachatice";
const YOUTH = "l-Prachatice-u21";
const TODAY = "2027-01-18T04:00:00.000Z";

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx?.dispose(); });

interface LogRow { team_id: string; delta: number; raw_delta: number; new_value: number; source: string; description: string; reference_id: string }
const reputation = async (teamId: string) => (await db.prepare("SELECT reputation FROM teams WHERE id = ?").bind(teamId).first<{ reputation: number }>())!.reputation;
const reputationLog = async (teamId: string) => (await db.prepare("SELECT * FROM reputation_log WHERE team_id = ? ORDER BY id").bind(teamId).all<LogRow>()).results;
const setReputation = (teamId: string, value: number) => db.prepare("UPDATE teams SET reputation = ? WHERE id = ?").bind(value, teamId).run();

const day = (n: number) => new Date(Date.UTC(2026, 9, 1 + n)).toISOString().slice(0, 10);
let matchSeq = 0;
/** Odehraný zápas `n`-tého dne sezóny. `minutes` jsou hráči, kteří nastoupili, a kolik odehráli za domácí. */
async function played(
  n: number, home: string, away: string, score: [number, number] = [1, 0], minutes: Record<string, number> = {}, season = SEASON,
): Promise<string> {
  const id = `m${++matchSeq}`;
  await seedMatch(db, { id, day: day(n), home, away, leagueId: home.endsWith("-u21") ? YOUTH : SENIOR, status: "simulated" });
  await db.batch([
    db.prepare("UPDATE matches SET home_score = ?, away_score = ?, simulated_at = ? WHERE id = ?").bind(...score, `${day(n)}T17:05:00.000Z`, id),
    db.prepare("UPDATE season_calendar SET season_number = ? WHERE id = ?").bind(season, `cal-${id}`),
    ...Object.entries(minutes).map(([playerId, min]) => db.prepare(
      "INSERT INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, ?, ?, ?, ?)",
    ).bind(`${id}-${playerId}`, id, playerId, home, min)),
  ]);
  return id;
}

beforeEach(async () => {
  await seedClub(db, { id: "club", players: 2 });
  await seedClub(db, { id: "rival", userId: "ai", players: 2 });
  for (const id of ["club", "rival"]) {
    await seedU21Team(db, id, { players: 5 });
    await setReputation(`${id}-u21`, 45);
  }
});
afterEach(async () => {
  await db.batch([db.prepare("DELETE FROM match_player_stats"), db.prepare("DELETE FROM club_events")]);
  await clearDistrictDb(db);
});

describe("co reputaci U21 zvedá a sráží", () => {
  it("páté vítězství v řadě +2 a pátá prohra −2, jednou a bez zprávy fanouškům", async () => {
    for (let i = 0; i < 4; i++) await played(i, "club-u21", "rival-u21");
    await applyU21MatchReputation(db, "club-u21", "rival-u21");
    expect([await reputation("club-u21"), await reputation("rival-u21")]).toEqual([45, 45]);

    await played(4, "club-u21", "rival-u21");
    await applyU21MatchReputation(db, "club-u21", "rival-u21");
    await applyU21MatchReputation(db, "club-u21", "rival-u21");
    expect([await reputation("club-u21"), await reputation("rival-u21")]).toEqual([47, 43]);
    expect(await reputationLog("club-u21")).toMatchObject([{ delta: 2, source: "streak_win", reference_id: `rep-streak-w5-club-u21-s${SEASON}` }]);
    expect(await reputationLog("rival-u21")).toMatchObject([{ delta: -2, source: "streak_loss", reference_id: `rep-streak-l5-rival-u21-s${SEASON}` }]);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM club_events").first<{ n: number }>())!.n).toBe(0);
    expect([await reputation("club"), await reputation("rival")]).toEqual([50, 50]);
  });

  it("áčku o sérii dál píšou fanoušci", async () => {
    for (let i = 0; i < 5; i++) await played(i, "club", "rival");
    await applyStreakReputation(db, "club", SEASON, TODAY);
    await applyStreakReputation(db, "rival", SEASON, TODAY);
    expect((await db.prepare("SELECT team_id, kind FROM club_events ORDER BY team_id").all()).results)
      .toEqual([{ team_id: "club", kind: "serie_vyher" }, { team_id: "rival", kind: "serie_proher" }]);
  });

  /** Kluci odehrají `youth` zápasů za U21 od dne `from` a po nich `senior` zápasů za áčko. */
  async function career(ids: string[], from: number, youth: number, senior: number, minutes = 60, season = SEASON): Promise<void> {
    const everyone = Object.fromEntries(ids.map((id) => [id, minutes]));
    for (let i = 0; i < youth; i++) await played(from + i, "club-u21", "rival-u21", [0, 0], everyone, season);
    for (let i = 0; i < senior; i++) await played(from + youth + i, "club", "rival", [0, 0], everyone, season);
  }
  const graduates = () => applyGraduateReputation(db, "club-u21", SEASON, TODAY);

  it("kluk, který po pěti zápasech za U21 odehrál pátý za áčko, přidá 2 body jednou", async () => {
    await career(["club-y1"], 0, 5, 4);
    expect(await graduates()).toBe(0);
    await played(9, "club", "rival", [0, 0], { "club-y1": 45 });
    expect(await graduates()).toBe(1);
    expect(await graduates()).toBe(0);
    expect(await reputation("club-u21")).toBe(47);
    expect(await reputationLog("club-u21")).toMatchObject([{ delta: 2, source: "u21_graduate", description: "Z U21 do áčka: Petr Mladýclub1" }]);
    expect(await reputation("club")).toBe(50);
    expect(await reputationLog("club")).toEqual([]);
  });

  it.each([
    ["44 minut se nepočítá", async () => { await career(["club-y1"], 0, 5, 4); await played(9, "club", "rival", [0, 0], { "club-y1": 44 }); }],
    ["za U21 odehrál jen čtyři zápasy", () => career(["club-y1"], 0, 4, 6)],
    ["v áčku hrál dřív než v U21", async () => { await career(["club-y1"], 0, 0, 5); await career(["club-y1"], 5, 5, 5); }],
    ["je mu 23 let, v U21 byl na výjimku", async () => {
      await db.prepare("UPDATE players SET age = 23 WHERE id = 'club-y1'").run();
      await career(["club-y1"], 0, 5, 5);
    }],
    ["prosadil se už loni", async () => { await career(["club-y1"], 0, 5, 5, 60, SEASON - 1); await played(10, "club", "rival", [0, 0], { "club-y1": 90 }); }],
  ])("nic nepřidá, když %s", async (_, play) => {
    await play();
    expect(await graduates()).toBe(0);
    expect(await reputation("club-u21")).toBe(45);
  });

  it("za sezónu se počítají první tři, i když jeden z nich mezitím z klubu odejde", async () => {
    for (const [i, id] of ["club-y4", "club-y1", "club-y3"].entries()) await career([id], i * 10, 5, 5);
    expect(await graduates()).toBe(3);
    await db.prepare("DELETE FROM players WHERE id = 'club-y4'").run();
    await career(["club-y2"], 30, 5, 5);
    expect(await graduates()).toBe(0);
    expect((await reputationLog("club-u21")).map((r) => r.description.at(-1))).toEqual(["4", "1", "3"]);
    expect(await reputation("club-u21")).toBe(51);
  });

  it("konečné místo v lize U21 jednou, stejně jako u áčka, a liga bez zápasu nic", async () => {
    const clubs = ["club", ...Array.from({ length: 12 }, (_, i) => `x${String(i + 1).padStart(2, "0")}`), "rival"];
    for (const id of clubs.slice(1, 13)) {
      await seedClub(db, { id, userId: "ai", players: 0 });
      await seedU21Team(db, id);
      await setReputation(`${id}-u21`, 45);
    }
    const finish = () => applyU21SeasonReputation(db, YOUTH, SEASON, TODAY);
    expect(await finish()).toBe(0);
    // První porazí posledního nejvíc, druhý předposledního o gól míň…
    for (let i = 0; i < 7; i++) await played(0, `${clubs[i]}-u21`, `${clubs[13 - i]}-u21`, [7 - i, 0]);
    expect(await finish()).toBe(12);
    expect(await finish()).toBe(0);
    expect(await Promise.all(clubs.map((id) => reputation(`${id}-u21`)))).toEqual([50, 49, 49, 48, 47, 46, 45, 45, 44, 43, 42, 41, 41, 40]);
    expect(await reputationLog("club-u21")).toMatchObject([{ delta: 5, source: "season_position", description: `Konečné 1. místo v ${SEASON}. sezóně` }]);
    expect(await Promise.all(clubs.map(reputation))).toEqual(clubs.map(() => 50));
  });
});

describe("kdy se počítá", () => {
  const sources = async (teamId: string) => (await reputationLog(teamId)).map((r) => r.source);

  it("i po zápase, jehož následky se doplňují po výpadku", async () => {
    for (let i = 0; i < 4; i++) await played(i, "club-u21", "rival-u21");
    const id = await played(4, "club-u21", "rival-u21", [3, 0]);
    const match: AftermathMatch = {
      id, calendar_id: `cal-${id}`, league_id: YOUTH, home_team_id: "club-u21", away_team_id: "rival-u21", home_score: 3, away_score: 0,
      attendance: 20, weather: null, season_number: SEASON, home_type: "u21", simulated_at: `${day(4)}T17:05:00.000Z`, scheduled_at: `${day(4)}T16:00:00.000Z`, absences: null,
    };
    const idMaps = { home: new Map<number, string>(), away: new Map<number, string>() };
    expect((await finishMatchAftermath(db, match, [], idMaps)).finances).toEqual([]);
    await finishMatchAftermath(db, match, [], idMaps);
    expect(await sources("club-u21")).toEqual(["streak_win"]);
    expect(await sources("rival-u21")).toEqual(["streak_loss"]);
    expect(await sources("club")).toEqual([]);
  });

  it("v pondělí ráno, v zavřené soutěži se nehne nic", async () => {
    const env = { DB: db, GEMINI_API_KEY: "", VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" } as unknown as Bindings;
    const monday = async (teamId: string) => processTeamDay(env, (await db.prepare(
      "SELECT t.*, v.size AS village_size, v.district AS village_district FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?",
    ).bind(teamId).first<Record<string, unknown>>())!, TODAY);
    await seedClub(db, { id: "closed", userId: "ai", players: 0, district: "Strakonice" });
    await seedU21Team(db, "closed");
    await db.batch([
      db.prepare("UPDATE leagues SET waiting = 1 WHERE district LIKE 'Strakonice%'"),
      ...["club-u21", "rival-u21", "closed-u21"].map((id) => db.prepare("UPDATE teams SET reputation = 45 WHERE id = ?").bind(id)),
    ]);
    for (let i = 0; i < 5; i++) await played(i, "club-u21", "rival-u21", [0, 0], { "club-y1": 90 });
    for (let i = 5; i < 10; i++) await played(i, "club", "rival", [0, 0], { "club-y1": 90 });
    for (const id of ["club-u21", "rival-u21", "closed-u21"]) await monday(id);
    // Kdo měsíc nic nezískal, ztrácí bod za týden. Kluk v áčku je zisk.
    expect(await sources("club-u21")).toEqual(["u21_graduate"]);
    expect(await sources("rival-u21")).toEqual(["decay"]);
    expect(await sources("closed-u21")).toEqual([]);
  });
});

describe("komu pomáhá na trhu", () => {
  beforeEach(async () => {
    await seedClub(db, { id: "none", players: 2 });
    await setReputation("club-u21", 60);
    await setReputation("rival-u21", 40);
  });
  afterEach(async () => {
    await db.batch(["ai_negotiation_events", "ai_negotiations", "scout_reports", "free_agents"].map((t) => db.prepare(`DELETE FROM ${t}`)));
  });

  it("číslo se najde podle klubu i podle jeho U21, klub bez U21 ho nemá", async () => {
    expect([...await loadU21Reputations(db, ["club", "rival-u21", "none", "nikdo"])].sort()).toEqual([["club", 60], ["rival-u21", 40]]);
    expect(await loadU21Reputations(db, [])).toEqual(new Map());
  });

  it("volný hráč do 21 let bere ohled na U21, starší ani klub bez U21 ne", async () => {
    const youthFactor = async (clubId: string, age: number) => {
      await db.prepare(
        `INSERT OR REPLACE INTO free_agents (id, district, first_name, last_name, age, position, overall_rating, weekly_wage, expires_at)
         VALUES ('fa', 'Prachatice', 'Karel', 'Volný', ?, 'MID', 40, 200, '2030-01-01')`,
      ).bind(age).run();
      const result = await signFreeAgent({ DB: db } as Bindings, clubId, "fa", null);
      if (!result.ok) throw new Error(result.error);
      return (result.decision as AgencyDecision).factors.filter((f) => f.name === "Dorost").map((f) => f.value);
    };
    expect(await youthFactor("club", 21)).toEqual([6]);
    expect(await youthFactor("rival", 17)).toEqual([-2]);
    expect(await youthFactor("club", 22)).toEqual([]);
    expect(await youthFactor("none", 20)).toEqual([]);
  });

  it("hráč od skauta taky: v odhadu ochoty i při podpisu", async () => {
    const player = (age: number) => ({ firstName: "Karel", lastName: "Cizí", age, position: "MID", overallRating: 40, weeklyWage: 200, personality: {} }) as unknown as VirtualPlayerData;
    const chance = (age: number) => estimateWillingness(db, "club", player(age), null, null, null);
    expect((await chance(20))! - (await chance(25))!).toBe(6);

    // Slabý klub, silný domácí tým a cizí okres: tenhle hráč odmítne a řekne proč.
    await setReputation("club", 0);
    await db.batch([
      db.prepare(
        `INSERT INTO scout_reports (id, team_id, source, distance_km, player_data, first_name, last_name, age, position, rating_lo, rating_hi, club_mean, status, negotiation_id, expires_at, created_game_date)
         VALUES ('sr', 'club', 'village_club', 60, ?, 'Karel', 'Cizí', 20, 'MID', 40, 40, 90, 'negotiating', 'neg', '2030-01-01', '2027-01-01')`,
      ).bind(JSON.stringify(player(20))),
      db.prepare(
        `INSERT INTO ai_negotiations (id, team_id, source, scout_report_id, player_key, player_name, club_name, club_district, stance, ai_state, amount, last_action_by, status, expires_at)
         VALUES ('neg', 'club', 'scout_report', 'sr', 'sr', 'Karel Cizí', 'Cizí klub', 'Strakonice', 'poached', '{}', 1000, 'club', 'agreed', '2030-01-01')`,
      ),
    ]);
    const signed = await signAiNegotiation(db, undefined, { negotiationId: "neg", buyerClubTeamId: "club" });
    expect(signed).toMatchObject({ ok: true, signed: false, factors: expect.arrayContaining([expect.objectContaining({ name: "Dorost", value: 6 })]) });
  });

  it("zájem hráče o přestup se řídí rozdílem obou U21, klub mimo hru má 45", async () => {
    const youthFactor = async (playerId: string, fromTeamId: string) => (await computeInterestForOffer(db, playerId, { fromTeamId, offerAmount: 1000 }))!
      .factors.filter((f) => f.label.endsWith("dorost"));
    expect(await youthFactor("rival-y1", "club")).toEqual([{ label: "Lepší dorost", delta: 5 }]);
    expect(await youthFactor("club-y1", "rival")).toEqual([{ label: "Slabší dorost", delta: -5 }]);
    expect(await youthFactor("club-y1", "virtual_ai")).toEqual([{ label: "Slabší dorost", delta: -4 }]);
    expect(await youthFactor("rival-p1", "club")).toEqual([]);
  });
});

describe("komu pomáhá v akademii", () => {
  beforeEach(async () => {
    await seedClub(db, { id: "none", players: 2 });
    await db.batch([
      db.prepare("UPDATE teams SET academy_upkeep = 1, academy_level = 'standard', academy_coach_type = 'parent', academy_coach_name = 'Pavel Táta' WHERE id IN ('club', 'rival', 'none')"),
      db.prepare("UPDATE villages SET population = 2000 WHERE id IN ('v-club', 'v-rival', 'v-none')"),
      db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES ('v-around', 'Okolí', 'Prachatice', 'Jihočeský', 6000, 'village', 49.01, 14.01)"),
    ]);
  });
  afterEach(async () => { await db.batch([db.prepare("DELETE FROM youth_poach"), db.prepare("DELETE FROM youth_prospects")]); });

  it("lepší jméno přivede víc dětí, horší míň, se 45 body je to stejné jako bez U21", async () => {
    const kids = async (clubId: string, reputation?: number) => {
      if (reputation !== undefined) await setReputation(`${clubId}-u21`, reputation);
      const view = (await loadAcademyView(db, clubId))!;
      return { recruit: view.recruitDay.expected, open: view.openDay.expected, around: view.neighbors[0].expected };
    };
    const average = await kids("club", 45);
    const famous = await kids("club", 75);
    const unknown = await kids("club", 30);
    expect(await kids("none")).toEqual(average);
    for (const key of ["recruit", "open", "around"] as const) {
      expect(famous[key], key).toBeGreaterThan(average[key]);
      expect(unknown[key], key).toBeLessThan(average[key]);
    }
    expect(Math.abs(famous.around - average.around * 1.3)).toBeLessThan(0.15);
  });

  it("lákání žáků se řídí rozdílem obou U21, z klubu bez U21 odejde snáz jako dřív", async () => {
    const interest = async (from: string, to: string) => {
      await db.prepare(
        `INSERT INTO youth_prospects (id, team_id, first_name, last_name, age, position, identity_seed, hidden_talent, commitment, joined_at)
         VALUES ('kid', ?, 'Matěj', 'Žák', 12, 'MID', 1, 50, 50, '2026-07-01')`,
      ).bind(from).run();
      const invited = await poachAction(db, createRng(1), to, "kid", "invite", TODAY);
      if (!invited.ok) throw new Error(invited.error);
      const row = await db.prepare("SELECT interest FROM youth_poach WHERE prospect_id = 'kid'").first<{ interest: number }>();
      await db.batch([db.prepare("DELETE FROM youth_poach"), db.prepare("DELETE FROM youth_prospects")]);
      return row!.interest;
    };
    const even = await interest("rival", "club");
    await setReputation("club-u21", 60);
    expect(await interest("rival", "club")).toBe(even + 6);
    expect(await interest("club", "rival")).toBe(even - 6);
    expect(await interest("none", "club")).toBe(even + 25);
    expect(await interest("club", "none")).toBe(even);
  });
});

describe("jak vlastní reputace U21 začala", () => {
  const LAST = SEASON - 1;
  const others = ["x1", "x2", "x3", "x4", "new"];
  const everyone = ["club", "rival", ...others];
  const seedOthers = async () => {
    for (const id of others) { await seedClub(db, { id, userId: "ai", players: 0 }); await seedU21Team(db, id); }
  };
  const start = (dry = false) => startU21Reputation(db, { dry });
  const values = async () => Object.fromEntries(await Promise.all(everyone.map(async (id) => [id, await reputation(`${id}-u21`)] as const)));

  /** Loni club, x1, x2 porazili rivala, x4, x3 (new nehrál), letos club porazil rivala čtyřikrát a posílá kluka do áčka. */
  async function history(): Promise<void> {
    await seedOthers();
    await setReputation("club-u21", 34);
    await setReputation("rival-u21", 59);
    const boy = { "club-y1": 90 };
    await played(-20, "club-u21", "rival-u21", [3, 0], boy, LAST);
    await played(-20, "x1-u21", "x4-u21", [2, 0], {}, LAST);
    await played(-20, "x2-u21", "x3-u21", [1, 0], {}, LAST);
    for (let i = 1; i <= 4; i++) await played(i, "club-u21", "rival-u21", [1, 0], boy);
    for (let i = 5; i <= 9; i++) await played(i, "club", "rival", [0, 0], boy);
  }

  it("45 bodů, loňské místo, letošní série a kluci z áčka, podruhé a nanečisto nic", async () => {
    await history();
    const result = { teams: 7, average: 45.3, lowest: 41, highest: 51 };
    const before = await values();
    expect(await start(true)).toEqual(result);
    expect(await values()).toEqual(before);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM reputation_log").first<{ n: number }>())!.n).toBe(0);

    expect(await start()).toEqual(result);
    expect(await values()).toEqual({ club: 51, rival: 41, x1: 46, x2: 45, x3: 45, x4: 44, new: 45 });
    const log = (await db.prepare("SELECT source, description, old_value, new_value, delta, game_date FROM reputation_log WHERE team_id = 'club-u21' ORDER BY id").all()).results;
    expect(log).toEqual([
      { source: "u21_start", description: "Začátek vlastní reputace U21", old_value: 34, new_value: 45, delta: 11, game_date: `${day(1)}T16:00:00.000Z` },
      { source: "season_position", description: `Konečné 1. místo v ${LAST}. sezóně`, old_value: 45, new_value: 47, delta: 2, game_date: `${day(1)}T16:00:00.000Z` },
      { source: "streak_win", description: "Série 5 výher v řadě", old_value: 47, new_value: 49, delta: 2, game_date: `${day(4)}T16:00:00.000Z` },
      { source: "u21_graduate", description: "Z U21 do áčka: Petr Mladýclub1", old_value: 49, new_value: 51, delta: 2, game_date: `${day(9)}T16:00:00.000Z` },
    ]);
    expect([await reputation("club"), await reputation("rival")]).toEqual([50, 50]);

    // Co se připsalo tady, zápas, pondělí ani druhé spuštění už nepřidají.
    expect(await start()).toEqual({ teams: 0, average: 0, lowest: 0, highest: 0 });
    await applyU21MatchReputation(db, "club-u21", "rival-u21");
    await applyGraduateReputation(db, "club-u21", SEASON, TODAY);
    expect([await reputation("club-u21"), await reputation("rival-u21")]).toEqual([51, 41]);
  });

  it("co se letos připsalo ještě před spuštěním, se nezdvojí, a přerušený běh jde dokončit", async () => {
    for (let i = 0; i < 5; i++) await played(i, "club-u21", "rival-u21");
    await applyU21MatchReputation(db, "club-u21", "rival-u21");
    await db.prepare("INSERT INTO reputation_log (team_id, old_value, new_value, delta, raw_delta, source, description, reference_id) VALUES ('rival-u21', 45, 45, 0, 0, 'u21_start', 'Začátek', 'u21-rep-start-rival-u21')").run();
    expect(await start()).toEqual({ teams: 1, average: 47, lowest: 47, highest: 47 });
    expect((await reputationLog("club-u21")).map((r) => [r.source, r.new_value])).toEqual([["u21_start", 45], ["streak_win", 47]]);
    expect(await reputation("rival-u21")).toBe(43);
  });

  it("nový tým U21 začíná na 45 bodech", async () => {
    await seedClub(db, { id: "fresh", userId: "ai", players: 0, district: "Strakonice" });
    expect((await backfillU21ForLeague(db, "l-Strakonice", createRng(1))).teamsCreated).toBe(1);
    expect(await db.prepare("SELECT reputation FROM teams WHERE parent_team_id = 'fresh'").first()).toEqual({ reputation: 45 });
  });

  it("série vyjdou stejně, jako kdyby se připisovaly zápas po zápase", async () => {
    // Dlouhá šňůra, remíza, prohry a znovu výhry. První tři zápasy jsou loňské.
    const results = "WWWWWWWDLLLLLLLWWWWWWWWWWWWLLLLLW";
    const streaks = async (teamId: string) => (await reputationLog(teamId)).filter((r) => r.source.startsWith("streak")).map((r) => r.reference_id);
    for (const [i, result] of [...results].entries()) {
      await played(i, "club-u21", "rival-u21", result === "W" ? [1, 0] : result === "L" ? [0, 1] : [1, 1], {}, i < 3 ? LAST : SEASON);
      if (i >= 3) await applyU21MatchReputation(db, "club-u21", "rival-u21");
    }
    const live = [await streaks("club-u21"), await streaks("rival-u21")];
    expect(live[0].length).toBeGreaterThan(2);
    await db.prepare("DELETE FROM reputation_log").run();
    await start();
    expect([await streaks("club-u21"), await streaks("rival-u21")]).toEqual(live);
  });
});

describe("co z ní trenér uvidí", () => {
  const view = async (clubId: string) => {
    const res = await u21Router.request(`/teams/${clubId}/u21/reputation`, {}, { DB: db } as Bindings);
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };

  it("číslo, stupeň, k čemu je a z čeho se vzala, starší historie než začátek se neukáže", async () => {
    await db.prepare("INSERT INTO reputation_log (team_id, old_value, new_value, delta, raw_delta, source, description, game_date) VALUES ('club-u21', 49, 50, 1, 1, 'sellout', 'Vyprodáno 130 diváků', '2026-09-01')").run();
    for (let i = 0; i < 5; i++) await played(i, "club-u21", "rival-u21");
    await startU21Reputation(db, { dry: false });
    await db.prepare("INSERT INTO reputation_log (team_id, old_value, new_value, delta, raw_delta, source, description, game_date) VALUES ('club-u21', 47, 46, -1, -1, 'decay', 'Měsíc bez úspěchu, o klubu se přestává mluvit', '2027-01-04T04:00:00.000Z')").run();
    await setReputation("club-u21", 60);
    expect(await view("club")).toEqual({ status: 200, body: {
      reputation: 60,
      tier: { key: "znamy", label: "Známá U21", note: "Mezi mladými má dobré jméno." },
      effects: { signing: 6, academyPct: 15 },
      baseline: 38,
      gainFactor: 0.75,
      history: [
        { delta: -1, rawDelta: -1, newValue: 46, source: "decay", description: "Měsíc bez úspěchu, o U21 se přestává mluvit", gameDate: "2027-01-04T04:00:00.000Z" },
        { delta: 2, rawDelta: 2, newValue: 47, source: "streak_win", description: "Série 5 výher v řadě", gameDate: `${day(4)}T16:00:00.000Z` },
        { delta: null, rawDelta: null, newValue: 45, source: "u21_start", description: "Začátek vlastní reputace U21", gameDate: `${day(0)}T16:00:00.000Z` },
      ],
    } });
  });

  it("klub bez U21 dostane 404", async () => {
    await seedClub(db, { id: "none", players: 0 });
    expect(await view("none")).toEqual({ status: 404, body: { error: "Klub nemá U21." } });
  });
});
