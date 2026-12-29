/**
 * Přání trenéra k sestavě U21 na skutečné D1 (Miniflare, všechny migrace): co karta ukáže,
 * co jde uložit, kdo se k tomu dostane a co napíše upozornění den před zápasem.
 * A záložka Rozbor: nejsilnější jedenáctka a koho doplnit (analysis/u21-analysis.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { previewAutoEleven } from "@okresni-masina/shared";
import { createSession } from "../auth/session";
import type { Bindings } from "../index";
import { buildMatchPlayers, createAutoLineup } from "../multiplayer/match-runner";
import { wipeAiClubForNewcomer } from "../ai-clubs/overwrite";
import { remindNextMatch } from "../season/team-day";
import type { U21LineupView } from "../services/u21-lineup";
import type { U21Analysis } from "../analysis/u21-analysis";
import u21Router from "./u21";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", u21Router);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let coach: string;
let rival: string;

const TODAY = "2026-12-27T17:00:00.000Z";
const MATCH = { calendarId: "u21-next", scheduledAt: "2026-12-30T17:00:00.000Z" };
const SKILLS = JSON.stringify({ speed: 40, technique: 40, shooting: 40, passing: 40, heading: 40, defense: 40, stamina: 40, strength: 40, vision: 40, creativity: 40, setPieces: 40, goalkeeping: 20 });

const headers = (token?: string) => ({ "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) });
const load = async (token: string | undefined = coach, teamId = "club") => {
  const res = await app.request(`/api/teams/${teamId}/u21/lineup`, { headers: headers(token) }, env);
  return { status: res.status, body: await res.json() as U21LineupView & { error?: string } };
};
const save = async (body: unknown, token: string | undefined = coach, teamId = "club") => {
  const res = await app.request(`/api/teams/${teamId}/u21/lineup`, { method: "PUT", headers: headers(token), body: JSON.stringify(body) }, env);
  return { status: res.status, body: await res.json() as { ok?: boolean; error?: string } };
};
/** Minuty hráče v jediném odehraném zápase U21 (m1, 23. 12.). */
const played = (playerId: string, minutes: number) => db.prepare(
  "INSERT INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, 'm1', ?, 'club-u21', ?)",
).bind(`s-${playerId}`, playerId, minutes);
const injure = (playerId: string, days: number, leave = 0) => db.prepare(
  `INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total, osobni_volno)
   VALUES (?, ?, 'club-u21', 'sval', 'natažený sval', 'lehke', ?, ?, ?)`,
).bind(`inj-${playerId}`, playerId, days, days, leave).run();

