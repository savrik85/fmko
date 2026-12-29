/**
 * Výjimka pro starší hráče v U21: kdo o ni smí žádat, koho smí poslat, co se stane po povolení
 * a kdy se hráči vrátí. O samotném rozhodování je `competition/cases.db.test.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { CASE_RULES } from "../competition/case-rules";
import { decideCase, expireCases, listCases } from "../competition/cases";
import { developmentRouter } from "../routes/development";
import u21Router from "../routes/u21";
import { runEndSeasonStep } from "../season/end-season";
import { returnNextMatchPlayers } from "../season/u21-return";
import { cutAfterWrites } from "../test-support/cut-db";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { promotePlayerFromU21, sendPlayerToU21 } from "./u21-moves";
import { olderPlayersView, requestOlderPlayers } from "./u21-older-players";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const SENIOR = "l-Prachatice";
const YOUTH = "l-u21";
const TODAY = "2027-01-11T16:00:00.000Z";
/** Kola U21, která tým čekají: číslo kola a den. */
const ROUNDS: Array<[number, string]> = [[17, "2027-01-14"], [18, "2027-01-18"], [19, "2027-01-21"], [20, "2027-01-25"], [21, "2027-01-28"], [22, "2027-02-01"]];

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

/** Hráč Jan <id>: bez dalších údajů pětadvacetiletý s hodnocením 30, na které v U21 ještě dosáhne. */
const player = (id: string, teamId: string, p: { age?: number; rating?: number } = {}) => db.prepare(
  `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar)
   VALUES (?, ?, 'Jan', ?, ?, 'DEF', ?, '{}', '{}', '{}', '{"condition":100,"morale":50}', '{}')`,
).bind(id, teamId, id, p.age ?? 25, p.rating ?? 30);
const ids = (prefix: string, count: number, from = 1) => Array.from({ length: count }, (_, i) => `${prefix}${i + from}`);
const injure = (playerId: string, days: number) => db.prepare(
  `INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total)
   SELECT 'inj-' || id, id, team_id, 'sval', 'natažený sval', 'lehke', ?, ? FROM players WHERE id = ?`,
).bind(days, days, playerId);

beforeEach(async () => {
  await db.batch(["competition_cases", "competition_officials", "competition_governance", "competition_rules", "season_end_progress", "u21_lineup_rules"]
    .map((table) => db.prepare(`DELETE FROM ${table}`)));
  await clearDistrictDb(db);
  for (const id of ["club", "president", "rival"]) await seedClub(db, { id, players: 0, gameDate: TODAY });
  await db.batch([
    db.prepare("INSERT INTO leagues (id, season_id, district, name, league_type, parent_league_id) VALUES (?, 's-now', 'Prachatice U21', 'Liga U21', 'u21', ?)").bind(YOUTH, SENIOR),
    ...["club", "rival"].map((club) => db.prepare(
      "INSERT INTO teams (id, user_id, village_id, name, league_id, budget, game_date, team_type, parent_team_id) SELECT ?, user_id, village_id, name || ' U21', ?, 0, game_date, 'u21', id FROM teams WHERE id = ?",
    ).bind(`${club}-u21`, YOUTH, club)),
    db.prepare("INSERT INTO competition_governance (league_id, enabled, enabled_from_season) VALUES (?, 1, ?)").bind(SENIOR, SEASON),
    db.prepare("INSERT INTO competition_rules (id, league_id, season_number) VALUES ('r', ?, ?)").bind(SENIOR, SEASON),
    db.prepare("INSERT INTO competition_officials (id, league_id, role, team_id, season_number) VALUES ('o', ?, 'predseda', 'president', ?)").bind(SENIOR, SEASON),
    ...ROUNDS.flatMap(([week, day]) => [
      db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, ?, ?, 'thursday', ?, 'scheduled')")
        .bind(`w${week}`, YOUTH, SEASON, week, `${day}T16:00:00.000Z`),
      db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES (?, ?, ?, ?, 'club-u21', 'rival-u21', 'scheduled')")
        .bind(`m${week}`, YOUTH, `w${week}`, week),
    ]),
    // Áčko: pět hráčů, kteří na U21 dosáhnou, a devět moc dobrých. V U21 osm kluků, nejlepší má 34.
    ...ids("s", 5).map((id) => player(id, "club")),
    ...ids("top", 9).map((id) => player(id, "club", { rating: 50 })),
    ...ids("y", 8).map((id, i) => player(id, "club-u21", { age: 18, rating: 27 + i })),
  ]);
}, 60_000);

