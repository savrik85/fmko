/**
 * Nový trenér a zápasy z doby před ním (prod 2026-12-29).
 *
 * Trenér převzal TJ Jitex Albrechtice v 16:02, zápas s Kluky se hrál dopoledne. Hejpetr mu večer
 * vyčetl „proti Klukům jsem nebyl ani na lavičce“. Uhlíř z Mirotic se zlobil za Kovářov: kolo
 * z listopadu, které hra dopočítala až po příchodu trenéra. Ani jeden zápas trenér nestavěl.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";

vi.mock("../stats/standings", () => ({ calculateStandings: vi.fn(async () => []) }));

import { loadLastMatchContext, loadPlayerSnapshot, loadTeamContext } from "./ai-player-spawn";
import { buildSystemPrompt } from "./ai-player-chat";
import { getScenarioById, type PlayerSnapshot } from "./ai-player-scenarios";
import { loadCoachSince } from "./coach-tenure";

let miniflare: Miniflare;
let db: D1Database;

const LINEUP = JSON.stringify({ starters: [{ id: "someone" }], subs: [] });

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
  for (const sql of [
    "CREATE TABLE villages (id TEXT PRIMARY KEY, name TEXT, size TEXT, district TEXT)",
    "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, village_id TEXT, league_id TEXT, team_type TEXT, parent_team_id TEXT, game_date TEXT)",
    "CREATE TABLE managers (id TEXT PRIMARY KEY, user_id TEXT, team_id TEXT, name TEXT, created_at TEXT)",
    "CREATE TABLE season_calendar (id TEXT PRIMARY KEY, scheduled_at TEXT, status TEXT)",
    "CREATE TABLE matches (id TEXT PRIMARY KEY, calendar_id TEXT, home_team_id TEXT, away_team_id TEXT, home_score INTEGER, away_score INTEGER, status TEXT, simulated_at TEXT, home_lineup_data TEXT, away_lineup_data TEXT, absences TEXT, created_at TEXT)",
    "CREATE TABLE match_player_stats (match_id TEXT, player_id TEXT, minutes_played INTEGER, goals INTEGER, assists INTEGER, yellow_cards INTEGER, red_cards INTEGER, rating REAL)",
    "CREATE TABLE players (id TEXT PRIMARY KEY, team_id TEXT, first_name TEXT, last_name TEXT, status TEXT, overall_rating INTEGER)",
    "CREATE TABLE conversations (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT)",
    "CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, sender_type TEXT, sender_id TEXT, body TEXT, metadata TEXT, sent_at TEXT)",
    "CREATE TABLE cup_competitions (id TEXT PRIMARY KEY, name TEXT)",
    "CREATE TABLE cup_teams (id TEXT PRIMARY KEY, cup_id TEXT, team_id TEXT, name TEXT)",
    `CREATE TABLE cup_matches (id TEXT PRIMARY KEY, cup_id TEXT, round INTEGER, home_cup_team_id TEXT, away_cup_team_id TEXT,
      home_score INTEGER, away_score INTEGER, home_pens INTEGER, away_pens INTEGER, status TEXT, scheduled_at TEXT, simulated_at TEXT,
      home_lineup_data TEXT, away_lineup_data TEXT, absences TEXT)`,
  ]) await db.prepare(sql).run();

  const team = (id: string, name: string, type = "main", parent: string | null = null) =>
    db.prepare("INSERT INTO teams VALUES (?, ?, NULL, NULL, ?, ?, '2026-12-29')").bind(id, name, type, parent);
  const coach = (teamId: string, since: string, userId = `u-${teamId}`) =>
    db.prepare("INSERT INTO managers VALUES (?, ?, ?, ?, ?)").bind(`m-${teamId}`, userId, teamId, `Trenér ${teamId}`, since);
  const round = (id: string, at: string) => db.prepare("INSERT INTO season_calendar VALUES (?, ?, 'simulated')").bind(id, at);
  // Soupeř je vždycky „rival“ venku, sestava domácích je uložená (hráč z testů v ní není).
  const match = (id: string, home: string, score: [number, number], playedAt: string, calendarId: string | null = null) =>
    db.prepare("INSERT INTO matches VALUES (?, ?, ?, 'rival', ?, ?, 'simulated', ?, ?, NULL, NULL, NULL)")
      .bind(id, calendarId, home, score[0], score[1], playedAt, LINEUP);

  await db.batch([
    team("rival", "FK IPD Kluky"),
    // Albrechtice: zápas dopoledne, trenér přišel odpoledne.
    team("jitex", "TJ Jitex Albrechtice"), coach("jitex", "2026-12-29 16:02:44"),
    match("jitex-1", "jitex", [0, 0], "2026-12-29T09:37:00Z"),
    match("jitex-0", "jitex", [0, 3], "2026-12-28T17:05:00Z"),
    // Mirotice: listopadové kolo dopočítané až po příchodu trenéra.
    team("mirotice", "FC AISIN Mirotice"), coach("mirotice", "2026-12-29 06:21:08"),
    round("old-round", "2026-11-26T17:00:00.000Z"),
    match("mirotice-late", "mirotice", [1, 4], "2026-12-29T09:36:32Z", "old-round"),
    // Poříčí: dnešní kolo už pod novým trenérem, stará kola se dopočítala až po něm.
    team("porici", "FK Jatky Poříčí"), coach("porici", "2026-12-29 13:13:33"),
    round("today-round", "2026-12-29T17:00:00.000Z"),
    match("porici-today", "porici", [2, 1], "2026-12-29T17:04:00Z", "today-round"),
    match("porici-late-1", "porici", [0, 5], "2026-12-29T18:40:00Z", "old-round"),
    match("porici-late-2", "porici", [0, 6], "2026-12-29T18:52:22Z", "old-round"),
    // Čkyně: dlouholetý trenér. Volary: AI trenér založený později než poslední zápas.
    team("ckyne", "FK STS Čkyně"), coach("ckyne", "2026-04-21 08:19:37"),
    match("ckyne-1", "ckyne", [0, 2], "2026-12-28 17:05:00"),
    match("ckyne-0", "ckyne", [1, 2], "2026-12-26 17:05:00"),
    team("volary", "FK Volary"), coach("volary", "2026-12-29 12:00:00", "ai"),
    match("volary-1", "volary", [3, 1], "2026-12-28T17:05:00Z"),
    // Dorost Albrechtic: trenér patří áčku.
    team("jitex-u21", "TJ Jitex Albrechtice U21", "u21", "jitex"),
    match("jitex-u21-1", "jitex-u21", [0, 1], "2026-12-29T09:40:00Z"),
    // Pohár ráno před příchodem trenéra.
    team("cupclub", "SK Pohár"), coach("cupclub", "2026-12-29 16:00:00"),
    match("cupclub-1", "cupclub", [1, 1], "2026-12-27T17:05:00Z"),
    db.prepare("INSERT INTO cup_competitions VALUES ('cup', 'Okresní pohár')"),
    db.prepare("INSERT INTO cup_teams VALUES ('ct-1', 'cup', 'cupclub', 'SK Pohár'), ('ct-2', 'cup', NULL, 'FK Vimperk')"),
    db.prepare(`INSERT INTO cup_matches VALUES ('cup-1', 'cup', 1, 'ct-1', 'ct-2', 0, 4, NULL, NULL, 'simulated',
      '2026-12-29T11:00:00Z', '2026-12-29T11:05:00Z', ?, NULL, NULL)`).bind(LINEUP),
  ]);
}, 30_000);

afterAll(async () => { await miniflare.dispose(); });

const row = { id: "hejpetr", first_name: "Marek", last_name: "Hejpetr", age: 27, position: "MID", personality: "{}", life_context: "{}" };

describe("zápas z doby před příchodem trenéra", () => {
  it("hráč ho nemá jako svůj poslední zápas a nevyčte ho", async () => {
    const ctx = await loadLastMatchContext(db, "jitex");
    expect(ctx).toMatchObject({ matchId: null, lastOutcome: null, teamStreak: 0, squad: null });
    const player = loadPlayerSnapshot(row, ctx);
    expect(player.lastMatchSquad).toBeUndefined();
    const team = await loadTeamContext(db, "jitex");
    expect(team.lastMatchResult).toBeUndefined();
    const prompt = buildSystemPrompt(player, team);
    expect(prompt).not.toContain("ani na lavičce");
    expect(prompt).not.toContain("Kluky");
  });

  it("prompt řekne, že pod tímhle trenérem ještě nehráli", async () => {
    const prompt = buildSystemPrompt(loadPlayerSnapshot(row, await loadLastMatchContext(db, "jitex")), await loadTeamContext(db, "jitex"));
    expect(prompt).toContain("než ho tenhle trenér převzal");
    expect(prompt).toContain("NEVYČÍTEJ mu");
    expect(prompt).toContain("Když se na starší zápas zeptá");
  });

  it("nepočítá se ani staré kolo, které hra dopočítala až po jeho příchodu", async () => {
    expect((await loadLastMatchContext(db, "mirotice")).matchId).toBeNull();
    expect((await loadTeamContext(db, "mirotice")).lastMatchResult).toBeUndefined();
  });

  it("dopočítaná stará kola nepřekryjí zápas, který trenér opravdu vedl", async () => {
    expect(await loadLastMatchContext(db, "porici")).toMatchObject({ matchId: "porici-today", lastOutcome: "win", teamStreak: 1 });
    const team = await loadTeamContext(db, "porici");
    expect(team.lastMatchResult).toBe("výhra 2:1 doma s FK IPD Kluky");
    expect(buildSystemPrompt(loadPlayerSnapshot(row, await loadLastMatchContext(db, "porici")), team)).not.toContain("než ho tenhle trenér převzal");
  });

  it("platí i pro pohár", async () => {
    expect(await loadLastMatchContext(db, "cupclub")).toMatchObject({ matchId: null, lastOutcome: null });
    const team = await loadTeamContext(db, "cupclub");
    expect(team.lastMatchResult).toBeUndefined();
    expect(team.previousMatchResult).toBeUndefined();
  });

  it("dorost se řídí trenérem áčka", async () => {
    expect((await loadLastMatchContext(db, "jitex-u21", "jitex")).matchId).toBeNull();
    expect((await loadTeamContext(db, "jitex", "jitex-u21")).lastMatchResult).toBeUndefined();
    expect(await loadCoachSince(db, "jitex-u21")).toBe("2026-12-29 16:02:44");
  });
});

describe("ostatní kluby beze změny", () => {
  it("dlouholetý trenér: poslední zápas i série proher zůstávají", async () => {
    const ctx = await loadLastMatchContext(db, "ckyne");
    expect(ctx).toMatchObject({ matchId: "ckyne-1", lastOutcome: "loss", teamStreak: -2 });
    expect(loadPlayerSnapshot(row, ctx).lastMatchSquad).toBe("out");
    const prompt = buildSystemPrompt(loadPlayerSnapshot(row, ctx), await loadTeamContext(db, "ckyne"));
    expect(prompt).toContain("prohra 0:2 doma s FK IPD Kluky");
    expect(prompt).toContain("nebyl jsi ani na lavičce");
  });

  it("AI trenér se zakládá, až když ho někdo otevře, jeho datum nic neznamená", async () => {
    expect(await loadCoachSince(db, "volary")).toBeNull();
    expect((await loadLastMatchContext(db, "volary")).matchId).toBe("volary-1");
  });

  it("hráč na hostování: rozhoduje trenér, kterému píše, ne nový trenér hostitele", async () => {
    // Hostuje v Albrechticích, píše dlouholetému trenérovi Čkyně. Ten zápas opravdu zažil.
    expect((await loadLastMatchContext(db, "jitex", "ckyne")).matchId).toBe("jitex-1");
    expect((await loadTeamContext(db, "ckyne", "jitex")).lastMatchResult).toBe("remíza 0:0 doma s FK IPD Kluky");
  });

  it("hráč na hostování netvrdí, že jeho trenér převzal klub, kde hostuje", async () => {
    // Píše novému trenérovi Albrechtic, hostuje ve Čkyni, která od jeho příchodu nehrála.
    const team = await loadTeamContext(db, "jitex", "ckyne");
    expect(team.lastMatchResult).toBeUndefined();
    expect(team.noMatchUnderCoach).toBe(false);
  });
});

describe("témata zpráv, dokud tým pod trenérem nehrál", () => {
  const unhappy: PlayerSnapshot = {
    id: "p", firstName: "Jan", lastName: "Žiga", age: 27, position: "MID", morale: 40, condition: 70, coachRelationship: 50,
    discipline: 50, patriotism: 50, alcohol: 20, temper: 70, leadership: 60, workRate: 70, aggression: 50,
    recentMinutes: 0, recentRatingAvg: 6.5, isCelebrity: false,
  };

  it("nestěžuje si na lavičku ani na pozici", () => {
    for (const id of ["bench_complaint", "position_complaint"]) {
      const scenario = getScenarioById(id)!;
      expect(scenario.weight({ ...unhappy, lastMatchOutcome: null })).toBe(0);
      expect(scenario.weight({ ...unhappy, lastMatchOutcome: "loss" })).toBeGreaterThan(0);
    }
  });
});