beforeAll(async () => {
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"], kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  db = await mf.getD1Database("DB") as unknown as D1Database;
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-coach', 'coach@example.test', 'x'), ('u-rival', 'rival@example.test', 'x')"),
    db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES ('v1', 'Lhota', 'Prachatice', 'Jihočeský', 300, 'village', 49, 14)"),
    db.prepare("INSERT OR IGNORE INTO seasons (id, number) VALUES ('s1', 1)"),
    db.prepare("INSERT INTO leagues (id, season_id, district, name) VALUES ('L-u21', (SELECT id FROM seasons WHERE number = 1), 'Prachatice', 'Okresní přebor U21')"),
    db.prepare(`INSERT INTO teams (id, user_id, village_id, name, game_date, team_type) VALUES
      ('club', 'u-coach', 'v1', 'Sokol Lhota', ?1, 'senior'), ('rival', 'u-rival', 'v1', 'FK Zbytiny', ?1, 'senior')`).bind(TODAY),
    db.prepare(`INSERT INTO teams (id, user_id, village_id, name, league_id, game_date, team_type, parent_team_id) VALUES
      ('club-u21', 'u-coach', 'v1', 'Sokol Lhota U21', 'L-u21', ?1, 'u21', 'club'), ('rival-u21', 'u-rival', 'v1', 'FK Zbytiny U21', 'L-u21', ?1, 'u21', 'rival')`).bind(TODAY),
    db.prepare(`INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES
      ('u21-played', 'L-u21', 1, 1, 'wednesday', '2026-12-23T17:00:00.000Z', 'simulated'), (?, 'L-u21', 1, 2, 'wednesday', ?, 'scheduled'),
      ('u21-later', 'L-u21', 1, 3, 'sunday', '2027-01-03T17:00:00.000Z', 'scheduled'),
      ('u21-stale', 'L-u21', 0, 9, 'wednesday', '2026-07-15T16:00:00.000Z', 'scheduled'),
      ('u21-stale-locked', 'L-u21', 0, 10, 'wednesday', '2026-07-22T16:00:00.000Z', 'lineup_locked')`).bind(MATCH.calendarId, MATCH.scheduledAt),
    db.prepare(`INSERT INTO matches (id, league_id, calendar_id, home_team_id, away_team_id, status) VALUES
      ('m1', 'L-u21', 'u21-played', 'club-u21', 'rival-u21', 'simulated'), ('m2', 'L-u21', 'u21-next', 'rival-u21', 'club-u21', 'scheduled'),
      ('m3', 'L-u21', 'u21-later', 'club-u21', 'rival-u21', 'scheduled'),
      ('m-stale', 'L-u21', 'u21-stale', 'club-u21', 'rival-u21', 'scheduled')`),
  ]);
  coach = await createSession(env.SESSION_KV, "u-coach", "coach@example.test", null);
  rival = await createSession(env.SESSION_KV, "u-rival", "rival@example.test", null);
}, 180_000);
afterAll(async () => { await mf.dispose(); });

/** Kádr přesně na 4-4-2 a v každé řadě jeden slabý navíc. Číslo v id = pořadí podle hodnocení. */
const SQUAD: Record<string, number[]> = { GK: [40, 20], DEF: [50, 48, 46, 44, 21], MID: [55, 52, 51, 49, 22], FWD: [60, 58, 23] };
beforeEach(async () => {
  await db.batch([
    ...["match_player_stats", "lineups", "injuries", "messages", "conversations", "notifications", "players", "u21_lineup_rules"].map((t) => db.prepare(`DELETE FROM ${t}`)),
    db.prepare("UPDATE teams SET user_id = 'u-coach', formation_familiarity = NULL WHERE id IN ('club', 'club-u21')"),
    db.prepare("UPDATE teams SET game_date = ?").bind(TODAY),
    db.prepare("UPDATE season_calendar SET status = 'scheduled' WHERE id IN ('u21-next', 'u21-later')"),
    ...Object.entries(SQUAD).flatMap(([position, ratings]) => ratings.map((rating, i) => db.prepare(
      `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar, status)
       VALUES (?, 'club-u21', 'Jan', ?, 18, ?, ?, ?, '{"height":180,"weight":75,"preferredFoot":"right"}', '{"workRate":60}', '{"morale":60,"condition":90}', '{}', 'active')`,
    ).bind(`${position}-${i}`, `${position}${i}`, position, rating, SKILLS))),
    db.prepare(`INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar, status)
       VALUES ('stranger', 'rival-u21', 'Petr', 'Cizí', 18, 'MID', 50, ?, '{}', '{}', '{}', '{}', 'active')`).bind(SKILLS),
  ]);
});