const view = async () => (await olderPlayersView(db, "club"))!;
const ask = (playerIds: unknown, message?: unknown) => requestOlderPlayers(db, "club", { playerIds, message });
const lastCase = () => db.prepare("SELECT id, status, payload, club_comment, decide_by, source_key FROM competition_cases ORDER BY rowid DESC LIMIT 1")
  .first<{ id: string; status: string; payload: string; club_comment: string | null; decide_by: string; source_key: string }>();
const decide = async (decision: "grant" | "reject", reason = "") =>
  decideCase(db, { caseId: (await lastCase())!.id, teamId: "president", decision, reason, gameDate: TODAY }, CASE_RULES);
const notices = async () => (await db.prepare("SELECT title, body, action_url FROM notifications WHERE team_id = 'club' ORDER BY rowid")
  .all<{ title: string; body: string; action_url: string }>()).results;
const inU21 = async () => (await db.prepare("SELECT id FROM players WHERE team_id = 'club-u21' AND age > 21 ORDER BY id").all<{ id: string }>()).results.map((r) => r.id);
const flags = (id: string) => db.prepare("SELECT team_id, parent_club_id, next_match_return, u21_return_week FROM players WHERE id = ?").bind(id).first();
const HOME = { team_id: "club", parent_club_id: null, next_match_return: 0, u21_return_week: null };
/** Kolo U21 se odehrálo a hosté, kterým skončila doba, jdou domů. */
const playRound = async (week: number) => {
  await db.prepare("UPDATE season_calendar SET status = 'simulated' WHERE id = ?").bind(`w${week}`).run();
  return returnNextMatchPlayers(db, `w${week}`);
};

