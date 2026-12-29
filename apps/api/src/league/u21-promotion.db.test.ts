/**
 * Postup a sestup U21 podle její vlastní tabulky na skutečné D1. Áčka i jejich soutěže přitom zůstávají stát,
 * a naopak přesun áčka už U21 nebere s sebou. V sezóně bez příznaku `u21_stakes` platí staré pravidlo.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { applyDistrictPromotions, leagueMovement } from "./district-promotion";
import { applyU21Promotions, u21LeagueMovement, u21NextSeason } from "./u21-promotion";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const DAY = "2027-05-10T16:00:00.000Z";
const LEAGUES = [
  { id: "l-top", level: "okresni_prebor", prefix: "a" },
  { id: "l-third", level: "okresni_soutez", prefix: "b" },
  { id: "l-fourth", level: "iv_trida", prefix: "c" },
] as const;
const clubsOf = (prefix: string) => Array.from({ length: 6 }, (_, i) => `${prefix}${i + 1}`);
const youth = (club: string) => `${club}-u21`;

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

const set = (sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).run();
const setStakes = (on: boolean) => set("UPDATE seasons SET u21_stakes = ? WHERE number = ?", on ? 1 : 0, SEASON);

/** Odehrané kolo, po kterém je pořadí v tabulce přesně `order`. */
async function play(leagueId: string, order: string[]): Promise<void> {
  const calendarId = `sc-${leagueId}`;
  await set("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, 1, 'thursday', '2027-05-06T16:00:00.000Z', 'simulated')", calendarId, leagueId, SEASON);
  const half = order.length / 2;
  await db.batch(order.slice(0, half).map((home, i) => db.prepare(
    "INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, home_score, away_score, status) VALUES (?, ?, ?, 1, ?, ?, ?, 0, 'simulated')",
  ).bind(`m-${leagueId}-${i}`, leagueId, calendarId, home, order[order.length - 1 - i], half - i)));
}

/** Kdo v soutěži hraje, podle abecedy. */
async function teamsIn(leagueId: string): Promise<string[]> {
  return (await db.prepare("SELECT id FROM teams WHERE league_id = ? ORDER BY id").bind(leagueId).all<{ id: string }>()).results.map((r) => r.id);
}

async function seedDistrict(district: string, prefix = ""): Promise<void> {
  for (const l of LEAGUES) {
    await set("INSERT INTO leagues (id, season_id, district, name, level) VALUES (?, 's-now', ?, ?, ?)", prefix + l.id, district, `${prefix}${l.level}`, l.level);
    for (const club of clubsOf(prefix + l.prefix)) {
      await seedClub(db, { id: club, district, leagueId: prefix + l.id, players: 0 });
      await seedU21Team(db, club);
    }
  }
}

/** Všechny tři U21 odehrály sezónu, první je vždycky klub s nejvyšším číslem: přesně naopak než u áček. */
async function playYouthSeason(prefix = ""): Promise<void> {
  for (const l of LEAGUES) await play(`${prefix}${l.id}-u21`, clubsOf(prefix + l.prefix).reverse().map(youth));
}

beforeEach(async () => {
  await set("DELETE FROM season_end_progress");
  await clearDistrictDb(db);
  await seedDistrict("Prachatice");
  await playYouthSeason();
  await setStakes(true);
}, 60_000);