// V kalendáři zůstávají neodehraná kola minulých sezón (u21-stale), na produ jich má každá liga U21 pět.
describe("karta Sestava U21", () => {
  it("bez přání ukáže prázdný výběr, nejbližší zápas a celý kádr", async () => {
    await db.prepare("UPDATE teams SET formation_familiarity = '{\"4-4-2\":20,\"4-3-3\":55}' WHERE id = 'club-u21'").run();
    const { status, body } = await load();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      formation: null, mustPlay: [], usualFormation: "4-3-3",
      match: { scheduledAt: MATCH.scheduledAt, opponent: "FK Zbytiny U21" },
    });
    expect(body.squad).toHaveLength(15);
    expect(body.squad.find((p) => p.id === "MID-0")).toEqual({
      id: "MID-0", firstName: "Jan", lastName: "MID0", age: 18, position: "MID", rating: 55, absence: null, recentShare: 0,
    });
    expect(body.priority).toBe("result");
  });

  it("volba, jestli hrát na výsledek, nebo dát šanci všem, se uloží, a uložení bez ní ji nechá být", async () => {
    expect((await save({ formation: null, mustPlay: [], priority: "chances" })).status).toBe(200);
    expect((await load()).body.priority).toBe("chances");
    expect((await save({ formation: "4-3-3", mustPlay: ["DEF-4"] })).status).toBe(200);
    expect((await load()).body).toMatchObject({ formation: "4-3-3", mustPlay: ["DEF-4"], priority: "chances" });
    expect((await save({ formation: null, mustPlay: [], priority: "result" })).status).toBe(200);
    expect((await load()).body.priority).toBe("result");
  });

  it("u každého hráče řekne, jaký díl zápasů za čtyři týdny odehrál, i u hosta z áčka nad 21 let", async () => {
    await db.prepare("UPDATE players SET age = 27 WHERE id = 'MID-1'").run();
    await db.batch([played("FWD-0", 90), played("FWD-1", 45), played("MID-1", 60)]);
    const share = Object.fromEntries((await load()).body.squad.map((p) => [p.id, p.recentShare]));
    expect(share).toMatchObject({ "FWD-0": 1, "FWD-1": 0.5, "FWD-2": 0 });
    expect(share["MID-1"]).toBeCloseTo(2 / 3, 6);
  });

  it("uložený výběr se vrátí a jde ho změnit i zrušit", async () => {
    expect(await save({ formation: "3-5-2", mustPlay: ["DEF-4", "MID-4"] })).toEqual({ status: 200, body: { ok: true } });
    expect((await load()).body).toMatchObject({ formation: "3-5-2", mustPlay: ["DEF-4", "MID-4"] });
    expect((await save({ formation: null, mustPlay: [] })).status).toBe(200);
    expect((await load()).body).toMatchObject({ formation: null, mustPlay: [] });
  });

  it("kdo z U21 odešel, z výběru zmizí", async () => {
    await save({ formation: null, mustPlay: ["DEF-4", "MID-4"] });
    await db.prepare("UPDATE players SET team_id = 'club' WHERE id = 'DEF-4'").run();
    expect((await load()).body.mustPlay).toEqual(["MID-4"]);
  });

  it("řekne, kdo v příštím zápase nemůže a proč; kdo se do zápasu uzdraví, může", async () => {
    // Zápas je za tři dny: třídenní zranění do něj přejde, čtyřdenní ne.
    await injure("DEF-0", 3);
    await injure("DEF-1", 4);
    await injure("MID-0", 9, 1);
    await db.prepare("UPDATE players SET suspended_matches = 1 WHERE id = 'FWD-0'").run();
    const { body } = await load();
    const absence = Object.fromEntries(body.squad.filter((p) => p.absence).map((p) => [p.id, p.absence]));
    expect(absence).toEqual({ "DEF-1": "injury", "MID-0": "leave", "FWD-0": "suspension" });
  });

  it("den před zápasem počítá i s omluvenkou ze skupiny", async () => {
    await excuse("MID-1");
    const { body } = await load();
    expect(body.squad.filter((p) => p.absence).map((p) => [p.id, p.absence])).toEqual([["MID-1", "excuse"]]);
  });

  it("bez dalšího zápasu ukáže kádr a výběr jde uložit", async () => {
    await db.prepare("UPDATE season_calendar SET status = 'simulated'").run();
    const { body } = await load();
    expect(body.match).toBeNull();
    expect(body.squad).toHaveLength(15);
    expect((await save({ formation: null, mustPlay: ["MID-4"] })).status).toBe(200);
  });
});