describe("koho a kolik si klub smí vyžádat", () => {
  it("s osmi hráči na příští zápas nejvýš tři, nad 21 let a ne lepší než nejlepší z U21", async () => {
    await db.batch([
      player("equal", "club", { rating: 34 }), player("better", "club", { rating: 35 }),
      player("young", "club", { age: 21 }), player("young-banned", "club", { age: 20 }),
      player("guest", "club"), player("banned", "club"), player("hurt", "club"),
      db.prepare("UPDATE players SET loan_from_team_id = 'rival' WHERE id = 'guest'"),
      db.prepare("UPDATE players SET suspended_matches = 1 WHERE id IN ('banned', 'young-banned')"),
      injure("hurt", 1),
    ]);
    const seen = await view();
    expect(seen).toMatchObject({ available: 8, missing: 3, maxPlayers: 3, limitRating: 34, youngInFirstTeam: 1, state: "none", players: [], rejectedReason: null });
    expect(seen.candidates.map((p) => p.id)).toEqual(["equal", ...ids("s", 5)]);
    expect(seen.candidates[0]).toEqual({ id: "equal", name: "Jan equal", age: 25, position: "DEF", rating: 34 });
  });

  it("tolik, kolik chybí do jedenácti, a s jedenácti nikoho", async () => {
    await db.batch(ids("more", 2).map((id) => player(id, "club-u21", { age: 18, rating: 20 })));
    expect(await view()).toMatchObject({ available: 10, missing: 1, maxPlayers: 1 });
    expect(await ask(["s1", "s2"])).toEqual({ ok: false, status: 400, error: "Poslat můžeš nejvýš 1 hráče." });

    await player("last", "club-u21", { age: 18, rating: 20 }).run();
    expect(await view()).toMatchObject({ available: 11, missing: 0, maxPlayers: 0 });
    expect(await ask(["s1"])).toEqual({ ok: false, status: 409, error: "Na příští zápas máš hráčů dost." });
  });

  it("počítá se, kdo může nastoupit v příštím zápase, ne kdo je zraněný dnes", async () => {
    // Zápas je za tři dny: dvoudenní zranění do něj přejde, desetidenní ne.
    await db.batch([injure("y1", 2), injure("y2", 10)]);
    expect(await view()).toMatchObject({ available: 7, missing: 4, maxPlayers: 3 });
  });

  it("hráč z áčka na jeden zápas se do počtu počítá, hranici hodnocení ale nezvedne", async () => {
    await player("prospect", "club", { age: 20, rating: 60 }).run();
    expect(await sendPlayerToU21(db, "club", "prospect", "next_match")).toMatchObject({ ok: true });
    expect(await view()).toMatchObject({ available: 9, missing: 2, limitRating: 34 });
  });

  it("v áčku musí zůstat jedenáct hráčů", async () => {
    await db.prepare("DELETE FROM players WHERE id IN ('top1', 'top2')").run();
    expect(await view()).toMatchObject({ missing: 3, maxPlayers: 1 });
    expect(await ask(["s1", "s2"])).toMatchObject({ ok: false, status: 400 });
    await db.prepare("DELETE FROM players WHERE id = 'top3'").run();
    expect(await view()).toMatchObject({ missing: 3, maxPlayers: 0 });
    expect(await ask(["s1"])).toEqual({ ok: false, status: 409, error: "V áčku musí zůstat aspoň 11 hráčů." });
  });

  it("okres bez vedení soutěže ani klub bez U21 výjimku nemá", async () => {
    await db.prepare("UPDATE competition_governance SET enabled = 0").run();
    expect(await olderPlayersView(db, "club")).toBeNull();
    expect(await ask(["s1"])).toMatchObject({ ok: false, status: 409 });
    await db.prepare("UPDATE competition_governance SET enabled = 1").run();
    expect(await olderPlayersView(db, "president")).toBeNull();
    expect(await requestOlderPlayers(db, "president", { playerIds: ["s1"] })).toMatchObject({ ok: false, status: 404 });
  });

  it("když už U21 letos nic nečeká, není kam hráče poslat", async () => {
    await db.prepare("UPDATE season_calendar SET status = 'simulated'").run();
    expect(await view()).toMatchObject({ missing: 0, maxPlayers: 0 });
    expect(await ask(["s1"])).toEqual({ ok: false, status: 409, error: "U21 už letos žádný zápas nečeká." });
  });
});