describe("applyU21Promotions", () => {
  it("poslední dva sestoupí a první dva postoupí v každé dvojici sousedních soutěží, áčka se nehnou", async () => {
    const seniors = await Promise.all(LEAGUES.map((l) => teamsIn(l.id)));
    const moves = await applyU21Promotions(db, SEASON, DAY);

    expect(moves).toEqual([{ district: "Prachatice", teams: 8 }]);
    expect(await teamsIn("l-top-u21")).toEqual(["a3", "a4", "a5", "a6", "b5", "b6"].map(youth));
    expect(await teamsIn("l-third-u21")).toEqual(["a1", "a2", "b3", "b4", "c5", "c6"].map(youth));
    expect(await teamsIn("l-fourth-u21")).toEqual(["b1", "b2", "c1", "c2", "c3", "c4"].map(youth));
    expect(await Promise.all(LEAGUES.map((l) => teamsIn(l.id)))).toEqual(seniors);
  });

  it("pohne vlastní reputací U21, reputací klubu ne", async () => {
    await set("UPDATE teams SET reputation = 45");
    await applyU21Promotions(db, SEASON, DAY);

    const reputation = async (id: string) => (await db.prepare("SELECT reputation FROM teams WHERE id = ?").bind(id).first<{ reputation: number }>())!.reputation;
    expect(await Promise.all(["b6-u21", "c5-u21", "a1-u21", "b2-u21", "b4-u21"].map(reputation))).toEqual([50, 50, 40, 40, 45]);
    expect(await Promise.all(["b6", "c5", "a1", "b2"].map(reputation))).toEqual([45, 45, 45, 45]);
    expect((await db.prepare("SELECT source, description, game_date FROM reputation_log WHERE team_id IN ('b6-u21', 'b2-u21') ORDER BY team_id").all()).results).toEqual([
      { source: "promotion", description: "Sestup do IV. třídy", game_date: DAY },
      { source: "promotion", description: "Postup do přeboru", game_date: DAY },
    ]);
  });

  it("každá hrající soutěž okresu dostane do Zpravodaje článek se všemi přesuny", async () => {
    await applyU21Promotions(db, SEASON, DAY);
    const news = (await db.prepare("SELECT league_id, type, headline, body, season_number FROM news ORDER BY league_id").all<{ league_id: string; headline: string; body: string }>()).results;
    expect(news.map((n) => n.league_id)).toEqual(["l-fourth", "l-third", "l-top"]);
    expect(news[0]).toMatchObject({ type: "league_movement", season_number: SEASON, headline: "U21: do přeboru postupují Klub b6 a Klub b5" });
    expect(news[0].body).toBe(
      "V U21 rozhodla její vlastní tabulka, na výsledcích áček nezáleželo. Do přeboru postupují Klub b6 a Klub b5, "
      + "do III. třídy sestupují Klub a2 a Klub a1. Do III. třídy postupují Klub c6 a Klub c5, do IV. třídy sestupují Klub b2 a Klub b1.",
    );
    expect(new Set(news.map((n) => n.headline + n.body)).size).toBe(1);
  });

  it("druhý běh už nic nepřehodí", async () => {
    await applyU21Promotions(db, SEASON, DAY);
    const after = await Promise.all(LEAGUES.map((l) => teamsIn(`${l.id}-u21`)));
    expect(await applyU21Promotions(db, SEASON, DAY)).toEqual([]);
    expect(await Promise.all(LEAGUES.map((l) => teamsIn(`${l.id}-u21`)))).toEqual(after);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM news").first<{ n: number }>())!.n).toBe(3);
  });

  it("v sezóně, ve které se o postup ještě nehraje, tabulka U21 nikoho nepřesune", async () => {
    await setStakes(false);
    expect(await applyU21Promotions(db, SEASON, DAY)).toEqual([]);
    expect(await teamsIn("l-top-u21")).toEqual(clubsOf("a").map(youth));
  });

  it.each([
    ["je zavřená", ["UPDATE leagues SET waiting = 1 WHERE id = 'l-fourth'"]],
    ["má zavřenou U21", ["UPDATE leagues SET waiting = 1 WHERE id = 'l-fourth-u21'"]],
    ["má postup U21 vypnutý", ["UPDATE leagues SET promotion_enabled = 0 WHERE id = 'l-fourth-u21'"]],
    ["letos nehrála", ["DELETE FROM matches WHERE league_id = 'l-fourth-u21'"]],
    ["nic neodehrála", ["UPDATE matches SET status = 'scheduled', home_score = NULL, away_score = NULL WHERE league_id = 'l-fourth-u21'"]],
    ["má jen tři týmy", [
      "DELETE FROM matches WHERE league_id = 'l-fourth-u21' AND home_team_id != 'c4-u21'",
      "DELETE FROM teams WHERE id IN ('c1-u21', 'c2-u21', 'c5-u21')",
    ]],
  ])("IV. třída, která %s, zůstane stranou a přebor s III. třídou si týmy vymění", async (_name, sql) => {
    for (const statement of sql) await set(statement);
    const fourth = await teamsIn("l-fourth-u21");
    expect(await applyU21Promotions(db, SEASON, DAY)).toEqual([{ district: "Prachatice", teams: 4 }]);
    expect(await teamsIn("l-fourth-u21")).toEqual(fourth);
    expect(await teamsIn("l-third-u21")).toEqual(["a1", "a2", "b1", "b2", "b3", "b4"].map(youth));
    expect((await db.prepare("SELECT league_id FROM news ORDER BY league_id").all<{ league_id: string }>()).results.map((r) => r.league_id)).toEqual(["l-third", "l-top"]);
  });

  it("vypnutý postup áček U21 nezastaví", async () => {
    await set("UPDATE leagues SET promotion_enabled = 0 WHERE league_type = 'senior'");
    expect(await applyU21Promotions(db, SEASON, DAY)).toEqual([{ district: "Prachatice", teams: 8 }]);
  });

  it("chyba v jednom okrese nechá ostatní přehodit a propadne, ať se krok zopakuje", async () => {
    await seedDistrict("Strakonice", "s-");
    await playYouthSeason("s-");
    await db.exec("CREATE TRIGGER fail_move BEFORE UPDATE OF league_id ON teams WHEN NEW.id = 'b6-u21' BEGIN SELECT RAISE(ABORT, 'zkouška'); END;");
    await expect(applyU21Promotions(db, SEASON, DAY)).rejects.toThrow("Prachatice");
    await db.exec("DROP TRIGGER fail_move");
    expect(await teamsIn("l-top-u21")).toEqual(clubsOf("a").map(youth));
    expect(await teamsIn("s-l-top-u21")).toContain("s-b6-u21");

    expect(await applyU21Promotions(db, SEASON, DAY)).toEqual([{ district: "Prachatice", teams: 8 }]);
  });
});