describe("co uložit nejde", () => {
  it.each([
    ["neznámá formace", { formation: "2-3-5", mustPlay: [] }, "Neplatná formace."],
    ["chybí výběr", { formation: null }, "Neplatný výběr hráčů."],
    ["výběr není seznam", { formation: null, mustPlay: "DEF-4" }, "Neplatný výběr hráčů."],
    ["stejný hráč dvakrát", { formation: null, mustPlay: ["DEF-4", "DEF-4"] }, "Neplatný výběr hráčů."],
    ["šest hráčů", { formation: null, mustPlay: ["DEF-0", "DEF-1", "DEF-2", "DEF-3", "DEF-4", "MID-0"] }, "Vybrat jde nejvýš 5 hráčů."],
    ["dva brankáři", { formation: null, mustPlay: ["GK-0", "GK-1"] }, "Brankáře můžeš vybrat jen jednoho."],
    ["hráč jiného klubu", { formation: null, mustPlay: ["stranger"] }, "Někdo z vybraných už v U21 není. Obnov stránku a vyber znovu."],
    ["prázdné tělo", null, "Neplatný výběr hráčů."],
    ["neznámá volba", { formation: null, mustPlay: [], priority: "všichni" }, "Neplatná volba, jak se má hrát."],
  ])("%s", async (_name, body, error) => {
    expect(await save(body)).toEqual({ status: 400, body: { error } });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM u21_lineup_rules").first<{ n: number }>())!.n).toBe(0);
  });

  it("během hraného kola se výběr nemění", async () => {
    await db.prepare("UPDATE season_calendar SET status = 'lineup_locked' WHERE id = 'u21-next'").run();
    expect(await save({ formation: null, mustPlay: ["DEF-4"] })).toEqual({ status: 409, body: { error: "Kolo U21 se už hraje, sestavu teď změnit nejde." } });
  });

  it("cizí klub ani nepřihlášený nic nevidí a nic neuloží", async () => {
    expect((await load(rival)).status).toBe(403);
    expect((await load("")).status).toBe(401);
    expect((await save({ formation: null, mustPlay: ["DEF-4"] }, rival)).status).toBe(403);
    expect((await save({ formation: null, mustPlay: ["DEF-4"] }, "")).status).toBe(401);
  });

  it("klub bez U21 dostane 404", async () => {
    await db.prepare("UPDATE teams SET parent_team_id = NULL WHERE id = 'club-u21'").run();
    expect((await load()).status).toBe(404);
    expect((await save({ formation: null, mustPlay: [] })).status).toBe(404);
    await db.prepare("UPDATE teams SET parent_team_id = 'club' WHERE id = 'club-u21'").run();
  });
});