describe("žádost", () => {
  it("dostane se k tomu, kdo rozhoduje, i s hráči, počtem a vzkazem", async () => {
    await player("young", "club", { age: 21 }).run();
    expect(await ask(["s2", "s1"], "  Zbylo nás osm.  ")).toEqual({ ok: true, decideBy: "2027-01-14" });
    const row = (await lastCase())!;
    expect(row).toMatchObject({ status: "open", source_key: "91-club", club_comment: "Zbylo nás osm.", decide_by: "2027-01-14" });
    const { open } = await listCases(db, { leagueId: SENIOR, seasonNumber: SEASON, department: "u21", viewerTeamId: "president" }, CASE_RULES);
    expect(open[0]).toMatchObject({ canDecide: true, clubComment: "Zbylo nás osm.", details: { available: 8, youngInFirstTeam: 1 } });
    expect(open[0].details.players).toEqual([
      { id: "s2", name: "Jan s2", age: 25, position: "DEF", rating: 30 }, { id: "s1", name: "Jan s1", age: 25, position: "DEF", rating: 30 },
    ]);
    expect(await view()).toMatchObject({ state: "waiting", decideBy: "2027-01-14", players: [{ id: "s2", name: "Jan s2" }, { id: "s1", name: "Jan s1" }] });
    expect(await ask(["s3"])).toEqual({ ok: false, status: 409, error: "Žádost už čeká na rozhodnutí." });
    expect(await inU21()).toEqual([]);
  });

  it("nesmyslný výběr neprojde", async () => {
    await player("foreign", "rival").run();
    for (const chosen of [undefined, "s1", [], [1], ["s1", "s1"]]) expect(await ask(chosen)).toEqual({ ok: false, status: 400, error: "Vyber hráče, které chceš poslat." });
    expect(await ask(ids("s", 4))).toEqual({ ok: false, status: 400, error: "Poslat můžeš nejvýš 3 hráče." });
    for (const stranger of ["top1", "foreign", "y1", "nobody"]) expect(await ask(["s1", stranger])).toMatchObject({ ok: false, status: 400 });
    expect(await lastCase()).toBeNull();
  });

  it("zamítnutá se nepočítá, povolená je jednou za sezónu", async () => {
    await ask(["s1"]);
    expect(await decide("reject", "V áčku máte dost mladých.")).toEqual({ ok: true });
    expect(await notices()).toEqual([{ title: "Výjimka pro U21 zamítnuta", body: "Důvod: V áčku máte dost mladých.", action_url: "/u21" }]);
    expect(await view()).toMatchObject({ state: "none", rejectedReason: "V áčku máte dost mladých." });

    expect(await ask(["s1"])).toMatchObject({ ok: true });
    expect(await decide("grant")).toEqual({ ok: true });
    expect(await view()).toMatchObject({ state: "running", rejectedReason: null });
    expect(await ask(["s2"])).toEqual({ ok: false, status: 409, error: "Výjimku už klub letos měl." });
    await promotePlayerFromU21(db, "club", "s1");
    expect(await view()).toMatchObject({ state: "used", players: [] });
    expect(await ask(["s2"])).toEqual({ ok: false, status: 409, error: "Výjimku už klub letos měl." });
  });
});