describe("postup a sestup áček", () => {
  beforeEach(async () => {
    await play("l-top", clubsOf("a"));
    await play("l-third", clubsOf("b"));
  });

  it("v sezóně, kdy rozhoduje tabulka U21, dorost s áčkem nejde", async () => {
    await applyDistrictPromotions(db, SEASON, DAY);
    expect(await teamsIn("l-top")).toEqual(["a1", "a2", "a3", "a4", "b1", "b2"]);
    expect(await teamsIn("l-top-u21")).toEqual(clubsOf("a").map(youth));
  });

  it("jinak jde dorost s áčkem jako dřív", async () => {
    await setStakes(false);
    await applyDistrictPromotions(db, SEASON, DAY);
    expect(await teamsIn("l-top")).toEqual(["a1", "a2", "a3", "a4", "b1", "b2"]);
    expect(await teamsIn("l-top-u21")).toEqual(["a1", "a2", "a3", "a4", "b1", "b2"].map(youth));
  });
});

describe("co ukáže tabulka U21", () => {
  const movements = () => Promise.all(LEAGUES.map((l) => u21LeagueMovement(db, `${l.id}-u21`)));

  it("proužky postupu a sestupu má podle sousedních soutěží, i když áčka postup nemají", async () => {
    await set("UPDATE leagues SET promotion_enabled = 0 WHERE league_type = 'senior'");
    expect(await movements()).toEqual([
      { promotion: false, relegation: true }, { promotion: true, relegation: true }, { promotion: true, relegation: false },
    ]);
    expect(await u21LeagueMovement(db, "l-top")).toBeNull();
    expect(await leagueMovement(db, "l-top")).toEqual({ promotion: false, relegation: false });
    await set("UPDATE leagues SET waiting = 1 WHERE id = 'l-fourth'");
    expect(await movements()).toEqual([
      { promotion: false, relegation: true }, { promotion: true, relegation: false }, { promotion: false, relegation: false },
    ]);
  });

  it("bez příznaku sezóny ani bez sousední soutěže žádné nemá", async () => {
    await set("UPDATE leagues SET waiting = 1 WHERE id IN ('l-third', 'l-fourth')");
    expect(await u21LeagueMovement(db, "l-top-u21")).toEqual({ promotion: false, relegation: false });
    await set("UPDATE leagues SET waiting = 0");
    await setStakes(false);
    expect(await movements()).toEqual(LEAGUES.map(() => ({ promotion: false, relegation: false })));
  });

  it("před první sezónou řekne, jestli se příště bude postupovat, a potom už nic", async () => {
    await setStakes(false);
    // Letošní zápasy v tom nehrají roli, příští sezónu nehraje zavřená soutěž.
    await set("DELETE FROM matches");
    expect(await u21NextSeason(db, "a1")).toEqual({ movement: true });
    expect(await u21NextSeason(db, "c1")).toEqual({ movement: true });
    await set("UPDATE leagues SET waiting = 1 WHERE id IN ('l-third', 'l-fourth')");
    expect(await u21NextSeason(db, "a1")).toEqual({ movement: false });
    expect(await u21NextSeason(db, "nobody")).toBeNull();
    await setStakes(true);
    expect(await u21NextSeason(db, "a1")).toBeNull();
  });
});