describe("výběr a zápas", () => {
  /** Jedenáctka, se kterou U21 opravdu nastoupí: hráč a jeho místo. */
  const play = async () => {
    await createAutoLineup(db, "club-u21", MATCH.calendarId);
    const row = await db.prepare("SELECT formation, players_data FROM lineups WHERE team_id = 'club-u21'").first<{ formation: string; players_data: string }>();
    const built = await buildMatchPlayers(db, "club-u21", row!.players_data, 0, { matchKey: MATCH.calendarId, autoFormation: row!.formation });
    return { started: built.players.slice(0, 11).map((p) => [built.idMap.get(p.id)!, p.matchPosition as string] as [string, string]) };
  };

  it("náhled na kartě odpovídá jedenáctce, která opravdu nastoupí", async () => {
    await save({ formation: "4-3-3", mustPlay: ["DEF-4", "MID-4", "FWD-2"] });
    await injure("MID-4", 9);
    await db.prepare("UPDATE teams SET game_date = ?").bind(MATCH.scheduledAt).run();
    await excuse("MID-0", MATCH.scheduledAt);
    const { body } = await load();
    const preview = previewAutoEleven(body.squad.map((p) => ({ ...p, available: !p.absence })), body.usualFormation, body);

    const { started } = await play();

    expect(new Map(started)).toEqual(new Map(preview.picks.map((p) => [p.playerId, p.matchPosition])));
    expect(started.map(([id]) => id)).toEqual(expect.arrayContaining(["DEF-4", "FWD-2"]));
    expect(started.map(([id]) => id)).not.toContain("MID-0");
  });

  it("když mají dostat šanci všichni, náhled i zápas nasadí ty, kdo seděli", async () => {
    await save({ formation: "4-4-2", mustPlay: ["MID-0"], priority: "chances" });
    await db.batch(["GK-0", "DEF-0", "DEF-1", "DEF-2", "DEF-3", "MID-0", "MID-1", "MID-2", "MID-3", "FWD-0", "FWD-1"].map((id) => played(id, 90)));
    await db.prepare("UPDATE teams SET game_date = ?").bind(MATCH.scheduledAt).run();
    const { body } = await load();
    const recentShare = Object.fromEntries(body.squad.map((p) => [p.id, p.recentShare]));
    const preview = previewAutoEleven(body.squad.map((p) => ({ ...p, available: !p.absence })), body.usualFormation, { ...body, recentShare });
    const { started } = await play();
    expect(new Map(started)).toEqual(new Map(preview.picks.map((p) => [p.playerId, p.matchPosition])));
    // Z lavičky jdou do hry všichni čtyři náhradníci, opory s odečtem 30 bodů mají pořád víc než 20 a 23.
    const ids = started.map(([id]) => id);
    expect(ids).toEqual(expect.arrayContaining(["GK-1", "DEF-4", "MID-4", "MID-0"]));
    expect(ids).toEqual(expect.arrayContaining(["FWD-0", "FWD-1"]));
  });

  it("nový trenér převzatého klubu výběr ani vybavení po předchůdci nezdědí", async () => {
    await save({ formation: "4-3-3", mustPlay: ["DEF-4"] });
    await db.prepare("INSERT INTO equipment (id, team_id, balls) VALUES ('e-club', 'club', 3), ('e-u21', 'club-u21', 2), ('e-rival', 'rival-u21', 2)").run();
    await wipeAiClubForNewcomer(db, "club", { previousName: "Sokol Lhota", now: new Date(TODAY) });
    expect((await db.prepare("SELECT COUNT(*) AS n FROM u21_lineup_rules").first<{ n: number }>())!.n).toBe(0);
    // Vybavení začíná od nuly áčku i rezervě, cizí zůstane.
    expect((await db.prepare("SELECT team_id FROM equipment").all<{ team_id: string }>()).results).toEqual([{ team_id: "rival-u21" }]);
  });

  it("nový trenér převzatého klubu nezdědí ani to, co kluci chtěli po předchůdci a co jim slíbil", async () => {
    const life = async (id: string) => JSON.parse((await db.prepare("SELECT life_context FROM players WHERE id = ?").bind(id).first<{ life_context: string }>())!.life_context);
    const wish = (teamId: string) => ({
      firstTeamPlea: { teamId, day: "2026-12-26", count: 1 },
      leftOutSulk: { since: "2026-12-26", until: "2027-01-02", matchId: "m1", teamId, reason: "wants_first_team" },
    });
    await db.batch([
      ...[["MID-0", "club-u21"], ["stranger", "rival-u21"]].map(([id, teamId]) =>
        db.prepare("UPDATE players SET life_context = json_patch(life_context, ?) WHERE id = ?").bind(JSON.stringify(wish(teamId)), id)),
      db.prepare(`INSERT OR REPLACE INTO coach_commitments (id, team_id, player_id, kind, made_at, due_at) VALUES
        ('own', 'club', 'MID-0', 'first_team', '2026-12-26T10:00:00Z', '2027-01-05T10:00:00Z'), ('foreign', 'rival', 'stranger', 'first_team', '2026-12-26T10:00:00Z', '2027-01-05T10:00:00Z')`),
    ]);
    await wipeAiClubForNewcomer(db, "club", { previousName: "Sokol Lhota", now: new Date(TODAY) });
    expect(await life("MID-0")).toEqual({ morale: 60, condition: 90 });
    expect(await life("stranger")).toMatchObject(wish("rival-u21"));
    expect((await db.prepare("SELECT id FROM coach_commitments").all<{ id: string }>()).results).toEqual([{ id: "foreign" }]);
  });
});