describe("po povolení", () => {
  it("jdou hráči do U21 na pět kol od příštího", async () => {
    await ask(["s1", "s2"]);
    await decide("grant");
    expect(await inU21()).toEqual(["s1", "s2"]);
    expect(await flags("s1")).toEqual({ team_id: "club-u21", parent_club_id: "club", next_match_return: 1, u21_return_week: 21 });
    expect(await notices()).toEqual([{ title: "Výjimka pro U21 platí", body: "Za U21 teď hrají Jan s1 a Jan s2. Do áčka se vrátí po 21. kole.", action_url: "/u21" }]);
    expect(await view()).toMatchObject({ available: 10, limitRating: 34, state: "running", untilWeek: 21, players: [{ id: "s1", name: "Jan s1" }, { id: "s2", name: "Jan s2" }] });
  });

  it("platí i bez rozhodnutí a ostatní uvidí jména bez hodnocení", async () => {
    await ask(["s1"]);
    expect(await expireCases(db, "2027-01-15T16:00:00.000Z", CASE_RULES)).toBe(1);
    expect(await inU21()).toEqual(["s1"]);
    const { decided } = await listCases(db, { leagueId: SENIOR, seasonNumber: SEASON, department: "u21", viewerTeamId: null }, CASE_RULES);
    expect(decided[0]).toMatchObject({ status: "granted", decidedBy: null });
    expect(decided[0].details).toEqual({ players: [{ id: "s1", name: "Jan s1" }], untilWeek: 21 });
  });

  it("na konci sezóny do posledního kola", async () => {
    await db.prepare("UPDATE season_calendar SET status = 'simulated' WHERE game_week <= 20").run();
    await ask(["s1"]);
    await decide("grant");
    expect(await flags("s1")).toMatchObject({ u21_return_week: 22 });
    expect((await notices())[0].body).toBe("Za U21 teď hraje Jan s1. Do áčka se vrátí po 22. kole.");
  });

  it("kdo mezitím odešel nebo se zranil, zůstane, ostatní jdou", async () => {
    await ask(["s1", "s2", "s3"]);
    await db.batch([db.prepare("UPDATE players SET team_id = 'rival' WHERE id = 's1'"), injure("s2", 20)]);
    expect(await decide("grant")).toEqual({ ok: true });
    expect(await inU21()).toEqual(["s3"]);
    expect(await flags("s1")).toMatchObject({ team_id: "rival", next_match_return: 0 });
    expect((await notices())[0].body).toBe("Za U21 teď hraje Jan s3. Do áčka se vrátí po 21. kole. Jít nemohli: Jan s1 a Jan s2.");
  });

  it("áčku zůstane jedenáct hráčů, i když mezitím někoho prodalo", async () => {
    await ask(["s3", "s1", "s2"]);
    await db.prepare("DELETE FROM players WHERE id IN ('top1', 'top2')").run();
    await decide("grant");
    expect(await inU21()).toEqual(["s3"]);
  });

  it("když nemůže nikdo, žádost propadne a klub smí požádat znovu", async () => {
    await ask(["s1"]);
    await db.prepare("UPDATE players SET suspended_matches = 2 WHERE id = 's1'").run();
    expect(await decide("grant")).toEqual({ ok: true });
    expect((await lastCase())!.status).toBe("closed");
    expect(await notices()).toEqual([{
      title: "Žádost o výjimku propadla", body: "Nikdo z vybraných hráčů už do U21 jít nemohl. Můžeš požádat znovu.", action_url: "/u21",
    }]);
    expect(await view()).toMatchObject({ state: "none" });
    expect(await ask(["s2"])).toMatchObject({ ok: true });
  });

  it("ať se běh utne po kterémkoli zápisu, žádost je buď dál na stole, nebo hotová i s hráči a kolem návratu", async () => {
    await ask(["s1", "s2"]);
    const { id } = (await lastCase())!;
    const seen: string[] = [];
    for (let writes = 0; writes < 8 && !seen.includes("granted"); writes++) {
      await Promise.allSettled([decideCase(cutAfterWrites(db, writes), { caseId: id, teamId: "president", decision: "grant", reason: "", gameDate: TODAY }, CASE_RULES)]);
      const row = (await lastCase())!;
      const { moved = [], untilWeek = null } = JSON.parse(row.payload) as { moved?: Array<{ id: string }>; untilWeek?: number };
      expect([row.status, await inU21(), moved.map((p) => p.id), untilWeek])
        .toEqual(row.status === "granted" ? ["granted", ["s1", "s2"], ["s1", "s2"], 21] : ["open", [], [], null]);
      seen.push(row.status);
    }
    expect(seen.at(-1)).toBe("granted");
  });

  it("žádost z minulé sezóny už nikoho nepřesune", async () => {
    await ask(["s1"]);
    await db.prepare("UPDATE competition_cases SET season_number = ?").bind(SEASON - 1).run();
    await expireCases(db, TODAY, CASE_RULES);
    expect((await lastCase())!.status).toBe("closed");
    expect(await inU21()).toEqual([]);
  });
});

describe("návrat do áčka", () => {
  beforeEach(async () => { await ask(["s1", "s2"]); await decide("grant"); });

  it("po pátém kole, ne dřív, a dvojí běh nic nezmění", async () => {
    for (const week of [17, 18, 19, 20]) expect(await playRound(week)).toBe(0);
    expect(await inU21()).toEqual(["s1", "s2"]);
    expect(await playRound(21)).toBe(2);
    expect(await flags("s1")).toEqual(HOME);
    expect(await playRound(21)).toBe(0);
    expect(await view()).toMatchObject({ state: "used", untilWeek: null, players: [] });
  });

  it("kdyby návrat po pátém kole nevyšel, vrátí je další kolo", async () => {
    for (const week of [17, 18, 19, 20]) await playRound(week);
    expect(await playRound(22)).toBe(2);
  });

  it("kluk poslaný na jeden zápas se vrátí hned po něm", async () => {
    // Zbytek po dřívější výjimce by ho v U21 nesměl držet.
    await player("prospect", "club", { age: 20 }).run();
    await db.prepare("UPDATE players SET u21_return_week = 22 WHERE id = 'prospect'").run();
    await sendPlayerToU21(db, "club", "prospect", "next_match");
    expect(await playRound(17)).toBe(1);
    expect(await flags("prospect")).toEqual(HOME);
    expect(await inU21()).toEqual(["s1", "s2"]);
  });

  it("trenér si je smí stáhnout dřív", async () => {
    expect(await promotePlayerFromU21(db, "club", "s1")).toEqual({ ok: true });
    expect(await flags("s1")).toEqual(HOME);
    expect(await view()).toMatchObject({ state: "running", players: [{ id: "s2", name: "Jan s2" }] });
  });
});

