/** Rozhodnutí funkcionářů ve Zpravodaji: vyjdou jednou, v zápisu ze zasedání, a když se nezasedá, tak samostatně. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import competitionRouter from "../routes/competition";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { rebuildMeeting, runCompetitionMeetings } from "./meeting";

const SEASON = 91;
const LEAGUE = "l-Prachatice";
const WEDNESDAY = "2027-01-13T16:00:00.000Z";
const NEXT_WEDNESDAY = "2027-01-20T16:00:00.000Z";
const HEADING = "Funkcionáři měli tento týden na stole:";

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  await db.batch(["news", "competition_meetings", "competition_ballots", "competition_proposals", "competition_cases", "competition_officials", "competition_governance", "competition_rules"]
    .map((table) => db.prepare(`DELETE FROM ${table}`)));
  await clearDistrictDb(db);
  for (const id of ["president", "director", "club"]) await seedClub(db, { id, players: 0, gameDate: WEDNESDAY });
  await db.batch([
    db.prepare("UPDATE leagues SET name = 'Okresní přebor Prachatice' WHERE id = ?").bind(LEAGUE),
    db.prepare("INSERT INTO competition_governance (league_id, enabled, enabled_from_season) VALUES (?, 1, ?)").bind(LEAGUE, SEASON),
    db.prepare("INSERT INTO competition_rules (id, league_id, season_number) VALUES ('r', ?, ?)").bind(LEAGUE, SEASON),
    ...[["predseda", "president"], ["u21", "director"]].map(([role, teamId]) => db.prepare(
      "INSERT INTO competition_officials (id, league_id, role, team_id, season_number) VALUES (?, ?, ?, ?, ?)").bind(`o-${role}`, LEAGUE, role, teamId, SEASON)),
  ]);
}, 60_000);

const players = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Jan ${i}` }));
/** Rozhodnutý případ výjimky pro starší hráče. Bez `by` doběhla lhůta a nerozhodl nikdo. */
const decided = (id: string, c: {
  status?: "granted" | "rejected" | "closed"; by?: "president" | "director"; reason?: string; moved?: number; gameDate?: string; season?: number;
} = {}) => {
  const { status = "granted", by, reason = null, moved = 3, gameDate = "2027-01-11T16:00:00.000Z", season = SEASON } = c;
  return db.prepare(
    `INSERT INTO competition_cases (id, league_id, season_number, kind, department, source_key, team_id, payload, status, opened_game_date, decide_by, decided_game_date, decided_by_team_id, as_president, decision, reason)
     VALUES (?, ?, ?, 'u21_older_players', 'u21', ?, 'club', ?, ?, '2027-01-08', '2027-01-11', ?, ?, ?, ?, ?)`,
  ).bind(id, LEAGUE, season, id, JSON.stringify({ players: players(3), ...(status === "granted" ? { moved: players(moved), untilWeek: 21 } : {}) }), status, gameDate,
    by ?? null, by === "president" ? 1 : 0, by ? (status === "granted" ? "grant" : "reject") : null, reason).run();
};
const proposal = (id: string, openedGameDate: string) => db.prepare(
  `INSERT INTO competition_proposals (id, league_id, season_number, kind, gesce, title, proposed_by_team_id, opened_game_date)
   VALUES (?, ?, ?, 'win_bonus', 'hospodarska', 'Odměna za výhru', 'club', ?)`,
).bind(id, LEAGUE, SEASON, openedGameDate).run();
const articles = async () => (await db.prepare("SELECT type, headline, body, season_number FROM news WHERE league_id = ? ORDER BY rowid").bind(LEAGUE)
  .all<{ type: string; headline: string; body: string; season_number: number }>()).results;