describe("rozbor U21", () => {
  const analyse = async (token: string | undefined = coach) => {
    const res = await app.request("/api/teams/club/u21/analysis", { headers: headers(token) }, env);
    return { status: res.status, body: await res.json() as U21Analysis };
  };
  const inEleven = (body: U21Analysis) => body.eleven.spots.map((s) => s.player?.id);
  const plain = (parts: U21Analysis["needs"][number]["text"]) => parts.map((p) => (p.kind === "text" ? p.text : p.name)).join("");
  /** Hráč áčka klubu, `over` = sloupce navíc. */
  const addSenior = (id: string, position: string, rating: number, over: Record<string, number | string> = {}) => {
    const row = {
      id, team_id: "club", first_name: "Petr", last_name: id, age: 19, position, overall_rating: rating, skills: SKILLS,
      physical: "{}", personality: "{}", life_context: "{}", avatar: "{}", status: "active", ...over,
    };
    return db.prepare(`INSERT INTO players (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`)
      .bind(...Object.values(row)).run();
  };
  /** Nejsilnější jedenáctka áčka: starší hráči, které do U21 poslat nejde. */
  const addFirstTeam = async () => {
    for (const [i, position] of ["GK", "DEF", "DEF", "DEF", "DEF", "MID", "MID", "MID", "MID", "FWD", "FWD"].entries()) {
      await addSenior(`opora-${i}`, position, 80, { age: 27 });
    }
  };

  it("jedenáctku a koho doplnit ukáže i bez asistenta, srovnání s ligou ne", async () => {
    await db.prepare("DELETE FROM players WHERE id IN ('GK-1', 'FWD-2')").run();
    const { status, body } = await analyse();
    expect(status).toBe(200);
    expect(body.analysis).toEqual({ status: "locked" });
    expect(body.eleven).toMatchObject({ formation: "4-4-2", average: 50 });
    expect(inEleven(body)).toEqual(["GK-0", "DEF-0", "DEF-1", "DEF-2", "DEF-3", "MID-0", "MID-1", "MID-2", "MID-3", "FWD-0", "FWD-1"]);
    expect(body.needs.map((n) => [n.line, n.kind])).toEqual([["GK", "thin"], ["FWD", "thin"]]);
  });

  it("je to jedenáctka, kterou by hra postavila, když mohou všichni zdraví", async () => {
    await save({ formation: "3-5-2", mustPlay: [] });
    await createAutoLineup(db, "club-u21", MATCH.calendarId);
    const row = await db.prepare("SELECT formation, players_data FROM lineups WHERE team_id = 'club-u21'").first<{ formation: string; players_data: string }>();
    const { body } = await analyse();
    expect(body.eleven.formation).toBe(row!.formation);
    expect(new Set(inEleven(body))).toEqual(new Set((JSON.parse(row!.players_data) as Array<{ playerId: string }>).map((p) => p.playerId)));
  });

  it("zraněný v ní není, hráč s volnem nebo stopkou ano, „Musí hrát“ ji nemění", async () => {
    await save({ formation: null, mustPlay: ["DEF-4"] });
    await injure("FWD-0", 5);
    await injure("DEF-0", 5, 1);
    await db.prepare("UPDATE players SET suspended_matches = 2 WHERE id = 'MID-0'").run();
    const ids = inEleven((await analyse()).body);
    expect(ids).not.toContain("FWD-0");
    expect(ids).not.toContain("DEF-4");
    expect(ids).toEqual(expect.arrayContaining(["DEF-0", "MID-0"]));
  });

  it("z áčka nabídne jen toho, koho jde do U21 poslat a áčko ho nepotřebuje v základu", async () => {
    await db.prepare("DELETE FROM players WHERE id IN ('GK-0', 'GK-1')").run();
    await addFirstTeam();
    await addSenior("jednicka", "GK", 85);
    await addSenior("vhodny", "GK", 45);
    await addSenior("hostujici", "GK", 44, { loan_from_team_id: "rival" });
    await addSenior("stary", "GK", 60, { age: 22 });
    await addSenior("trest", "GK", 60, { suspended_matches: 1 });
    await addSenior("vraci-se", "GK", 60, { next_match_return: 1 });
    await addSenior("odesel", "GK", 60, { status: "released" });
    await addSenior("zraneny", "GK", 60);
    await injure("zraneny", 6);
    const { body } = await analyse();
    expect(body.needs[0]).toMatchObject({ line: "GK", kind: "missing", label: "Chybí brankář" });
    expect(plain(body.needs[0].seniors)).toBe("Z áčka jde poslat: Petr vhodny (45) nebo Petr hostujici (44).");
  });

  it("hráče, které trenér staví do základu áčka, nenabízí, ani když jsou slabší", async () => {
    await db.prepare("DELETE FROM players WHERE id IN ('GK-0', 'GK-1')").run();
    await addFirstTeam();
    await addSenior("v-zakladu", "GK", 50);
    await addSenior("na-lavicce", "GK", 45);
    await addSenior("drive-v-zakladu", "GK", 40);
    const saveSeniors = (id: string, playerId: string, isAuto: number, submittedAt: string) => db.prepare(
      "INSERT INTO lineups (id, team_id, calendar_id, players_data, bench_data, is_auto, submitted_at) VALUES (?, 'club', ?, ?, '[\"na-lavicce\"]', ?, ?)",
    ).bind(id, id, JSON.stringify([{ playerId, matchPosition: "GK" }]), isAuto, submittedAt).run();
    await saveSeniors("starsi", "drive-v-zakladu", 0, "2026-12-01T10:00:00Z");
    await saveSeniors("posledni", "v-zakladu", 0, "2026-12-20T10:00:00Z");
    await saveSeniors("automat", "na-lavicce", 1, "2026-12-24T10:00:00Z");
    expect(plain((await analyse()).body.needs[0].seniors)).toBe("Z áčka jde poslat: Petr na-lavicce (45) nebo Petr drive-v-zakladu (40).");
  });

  it("asistent srovnává s ligou tu samou jedenáctku", async () => {
    await save({ formation: "3-5-2", mustPlay: [] });
    await db.batch([
      db.prepare(`INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, age, coaching, judgement, communication, weekly_wage, signing_fee, avatar)
        VALUES ('assistant', 'Prachatice', 'club', 'asistent', 'učitel', 'Karel', 'Malý', 50, 20, 20, 20, 500, 0, '{}')`),
      ...Array.from({ length: 11 }, (_, i) => db.prepare(
        `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar, status)
         VALUES (?, 'rival-u21', 'Ota', ?, 18, ?, 40, ?, '{"height":180,"weight":75}', '{"workRate":60}', '{}', '{}', 'active')`,
      ).bind(`rival-${i}`, `Soupeř${i}`, i === 0 ? "GK" : i < 5 ? "DEF" : i < 9 ? "MID" : "FWD", SKILLS)),
    ]);
    const { body } = await analyse();
    await db.prepare("DELETE FROM staff_members").run();
    if (body.analysis.status !== "ready") throw new Error(`čekal jsem rozbor, přišlo ${body.analysis.status}`);
    expect(body.eleven.formation).toBe("3-5-2");
    expect(body.analysis.basis.formation).toBe("3-5-2");
    const starters = body.analysis.lineTables.flatMap((t) => t.players.filter((p) => p.starter).map((p) => p.id));
    expect(new Set(starters)).toEqual(new Set(inEleven(body)));
  });

  it("s méně než jedenácti zdravými asistent srovnání vynechá, zbytek zůstane", async () => {
    await db.prepare("DELETE FROM players WHERE team_id = 'club-u21' AND position = 'MID'").run();
    const { body } = await analyse();
    expect(body.eleven.spots.filter((s) => !s.player)).toHaveLength(1);
    expect(body.needs[0]).toMatchObject({ line: "MID", kind: "missing" });
  });

  it("vidí ho jen majitel klubu, který U21 má", async () => {
    expect((await analyse(rival)).status).toBe(403);
    expect((await analyse("")).status).toBe(401);
    await db.prepare("UPDATE teams SET parent_team_id = NULL WHERE id = 'club-u21'").run();
    expect((await analyse()).status).toBe(404);
    await db.prepare("UPDATE teams SET parent_team_id = 'club' WHERE id = 'club-u21'").run();
  });
});