describe("rozhraní", () => {
  const app = new Hono<{ Bindings: Bindings }>();
  app.route("/api", u21Router);
  app.route("/api", developmentRouter);
  const call = async (path: string, userId: string, body?: unknown) => {
    const env = { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId, teamId: null }) } } as unknown as Bindings;
    const res = await app.request(`/api/teams/club/u21/${path}`, {
      method: body ? "POST" : "GET", headers: { Authorization: "Bearer x", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
    }, env);
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };

  it("výjimku vidí a žádá o ni jen majitel klubu", async () => {
    expect((await call("older-players", "u-rival")).status).toBe(403);
    expect((await call("older-players", "u-rival", { playerIds: ["s1"] })).status).toBe(403);
    expect((await call("older-players", "u-club")).body.olderPlayers).toMatchObject({ available: 8, state: "none" });
    expect(await call("older-players", "u-club", { playerIds: [] })).toEqual({ status: 400, body: { error: "Vyber hráče, které chceš poslat." } });
    expect(await call("older-players", "u-club", { playerIds: ["s1"] })).toEqual({ status: 200, body: { ok: true, decideBy: "2027-01-14" } });
  });

  it("kádr U21 řekne, po kterém kole se host vrátí, a prognóza rozvoje ho mezi kluky nepočítá", async () => {
    await ask(["s1"]);
    await decide("grant");
    const squad = (await call("players", "u-club")).body.players as Array<{ id: string; u21_return_week: number | null }>;
    expect(squad.find((p) => p.id === "s1")?.u21_return_week).toBe(21);
    expect(squad.find((p) => p.id === "y1")?.u21_return_week).toBeNull();
    const growth = (await call("rozvoj", "u-club")).body.hraci as Array<{ id: string }>;
    expect(growth.map((p) => p.id).sort()).toEqual(ids("y", 8));
  });
});

/** Závěr sezóny po sobě nechá řádky i v tabulkách, které úklid mezi testy nezná, proto běží poslední. */
describe("konec sezóny", () => {
  it("vrátí hosty před stárnutím, zestárnou jednou a s áčkem", async () => {
    await ask(["s1", "s2"]);
    await decide("grant");
    await db.batch([
      db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('sen', ?, ?, 1, 'monday', '2027-02-01T17:00:00.000Z', 'simulated')").bind(SENIOR, SEASON),
      db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, home_score, away_score, status) VALUES ('ms', ?, 'sen', 1, 'club', 'rival', 1, 0, 'simulated')").bind(SENIOR),
      ...["finalize", "rewards", "awards", "archive"].map((phase) => db.prepare(
        "INSERT INTO season_end_progress (league_id, season_number, phase, status) VALUES (?, ?, ?, 'done')").bind(SENIOR, SEASON, phase)),
    ]);
    expect(await runEndSeasonStep(db, undefined, { force: true })).toMatchObject({ leagueId: SENIOR, phase: "departures", status: "done" });
    expect(await inU21()).toEqual([]);
    const ages = (await db.prepare("SELECT id, age FROM players WHERE id IN ('s1', 's2', 's3') ORDER BY id").all()).results;
    expect(ages).toEqual([{ id: "s1", age: 26 }, { id: "s2", age: 26 }, { id: "s3", age: 26 }]);
  });
});
