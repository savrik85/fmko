/**
 * Komisař rozhodčích: důvěra, školení a licence nad skutečnou SQLite.
 * Důvěra patří člověku ve funkci, nesmí se dotknout vztahu sudího ke klubu.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { applyRefereeBan } from "../competition/referee-bans";
import { applyRefereePause, swapReferee, type OpenRound } from "../competition/referee-roster";
import { COURSE_PRICE, courseChange, finishRefereeCourses, orderCourse, type CourseOrder } from "./courses";
import { ensureLicences, grantLicence, punishOverdueLicences } from "./licences";
import { changeTrust, healTrust, trustOf } from "./trust";

let mf: Miniflare;
let db: D1Database;

const LEAGUE = "L-top", LOWER = "L-lower", U21 = "L-u21";
const CLUB = "club", USER = "user-1";
const DAY = "2026-12-23T16:00:00.000Z";
const later = (days: number) => new Date(Date.parse(DAY) + days * 86_400_000).toISOString();

const migration = (file: string) => readFileSync(resolve(__dirname, `../../migrations/${file}`), "utf8")
  .replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean);

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB") as unknown as D1Database;
  for (const sql of [
    "CREATE TABLE seasons (id TEXT PRIMARY KEY, number INTEGER)",
    `CREATE TABLE leagues (id TEXT PRIMARY KEY, season_id TEXT, district TEXT, name TEXT, level TEXT,
       status TEXT DEFAULT 'active', league_type TEXT DEFAULT 'senior', waiting INTEGER DEFAULT 0)`,
    "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT, league_id TEXT)",
    `CREATE TABLE referees (id TEXT PRIMARY KEY, district TEXT, first_name TEXT, last_name TEXT, nickname TEXT,
       archetype TEXT, experience INTEGER, home_bias INTEGER, fitness INTEGER, status TEXT DEFAULT 'active')`,
    `CREATE TABLE referee_team_relations (id TEXT PRIMARY KEY, referee_id TEXT, team_id TEXT, sentiment INTEGER DEFAULT 0,
       duvod TEXT DEFAULT '', UNIQUE(referee_id, team_id))`,
    `CREATE TABLE competition_officials (id TEXT PRIMARY KEY, league_id TEXT, role TEXT, team_id TEXT, season_number INTEGER,
       status TEXT DEFAULT 'active')`,
    "CREATE TABLE competition_rules (id TEXT PRIMARY KEY, league_id TEXT, season_number INTEGER)",
    "CREATE TABLE competition_governance (league_id TEXT PRIMARY KEY, balance_cache INTEGER, balance_synced_at TEXT)",
    `CREATE TABLE competition_ledger (id TEXT PRIMARY KEY, league_id TEXT, season_number INTEGER, type TEXT, amount INTEGER,
       balance_after INTEGER, description TEXT, team_id TEXT, game_date TEXT, reference_id TEXT UNIQUE)`,
    `CREATE TABLE competition_referee_bans (id TEXT PRIMARY KEY, league_id TEXT, referee_id TEXT, season_number INTEGER,
       until_season INTEGER, reason TEXT, source TEXT, UNIQUE(league_id, referee_id, season_number))`,
    `CREATE TABLE competition_referee_suspensions (id TEXT PRIMARY KEY, league_id TEXT, referee_id TEXT, season_number INTEGER,
       from_week INTEGER, until_week INTEGER, reason TEXT, issued_by_team_id TEXT, game_date TEXT)`,
    `CREATE TABLE competition_referee_swaps (id TEXT PRIMARY KEY, league_id TEXT, season_number INTEGER, calendar_id TEXT,
       match_id TEXT, from_referee_id TEXT, to_referee_id TEXT, reason TEXT, swapped_by_team TEXT, own_match INTEGER, game_date TEXT)`,
    "CREATE TABLE competition_ballots (proposal_id TEXT, team_id TEXT, answer TEXT)",
    "CREATE TABLE competition_proposals (id TEXT PRIMARY KEY, proposed_by_team_id TEXT)",
    "CREATE TABLE matches (id TEXT PRIMARY KEY, calendar_id TEXT, referee_id TEXT)",
    `CREATE TABLE notifications (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, body TEXT, action_url TEXT)`,
    ...migration("0351_referee_commissioner.sql"),
    "INSERT INTO seasons VALUES ('s3', 3)",
    `INSERT INTO leagues (id, season_id, district, name, level, league_type) VALUES
       ('${LEAGUE}', 's3', 'Prachatice', 'Přebor', 'okresni_prebor', 'senior'),
       ('${LOWER}', 's3', 'Prachatice', 'III. třída', 'okresni_soutez', 'senior'),
       ('${U21}', 's3', 'Prachatice U21', 'U21', 'okresni_prebor', 'u21'),
       ('L-other', 's3', 'Strakonice', 'Přebor Strakonice', 'okresni_prebor', 'senior')`,
    `INSERT INTO teams VALUES ('${CLUB}', 'Čkyně', '${USER}', '${LEAGUE}'), ('voter', 'Spůle', 'user-2', '${LEAGUE}')`,
  ]) await db.prepare(sql).run();
}, 30_000);
afterAll(async () => { await mf.dispose(); });

beforeEach(async () => {
  await db.batch([
    ...["referees", "referee_commissioner_trust", "referee_courses", "referee_team_relations", "competition_officials",
      "competition_ledger", "competition_governance", "competition_referee_bans", "competition_referee_suspensions",
      "competition_referee_swaps", "competition_ballots", "competition_proposals", "matches", "notifications",
    ].map((t) => db.prepare(`DELETE FROM ${t}`)),
    db.prepare(`INSERT INTO referees (id, district, first_name, last_name, archetype, experience, home_bias, fitness) VALUES
      ('old', 'Prachatice', 'Jan', 'Starý', 'fair', 72, 50, 40),
      ('mid', 'Prachatice', 'Petr', 'Střední', 'bafunar', 60, 80, 96),
      ('raw', 'Prachatice', 'Eva', 'Nová', 'fair', 38, 30, 50),
      ('far', 'Strakonice', 'Ivo', 'Cizí', 'fair', 90, 50, 50)`),
    db.prepare("INSERT INTO competition_governance VALUES (?, 100000, NULL)").bind(LEAGUE),
    db.prepare("INSERT INTO competition_officials (id, league_id, role, team_id, season_number) VALUES ('o1', ?, 'rozhodcich', ?, 3)").bind(LEAGUE, CLUB),
  ]);
});

const one = async <T>(sql: string, ...p: unknown[]) => await db.prepare(sql).bind(...p).first<T>();
const count = async (table: string) => (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;
const trust = async (id: string) => (await trustOf(db, USER)).get(id)?.trust ?? 0;
const setTrust = (id: string, value: number) => changeTrust(db, { refereeId: id, userId: USER, delta: value, reason: "test" });
const order = (over: Partial<CourseOrder> = {}): CourseOrder => ({
  leagueId: LEAGUE, district: "Prachatice", seasonNumber: 3, refereeId: "mid", kind: "rules", userId: USER, teamId: CLUB,
  gameDate: DAY, budget: 30_000, freeBalance: 100_000, ...over,
});

describe("důvěra ke komisaři", () => {
  const round: OpenRound = { calendarId: "cal", leagueId: LEAGUE, gameWeek: 5, seasonNumber: 3, scheduledAt: DAY, matches: 1 };

  it("výměna a stopka jdou do důvěry a vztah ke klubu nechají být", async () => {
    await db.prepare("INSERT INTO matches VALUES ('m1', 'cal', 'mid')").run();
    await swapReferee(db, { leagueId: LEAGUE, seasonNumber: 3, round, matchId: "m1", fromRefereeId: "mid", toRefereeId: "old",
      reason: "Má toho moc.", teamId: CLUB, ownMatch: false, gameDate: DAY });
    expect(await trust("mid")).toBe(-10);
    await applyRefereePause(db, { leagueId: LEAGUE, seasonNumber: 3, refereeId: "mid", fromWeek: 6, reason: "Ať si odpočine.", issuedByTeamId: CLUB, gameDate: DAY });
    expect(await trust("mid")).toBe(-25);
    expect(await count("referee_team_relations")).toBe(0);
  });

  it("vyškrtnutí komisařem stojí 40 a u ostatních bafuňářů 15", async () => {
    await db.prepare(`INSERT INTO referees (id, district, first_name, last_name, archetype, experience, home_bias, fitness)
      VALUES ('pal', 'Prachatice', 'Leo', 'Kolega', 'bafunar', 50, 50, 50)`).run();
    await applyRefereeBan(db, { leagueId: LEAGUE, seasonNumber: 3, refereeId: "mid", reason: "Stačilo.", source: "komise",
      proposalId: null, bannedByTeamId: CLUB, gameDate: DAY });
    expect([await trust("mid"), await trust("pal"), await trust("old")]).toEqual([-40, -15, 0]);
    expect(await count("referee_team_relations")).toBe(0);
  });

  it("odhlasované vyškrtnutí zůstává u klubů, které zvedly ruku", async () => {
    await db.batch([
      db.prepare("INSERT INTO competition_proposals VALUES ('p1', ?)").bind(CLUB),
      db.prepare("INSERT INTO competition_ballots VALUES ('p1', 'voter', 'pro')"),
    ]);
    await applyRefereeBan(db, { leagueId: LEAGUE, seasonNumber: 3, refereeId: "old", reason: "Hlasování", source: "snem", proposalId: "p1", gameDate: DAY });
    expect(await one("SELECT sentiment FROM referee_team_relations WHERE referee_id = 'old' AND team_id = 'voter'")).toEqual({ sentiment: -40 });
    expect(await count("referee_commissioner_trust")).toBe(0);
  });

  it("drží se v mezích −100 až 100", async () => {
    await setTrust("old", -90); await setTrust("old", -40);
    await setTrust("raw", 90); await setTrust("raw", 40);
    expect([await trust("old"), await trust("raw")]).toEqual([-100, 100]);
  });

  it("zlost se hojí o bod za kolo řídící soutěže, dobrá důvěra zůstává", async () => {
    await setTrust("old", -10); await setTrust("raw", 20);
    await healTrust(db, LEAGUE);
    await healTrust(db, LOWER); await healTrust(db, U21); await healTrust(db, "L-other");
    expect([await trust("old"), await trust("raw")]).toEqual([-9, 20]);
  });
});

describe("licence", () => {
  const licences = async () => Object.fromEntries((await db.prepare("SELECT id, licence FROM referees ORDER BY id")
    .all<{ id: string; licence: string | null }>()).results.map((r) => [r.id, r.licence]));

  it("okres s komisařem je dostane podle zkušenosti, cizí okres ne", async () => {
    expect(await ensureLicences(db, "Prachatice")).toBe(true);
    expect(await ensureLicences(db, "Strakonice")).toBe(false);
    expect(await licences()).toEqual({ old: "A", mid: "B", raw: "C", far: null });
  });

  it("když funkce osiří, licence zůstanou a nový sudí ji dostane taky", async () => {
    await ensureLicences(db, "Prachatice");
    await db.prepare("UPDATE competition_officials SET status = 'term_ended'").run();
    await db.prepare(`INSERT INTO referees (id, district, first_name, last_name, archetype, experience, home_bias, fitness)
      VALUES ('extra', 'Prachatice', 'Ota', 'Další', 'fair', 45, 50, 50)`).run();
    expect(await ensureLicences(db, "Prachatice")).toBe(true);
    expect((await licences()).extra).toBe("B");
  });

  it("opakování nepřepíše, co je dané", async () => {
    await ensureLicences(db, "Prachatice");
    await db.prepare("UPDATE referees SET experience = 80 WHERE id = 'mid'").run();
    await ensureLicences(db, "Prachatice");
    expect((await licences()).mid).toBe("B");
  });

  it("komisař povýší jen toho, kdo na to má, a jen jednou", async () => {
    await ensureLicences(db, "Prachatice");
    const grant = (refereeId: string) => grantLicence(db, { refereeId, district: "Prachatice", userId: USER });
    expect(await grant("mid")).toMatchObject({ ok: false });
    await db.prepare("UPDATE referees SET experience = 71, licence_due_since = ? WHERE id = 'mid'").bind(DAY).run();
    expect(await grant("mid")).toEqual({ ok: true, licence: "A" });
    expect(await grant("mid")).toMatchObject({ ok: false });
    expect(await grant("far")).toMatchObject({ ok: false });
    expect(await trust("mid")).toBe(20);
    expect(await one("SELECT licence, licence_due_since FROM referees WHERE id = 'mid'")).toEqual({ licence: "A", licence_due_since: null });
  });

  it("nevyřízená licence stojí důvěru až po čtrnácti dnech a pak zase po čtrnácti", async () => {
    await ensureLicences(db, "Prachatice");
    await db.prepare("UPDATE referees SET experience = 71, licence_due_since = ? WHERE id = 'mid'").bind(DAY).run();
    await punishOverdueLicences(db, later(13));
    expect(await trust("mid")).toBe(0);
    await punishOverdueLicences(db, later(14));
    await punishOverdueLicences(db, later(14));
    expect(await trust("mid")).toBe(-10);
    await punishOverdueLicences(db, later(28));
    expect(await trust("mid")).toBe(-20);
  });

  it("bez komisaře se za nevyřízenou licenci nikdo nezlobí", async () => {
    await db.prepare("UPDATE referees SET licence = 'B', experience = 71, licence_due_since = ? WHERE id = 'mid'").bind(DAY).run();
    await db.prepare("DELETE FROM competition_officials").run();
    await punishOverdueLicences(db, later(30));
    expect(await count("referee_commissioner_trust")).toBe(0);
  });
});

describe("přínos kurzu", () => {
  const ref = { experience: 60, fitness: 40, home_bias: 80 };
  it("nízká důvěra dá polovinu, vysoká o čtvrtinu víc", () => {
    expect([-21, -20, 29, 30].map((t) => courseChange("rules", ref, t))).toEqual([5, 10, 10, 13]);
    expect(courseChange("fitness", ref, 0)).toBe(15);
  });
  it("práce s emocemi jde k padesátce z obou stran a nepřestřelí", () => {
    expect(courseChange("emotions", ref, 0)).toBe(-15);
    expect(courseChange("emotions", { ...ref, home_bias: 30 }, 0)).toBe(15);
    expect(courseChange("emotions", { ...ref, home_bias: 57 }, 0)).toBe(-7);
    expect(courseChange("emotions", { ...ref, home_bias: 50 }, 0)).toBe(0);
  });
  it("nad stovku to nejde", () => {
    expect(courseChange("fitness", { ...ref, fitness: 96 }, 0)).toBe(4);
    expect(courseChange("rules", { ...ref, experience: 100 }, 0)).toBe(0);
  });
});

describe("školení", () => {
  it("strhne peníze z pokladny soutěže, zvedne důvěru a běží čtrnáct dní", async () => {
    const res = await orderCourse(db, order());
    expect(res).toMatchObject({ ok: true, change: 10, endsAt: later(14) });
    expect(await one("SELECT balance_cache AS b FROM competition_governance")).toEqual({ b: 100_000 - COURSE_PRICE });
    expect(await one("SELECT type, amount, league_id FROM competition_ledger")).toEqual({ type: "referee_training", amount: -COURSE_PRICE, league_id: LEAGUE });
    expect(await trust("mid")).toBe(15);
    expect(await one("SELECT experience FROM referees WHERE id = 'mid'")).toEqual({ experience: 60 });
  });

  it("dvojí kliknutí zaplatí jeden kurz", async () => {
    const results = await Promise.all([orderCourse(db, order()), orderCourse(db, order({ kind: "emotions" }))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await count("referee_courses")).toBe(1);
    expect(await count("competition_ledger")).toBe(1);
    expect(await trust("mid")).toBe(15);
  });

  it("nejvýš tři najednou", async () => {
    await db.prepare(`INSERT INTO referees (id, district, first_name, last_name, archetype, experience, home_bias, fitness)
      VALUES ('x1', 'Prachatice', 'A', 'A', 'fair', 50, 50, 50)`).run();
    for (const id of ["old", "mid", "raw"]) expect((await orderCourse(db, order({ refereeId: id }))).ok).toBe(true);
    expect(await orderCourse(db, order({ refereeId: "x1" }))).toMatchObject({ ok: false, reason: expect.stringMatching(/tři/) });
    await finishRefereeCourses(db, later(14));
    expect((await orderCourse(db, order({ refereeId: "x1", gameDate: later(14) }))).ok).toBe(true);
  });

  it("jen v rámci rozpočtu, z volných peněz, v okrese a když to má smysl", async () => {
    const refused = async (over: Partial<CourseOrder>, why: RegExp) =>
      expect(await orderCourse(db, order(over))).toMatchObject({ ok: false, reason: expect.stringMatching(why) });
    await refused({ budget: 0 }, /rozpočet/i);
    await refused({ freeBalance: COURSE_PRICE - 1 }, /pokladn/i);
    await refused({ refereeId: "far" }, /listině/);
    await refused({ kind: "cooking" as never }, /kurz/);
    await refused({ refereeId: "old", kind: "emotions" }, /nic nepřinese/);
    await orderCourse(db, order({ budget: COURSE_PRICE }));
    await refused({ refereeId: "raw", budget: 2 * COURSE_PRICE - 1 }, /rozpočet/i);
    expect(await count("referee_courses")).toBe(1);
  });

  it("pod −50 odmítne, na −50 ještě jde", async () => {
    await setTrust("mid", -51);
    expect(await orderCourse(db, order())).toMatchObject({ ok: false, reason: expect.stringMatching(/odmít/) });
    await setTrust("mid", 1);
    expect(await orderCourse(db, order())).toMatchObject({ ok: true, change: 5 });
  });

  it("tick kurz dokončí jednou, ohlásí ho a otevře vyšší licenci", async () => {
    await ensureLicences(db, "Prachatice");
    await orderCourse(db, order());
    expect(await finishRefereeCourses(db, later(13))).toBe(0);
    expect(await finishRefereeCourses(db, later(14))).toBe(1);
    expect(await finishRefereeCourses(db, later(14))).toBe(0);
    expect(await one("SELECT experience, licence, licence_due_since AS due FROM referees WHERE id = 'mid'"))
      .toEqual({ experience: 70, licence: "B", due: later(14) });
    expect(await one("SELECT status, value_from, value_to FROM referee_courses")).toEqual({ status: "done", value_from: 60, value_to: 70 });
    const note = await one<{ team_id: string; body: string }>("SELECT team_id, body FROM notifications");
    expect(note?.team_id).toBe(CLUB);
    expect(note?.body).toMatch(/licenci A/);
  });

  it("když se s novou sezónou herní čas vrátí, kurz nezůstane viset", async () => {
    await orderCourse(db, order());
    expect(await finishRefereeCourses(db, "2026-09-01T16:00:00.000Z")).toBe(1);
  });
});