describe("upozornění den před zápasem", () => {
  const remind = async () => {
    await remindNextMatch({ DB: db }, { id: "club-u21", team_type: "u21" }, "FK Zbytiny U21", { ...MATCH, gameDate: "2026-12-29T17:00:00.000Z" });
    return (await db.prepare("SELECT team_id, body FROM notifications").all<{ team_id: string; body: string }>()).results;
  };

  it("bez výběru skládá sestavu hra", async () => {
    await everyoneComes();
    expect(await remind()).toEqual([{ team_id: "club", body: "Zápas proti FK Zbytiny U21. Sestava se složí sama." }]);
  });

  it("jen s formací řekne, co se hraje", async () => {
    await everyoneComes();
    await save({ formation: "3-5-2", mustPlay: [] });
    expect((await remind())[0].body).toBe("Zápas proti FK Zbytiny U21. Hraje se 3-5-2, sestava se složí sama.");
  });

  it("vyjmenuje vybrané a řekne, kdo nemůže", async () => {
    await excuse("MID-4");
    await save({ formation: null, mustPlay: ["DEF-4", "FWD-2", "MID-4", "MID-0"] });
    // Zítra bude jednodenní zranění pryč, dvoudenní ne.
    await injure("DEF-4", 1);
    await injure("MID-0", 2);
    expect((await remind())[0].body).toBe("Zápas proti FK Zbytiny U21. V základu: FWD2 a DEF4. Nemůže: MID0 (zranění) a MID4 (omluvenka).");
  });

  it("dva stejná příjmení odliší křestním jménem", async () => {
    await everyoneComes();
    await db.batch([
      db.prepare("UPDATE players SET first_name = 'Adam', last_name = 'Novák' WHERE id = 'DEF-4'"),
      db.prepare("UPDATE players SET last_name = 'Novák' WHERE id = 'MID-4'"),
    ]);
    await save({ formation: null, mustPlay: ["DEF-4"] });
    expect((await remind())[0].body).toBe("Zápas proti FK Zbytiny U21. V základu: Adam Novák.");
  });
});

/** Skupina zápasu: všichni přijdou, jen `playerId` se omluví. Den předem, ať se losuje podle zpráv, ne náhodně. */
async function excuse(playerId: string | null, gameDate = "2026-12-29T17:00:00.000Z") {
  const reply = (id: string) => JSON.stringify({ type: "attendance", response: id === playerId ? "no" : "yes", calendarId: MATCH.calendarId });
  const ids = Object.entries(SQUAD).flatMap(([position, ratings]) => ratings.map((_, i) => `${position}-${i}`));
  await db.batch([
    db.prepare("UPDATE teams SET game_date = ?").bind(gameDate),
    db.prepare("INSERT INTO conversations (id, team_id, type, title) VALUES ('group', 'club-u21', 'squad_group', '⚽ vs FK Zbytiny U21')"),
    ...ids.map((id) => db.prepare(
      "INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at) VALUES (?, 'group', 'player', ?, ?, 'Nemůžu, mám brigádu.', ?, '2026-12-29 05:00:00')",
    ).bind(`msg-${id}`, id, id, reply(id))),
  ]);
}
const everyoneComes = () => excuse(null);