describe("středa bez zasedání", () => {
  it("vyjde jeden krátký článek s tím, kdo a jak rozhodl, a podruhé už ne", async () => {
    await decided("a", { by: "president" });
    await decided("b", { status: "rejected", by: "director", reason: "V áčku máte dost mladých", gameDate: "2027-01-12T16:00:00.000Z" });
    await decided("c", { moved: 1, gameDate: WEDNESDAY });
    await runCompetitionMeetings(db, WEDNESDAY);
    expect(await articles()).toEqual([{
      type: "governance_minutes", season_number: SEASON, headline: "Co mělo tento týden na stole vedení okresního přeboru Prachatice",
      body: [
        `Grémium nezasedalo. ${HEADING}`,
        "• Za U21 klubu Klub club smí do 21. kola hrát tři starší hráči z áčka. Rozhodl prezident soutěže Josef Trenérpresident (Klub president).",
        "• Za U21 klubu Klub club starší hráči z áčka hrát nesmí. Rozhodl ředitel U21 Josef Trenérdirector (Klub director). Důvod: V áčku máte dost mladých.",
        "• Za U21 klubu Klub club smí do 21. kola hrát jeden starší hráč z áčka. Nikdo se nevyjádřil, takže žádost platí.",
      ].join("\n"),
    }]);
    await runCompetitionMeetings(db, WEDNESDAY);
    await runCompetitionMeetings(db, NEXT_WEDNESDAY);
    expect(await articles()).toHaveLength(1);
  });

  it("rozhodnutí ze středy po ranním běhu vyjde za týden", async () => {
    await runCompetitionMeetings(db, WEDNESDAY);
    expect(await articles()).toEqual([]);
    await decided("late", { by: "director", gameDate: WEDNESDAY });
    await runCompetitionMeetings(db, NEXT_WEDNESDAY);
    expect((await articles())[0].body).toContain("Rozhodl ředitel U21");
  });

  it("ze stejného dne je zamítnutá žádost před novou, kterou klub poslal po ní", async () => {
    await decided("b", { status: "rejected", by: "director", reason: "Stačí dva" });
    await decided("a", { by: "director", moved: 2 });
    await runCompetitionMeetings(db, WEDNESDAY);
    const { body } = (await articles())[0];
    expect(body.indexOf("hrát nesmí")).toBeGreaterThan(-1);
    expect(body.indexOf("hrát nesmí")).toBeLessThan(body.indexOf("smí do 21. kola"));
  });

  it("propadlá žádost a rozhodnutí z minulé sezóny do novin nepatří", async () => {
    await decided("closed", { status: "closed", reason: "Nikdo z vybraných hráčů už do U21 jít nemohl." });
    await decided("old", { by: "president", season: SEASON - 1 });
    await runCompetitionMeetings(db, WEDNESDAY);
    expect(await articles()).toEqual([]);
  });
});

describe("středa se zasedáním", () => {
  it("rozhodnutí jsou oddílem zápisu a za týden se neopakují", async () => {
    await proposal("first", "2027-01-11T16:00:00.000Z");
    await decided("a", { by: "president" });
    await runCompetitionMeetings(db, WEDNESDAY);
    const [first, ...rest] = await articles();
    expect(rest).toEqual([]);
    expect(first.body).toContain("• Odměna za výhru");
    expect(first.body).toContain(`${HEADING}\n• Za U21 klubu Klub club smí do 21. kola hrát tři starší hráči z áčka.`);

    await proposal("second", WEDNESDAY);
    await runCompetitionMeetings(db, NEXT_WEDNESDAY);
    const second = (await articles())[1];
    expect(second.body).toContain("• Odměna za výhru");
    expect(second.body).not.toContain(HEADING);
  });

  it("zopakovaný ranní běh po zasedání nenapíše, že grémium nezasedalo", async () => {
    await proposal("first", "2027-01-11T16:00:00.000Z");
    await runCompetitionMeetings(db, WEDNESDAY);
    await decided("later", { by: "director", gameDate: WEDNESDAY });
    await runCompetitionMeetings(db, WEDNESDAY);
    expect(await articles()).toHaveLength(1);

    // Rozhodnutí se neztratí, vyjde příští středu.
    await runCompetitionMeetings(db, NEXT_WEDNESDAY);
    expect((await articles()).at(-1)!.body).toContain("Rozhodl ředitel U21");
  });

  it("dopsaný i přepsaný zápis o ně nepřijde", async () => {
    await proposal("first", "2027-01-11T16:00:00.000Z");
    await decided("a", { by: "president" });
    await runCompetitionMeetings(db, WEDNESDAY);
    await decided("later", { status: "rejected", by: "director", reason: "Hráčů máte dost.", gameDate: WEDNESDAY });

    await db.prepare("UPDATE users SET is_admin = 1 WHERE id = 'u-president'").run();
    const app = new Hono<{ Bindings: Bindings }>();
    app.route("/api", competitionRouter);
    const env = { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId: "u-president", teamId: null }) } } as unknown as Bindings;
    const res = await app.request(`/api/admin/competition/${LEAGUE}/regenerate-minutes`, { method: "POST", headers: { Authorization: "Bearer x" } }, env);
    expect(res.status).toBe(200);
    const [rewritten] = await articles();
    expect(rewritten.body).toContain("tři starší hráči");
    // Tohle rozhodnutí vyjde příští týden, do starého zápisu nepatří.
    expect(rewritten.body).not.toContain("Hráčů máte dost.");

    expect(await rebuildMeeting(db, LEAGUE, WEDNESDAY)).toMatchObject({ items: 1 });
    const rebuilt = await articles();
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0].body).toContain("tři starší hráči");
  });
});
