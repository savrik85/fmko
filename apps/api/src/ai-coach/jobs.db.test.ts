/**
 * AI trenér nad skutečnou D1 (Miniflare): sestava přes stejnou službu jako člověk,
 * duplicitní zpráva z fronty, režim shadow a výpadek modelu.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import type { Bindings } from "../index";
import type { AiCoachQueueMessage } from "../queue/messages";
import { enqueueAiCoachJobs, enqueueOpeningReview, handleAiCoachMessage, isGameMonday, isU21RoundRunning, lineupIsStale } from "./jobs";
import { claimCoachTask, completeCoachTask, STALE_CLAIM_MS } from "./claims";
import { COACH_MODE_KEY } from "./mode";

let miniflare: Miniflare;
let db: D1Database;
let kv: KVNamespace;

const TEAM = "ai-team";
const DAY = "2026-11-02";

function player(i: number, position: string, rating: number, teamId = TEAM): unknown[] {
  const skills = {
    speed: rating, technique: rating, shooting: rating, passing: rating, heading: rating, defense: rating,
    goalkeeping: position === "GK" ? rating + 10 : 10, vision: rating, creativity: rating, setPieces: rating, experience: 40,
  };
  return [
    `p${i}`, teamId, `Jan${i}`, `Hráč${i}`, "", 18 + (i % 16), position, rating,
    JSON.stringify(skills), JSON.stringify({ stamina: rating, strength: rating }),
    JSON.stringify({ discipline: 50, leadership: 30 + i, aggression: 50, workRate: 50 }),
    JSON.stringify({ condition: 100, morale: 50 }), "{}", 500, "active", 0,
  ];
}

const POSITIONS = ["GK", "GK", "DEF", "DEF", "DEF", "DEF", "DEF", "DEF", "MID", "MID", "MID", "MID", "MID", "MID", "FWD", "FWD", "FWD", "FWD"];

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["CACHE_KV"],
  });
  db = await miniflare.getD1Database("DB");
  kv = (await miniflare.getKVNamespace("CACHE_KV")) as unknown as KVNamespace;
  const schema = [
    "CREATE TABLE seasons (id TEXT PRIMARY KEY, number INTEGER, status TEXT)",
    "CREATE TABLE villages (id TEXT PRIMARY KEY, name TEXT, size TEXT, district TEXT, population INTEGER)",
    "CREATE TABLE leagues (id TEXT PRIMARY KEY, name TEXT, district TEXT, league_type TEXT, level TEXT, match_weekdays TEXT, waiting INTEGER NOT NULL DEFAULT 0)",
    `CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT, parent_team_id TEXT, league_id TEXT, team_type TEXT,
      village_id TEXT, game_date TEXT, budget INTEGER, reputation INTEGER, penalty_taker_id TEXT, freekick_taker_id TEXT,
      captain_id TEXT, formation_familiarity TEXT, training_type TEXT, training_approach TEXT, training_sessions INTEGER,
      training_days TEXT, training_plan TEXT, youth_investment TEXT, stadium_name TEXT)`,
    `CREATE TABLE managers (id TEXT PRIMARY KEY, user_id TEXT, team_id TEXT UNIQUE, name TEXT, backstory TEXT, avatar TEXT, age INTEGER,
      coaching INTEGER, motivation INTEGER, tactics INTEGER, youth_development INTEGER, discipline INTEGER, reputation INTEGER,
      bio TEXT, birthplace TEXT, licence_level INTEGER, ai_profile TEXT, created_at TEXT DEFAULT (datetime('now')))`,
    `CREATE TABLE players (id TEXT PRIMARY KEY, team_id TEXT, first_name TEXT, last_name TEXT, nickname TEXT, age INTEGER, position TEXT,
      overall_rating INTEGER, skills TEXT, physical TEXT, personality TEXT, life_context TEXT, avatar TEXT, weekly_wage INTEGER,
      status TEXT, suspended_matches INTEGER DEFAULT 0, loan_from_team_id TEXT, next_match_return INTEGER DEFAULT 0, squad_number INTEGER,
      parent_club_id TEXT)`,
    "CREATE TABLE injuries (id TEXT PRIMARY KEY, player_id TEXT, team_id TEXT, type TEXT, description TEXT, days_remaining INTEGER, osobni_volno INTEGER DEFAULT 0)",
    "CREATE TABLE player_stats (id TEXT PRIMARY KEY, player_id TEXT, team_id TEXT, season_id TEXT, appearances INTEGER, yellow_cards INTEGER, avg_rating REAL)",
    "CREATE TABLE match_player_stats (id TEXT PRIMARY KEY, match_id TEXT, player_id TEXT, team_id TEXT, rating REAL, minutes_played INTEGER, created_at TEXT)",
    "CREATE TABLE season_calendar (id TEXT PRIMARY KEY, league_id TEXT, season_number INTEGER, scheduled_at TEXT, status TEXT, game_week INTEGER)",
    `CREATE TABLE matches (id TEXT PRIMARY KEY, calendar_id TEXT, league_id TEXT, home_team_id TEXT, away_team_id TEXT, status TEXT,
      home_score INTEGER, away_score INTEGER, simulated_at TEXT, created_at TEXT, referee_id TEXT)`,
    `CREATE TABLE lineups (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, calendar_id TEXT NOT NULL, formation TEXT NOT NULL DEFAULT '4-4-2',
      tactic TEXT NOT NULL DEFAULT 'balanced', players_data TEXT NOT NULL DEFAULT '[]', submitted_at TEXT, is_auto INTEGER NOT NULL DEFAULT 0,
      captain_id TEXT, preset_slot TEXT, hardness TEXT NOT NULL DEFAULT 'normal', match_plan TEXT NOT NULL DEFAULT '[]', bench_data TEXT)`,
    "CREATE TABLE tournament_matches (id TEXT PRIMARY KEY, tournament_id TEXT, home_team_id TEXT, away_team_id TEXT, scheduled_at TEXT)",
    "CREATE TABLE stadiums (id TEXT PRIMARY KEY, team_id TEXT, pitch_condition INTEGER, pitch_type TEXT, pitch_care_mode TEXT)",
  ];
  for (const sql of schema) await db.prepare(sql).run();
  // Deník a nároky přesně z migrace 0276.
  const migration = readFileSync(resolve(__dirname, "../../migrations/0276_ai_clubs.sql"), "utf8");
  for (const stmt of migration.split(";").map((x) => x.trim()).filter((x) => /^CREATE/i.test(x.replace(/^--.*$/gm, "").trim()))) {
    await db.prepare(stmt.replace(/^--.*$/gm, "").trim()).run();
  }
  // Dokončení nároku (migrace 0299).
  await db.prepare(readFileSync(resolve(__dirname, "../../migrations/0299_ai_coach_claims_done.sql"), "utf8").replace(/^--.*$/gm, "").trim().replace(/;$/, "")).run();
  await db.batch([
    db.prepare("INSERT INTO seasons VALUES ('s3', 3, 'active')"),
    db.prepare("INSERT INTO villages VALUES ('v1', 'Lhota', 'village', 'Praha', 600), ('v2', 'Ves', 'village', 'Praha', 500)"),
    db.prepare("INSERT INTO leagues (id, name, district, league_type, level, match_weekdays) VALUES ('lg1', 'Přebor', 'Praha', 'senior', 'okresni_prebor', NULL)"),
    db.prepare(`INSERT INTO teams (id, name, user_id, league_id, team_type, village_id, game_date, budget, reputation) VALUES
      ('ai-team', 'Sokol Lhota', 'ai', 'lg1', 'senior', 'v1', '${DAY}T16:00:00.000Z', 120000, 50),
      ('human-team', 'Slavoj Ves', 'user-1', 'lg1', 'senior', 'v2', '${DAY}T16:00:00.000Z', 90000, 50)`),
    db.prepare(`INSERT INTO season_calendar VALUES ('cal-1', 'lg1', 3, '${DAY}T17:00:00.000Z', 'scheduled', 5)`),
    db.prepare("INSERT INTO matches (id, calendar_id, league_id, home_team_id, away_team_id, status) VALUES ('m-1', 'cal-1', 'lg1', 'ai-team', 'human-team', 'scheduled')"),
  ]);
  const insert = db.prepare(
    `INSERT INTO players (id, team_id, first_name, last_name, nickname, age, position, overall_rating, skills, physical, personality,
      life_context, avatar, weekly_wage, status, suspended_matches) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  await db.batch(POSITIONS.map((pos, i) => insert.bind(...player(i + 1, pos, 60 - i))));
  await db.batch(POSITIONS.map((pos, i) => insert.bind(...player(100 + i, pos, 50, "human-team"))));
  // Zraněný hráč nesmí do sestavy.
  await db.prepare("INSERT INTO injuries VALUES ('i1', 'p3', 'ai-team', 'muscle', 'natažený sval', 5, 0)").run();
});

afterAll(async () => {
  await miniflare.dispose();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM lineups"),
    db.prepare("DELETE FROM ai_coach_decisions"),
    db.prepare("DELETE FROM ai_coach_claims"),
  ]);
  await kv.delete(COACH_MODE_KEY);
});

function env(ai?: unknown): Bindings {
  return { DB: db, CACHE_KV: kv, AI: ai } as unknown as Bindings;
}

const matchMsg: AiCoachQueueMessage = { kind: "ai_coach", teamId: TEAM, task: "match", day: DAY, enqueuedAt: `${DAY}T12:45:00.000Z` };

function aiReturning(decision: unknown) {
  return { run: async () => ({ choices: [{ message: { content: JSON.stringify(decision) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) };
}

async function savedLineup() {
  return db.prepare("SELECT formation, tactic, hardness, players_data, bench_data, is_auto, captain_id FROM lineups WHERE team_id = ? AND calendar_id = 'cal-1'")
    .bind(TEAM).first<{ formation: string; tactic: string; hardness: string; players_data: string; bench_data: string | null; is_auto: number; captain_id: string | null }>();
}

describe("nároky s časem: běh ukončený natvrdo nenechá úlohu viset navždy", () => {
  const stamp = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString().slice(0, 19) + "Z";
  const age = (task: string, minutesAgo: number) => db.prepare("UPDATE ai_coach_claims SET claimed_at = ? WHERE team_id = ? AND task = ?").bind(stamp(minutesAgo), TEAM, task).run();
  const stale = { staleAfterMs: STALE_CLAIM_MS };

  it("nedokončený nárok převezme další běh až po 30 minutách, dokončený nikdy; bez časové volby se nepřebírá nic", async () => {
    expect(await claimCoachTask(db, TEAM, "hourly", "2026-11-02T09", stale)).toBe(true);
    // Čerstvý nárok: druhé doručení zprávy nic nedělá.
    expect(await claimCoachTask(db, TEAM, "hourly", "2026-11-02T09", stale)).toBe(false);
    await age("hourly", 29);
    expect(await claimCoachTask(db, TEAM, "hourly", "2026-11-02T09", stale)).toBe(false);
    await age("hourly", 31);
    // Úlohy bez časové volby (týdenní správa, sestava) se nepřebírají nikdy.
    expect(await claimCoachTask(db, TEAM, "hourly", "2026-11-02T09")).toBe(false);
    expect(await claimCoachTask(db, TEAM, "hourly", "2026-11-02T09", stale)).toBe(true);
    // Převzetí nárok znovu „omladí“: třetí běh ho hned nepřevezme.
    expect(await claimCoachTask(db, TEAM, "hourly", "2026-11-02T09", stale)).toBe(false);
    await completeCoachTask(db, TEAM, "hourly", "2026-11-02T09");
    await age("hourly", 500);
    expect(await claimCoachTask(db, TEAM, "hourly", "2026-11-02T09", stale)).toBe(false);
  });

  it("hodinová úloha nárok po dokončení označí a zaseknutý nárok po 30 minutách převezme", async () => {
    const msg: AiCoachQueueMessage = { kind: "ai_coach", teamId: TEAM, task: "hourly", day: `${DAY}T09`, enqueuedAt: `${DAY}T09:15:00.000Z` };
    // Běh ukončený natvrdo: nárok bez dokončení, starý 40 minut.
    await db.prepare("INSERT INTO ai_coach_claims (team_id, task, day, claimed_at) VALUES (?, 'hourly', ?, ?)").bind(TEAM, msg.day, stamp(40)).run();
    const res = await handleAiCoachMessage(env(), msg);
    expect(res.status).toBe("done");
    const claim = await db.prepare("SELECT done_at FROM ai_coach_claims WHERE team_id = ? AND task = 'hourly' AND day = ?").bind(TEAM, msg.day).first<{ done_at: string | null }>();
    expect(claim?.done_at).toBeTruthy();
    expect((await handleAiCoachMessage(env(), msg)).status).toBe("duplicate");
  });
});

describe("hodinová práce v 17:15 nesmí přijít do rozehraného kola U21", () => {
  const u21Round = (status: string, over: { at?: string; waiting?: number; leagueType?: string } = {}) => db.batch([
    db.prepare("INSERT INTO leagues (id, name, league_type, waiting) VALUES ('lg-u21', 'Přebor U21', ?, ?)").bind(over.leagueType ?? "u21", over.waiting ?? 0),
    db.prepare("INSERT INTO season_calendar VALUES ('cal-u21', 'lg-u21', 3, ?, ?, 5)").bind(over.at ?? `${DAY}T16:00:00.000Z`, status),
  ]);
  afterEach(async () => {
    await db.batch([db.prepare("DELETE FROM leagues WHERE id = 'lg-u21'"), db.prepare("DELETE FROM season_calendar WHERE id = 'cal-u21'")]);
  });

  it.each(["scheduled", "lineup_locked"])("dnešní kolo U21 ve stavu %s se ještě hraje", async (status) => {
    await u21Round(status);
    expect(await isU21RoundRunning(db)).toBe(true);
  });

  it("dohrané kolo, kolo jiného dne, kolo áčka ani zavřená liga nevadí", async () => {
    // Áčko lg1 má dnes neodehrané kolo pořád, to se hraje až v 18:00.
    expect(await isU21RoundRunning(db)).toBe(false);
    for (const [status, over] of [["simulated", {}], ["scheduled", { at: "2026-11-03T16:00:00.000Z" }], ["scheduled", { waiting: 1 }], ["scheduled", { leagueType: "senior" }]] as const) {
      await u21Round(status, over);
      expect(await isU21RoundRunning(db), JSON.stringify([status, over])).toBe(false);
      await db.batch([db.prepare("DELETE FROM leagues WHERE id = 'lg-u21'"), db.prepare("DELETE FROM season_calendar WHERE id = 'cal-u21'")]);
    }
  });
});

describe("AI trenér: sestava na dnešní zápas", () => {
  it("platné rozhodnutí modelu uloží sestavu stejnou službou jako člověk", async () => {
    const res = await handleAiCoachMessage(env(aiReturning({
      formation: "4-3-3", tactic: "pressing", hardness: "fair", captain: "P1", rest: [], mustStart: [],
      penaltyTaker: "P15", freekickTaker: "P15", plan: [], reasoning: "press",
    })), matchMsg);
    expect(res.status).toBe("done");
    const l = await savedLineup();
    expect(l).not.toBeNull();
    expect(l!.formation).toBe("4-3-3");
    expect(l!.tactic).toBe("pressing");
    expect(l!.hardness).toBe("fair");
    expect(l!.is_auto).toBe(0);
    const players = JSON.parse(l!.players_data) as Array<{ playerId: string; matchPosition: string }>;
    expect(players).toHaveLength(11);
    expect(players.filter((p) => p.matchPosition === "GK")).toHaveLength(1);
    expect(players.some((p) => p.playerId === "p3")).toBe(false);
    const bench = JSON.parse(l!.bench_data ?? "[]") as string[];
    expect(bench.length).toBeLessThanOrEqual(7);
    const log = await db.prepare("SELECT kind, mode, used_fallback, executed FROM ai_coach_decisions WHERE team_id = ?").bind(TEAM).all<{ kind: string; mode: string; used_fallback: number; executed: string | null }>();
    expect(log.results).toHaveLength(1);
    expect(log.results[0].used_fallback).toBe(0);
    expect(log.results[0].executed).not.toBeNull();
  });

  it("neexistující hráč v odpovědi: rozhodne náhradní pravidlo a sestava je platná", async () => {
    await handleAiCoachMessage(env(aiReturning({
      formation: "4-4-2", tactic: "balanced", hardness: "normal", captain: "P77", rest: [], mustStart: [], plan: [], reasoning: "x",
    })), matchMsg);
    const l = await savedLineup();
    const players = JSON.parse(l!.players_data) as Array<{ matchPosition: string }>;
    expect(players).toHaveLength(11);
    expect(players.filter((p) => p.matchPosition === "GK")).toHaveLength(1);
    const log = await db.prepare("SELECT used_fallback, error FROM ai_coach_decisions WHERE team_id = ?").bind(TEAM).first<{ used_fallback: number; error: string }>();
    expect(log!.used_fallback).toBe(1);
    expect(log!.error).toContain("P77");
  });

  it("výpadek modelu: náhradní pravidlo, zápas má sestavu", async () => {
    await handleAiCoachMessage(env({ run: async () => { throw new Error("8005: Internal server error"); } }), matchMsg);
    expect(await savedLineup()).not.toBeNull();
  });

  it("duplicitní zpráva z fronty: druhá nic neudělá", async () => {
    const e = env(aiReturning({ formation: "4-4-2", tactic: "balanced", hardness: "normal", captain: "P1", rest: [], mustStart: [], plan: [], reasoning: "x" }));
    const first = await handleAiCoachMessage(e, matchMsg);
    const second = await handleAiCoachMessage(e, matchMsg);
    expect(first.status).toBe("done");
    expect(second.status).toBe("duplicate");
    const count = await db.prepare("SELECT COUNT(*) AS n FROM ai_coach_decisions").first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  it("režim shadow jen zapíše deník, sestava se neuloží", async () => {
    await kv.put(COACH_MODE_KEY, "shadow");
    await handleAiCoachMessage(env(aiReturning({ formation: "4-4-2", tactic: "balanced", hardness: "normal", captain: "P1", rest: [], mustStart: [], plan: [], reasoning: "x" })), matchMsg);
    expect(await savedLineup()).toBeNull();
    const log = await db.prepare("SELECT mode, executed FROM ai_coach_decisions WHERE team_id = ?").bind(TEAM).first<{ mode: string; executed: string | null }>();
    expect(log!.mode).toBe("shadow");
    expect(log!.executed).toBeNull();
  });

  it("režim off: bez modelu rozhodne a provede náhradní pravidlo", async () => {
    await kv.put(COACH_MODE_KEY, JSON.stringify({ match: "off" }));
    let called = false;
    await handleAiCoachMessage(env({ run: async () => { called = true; return {}; } }), matchMsg);
    expect(called).toBe(false);
    expect(await savedLineup()).not.toBeNull();
  });

  it("kádr se přes den změní (prodej, U21, zranění): sestava přestane platit a model ji postaví znovu", async () => {
    let calls = 0;
    const ai = { run: async () => {
      calls++;
      return { choices: [{ message: { content: JSON.stringify({ formation: "4-4-2", tactic: "balanced", hardness: "normal", captain: "P1", rest: [], mustStart: [], plan: [], reasoning: "x" }) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } };
    } };
    const e = env(ai);
    const now = new Date(`${DAY}T09:15:00.000Z`);
    expect((await enqueueAiCoachJobs(e, "match", now)).inline).toBe(1);
    expect(calls).toBe(1);
    const first = JSON.parse((await savedLineup())!.players_data) as Array<{ playerId: string }>;
    expect(await lineupIsStale(db, TEAM, "cal-1")).toBe(false);
    // Platná sestava: další hodinu se klub nezařadí a model se neptá.
    expect((await enqueueAiCoachJobs(e, "match", now)).teams).toBe(0);
    expect(calls).toBe(1);

    const cases: Array<[string, string, string]> = [
      // Prodej přes den: hráč je v jiném klubu.
      ["UPDATE players SET team_id = 'human-team' WHERE id = ?", "UPDATE players SET team_id = 'ai-team' WHERE id = ?", "prodej"],
      // Zranění hráče ze sestavy.
      ["INSERT INTO injuries VALUES ('i-day', ?, 'ai-team', 'muscle', 'natažený sval', 6, 0)", "DELETE FROM injuries WHERE id = 'i-day' AND player_id = ?", "zranění"],
    ];
    for (const [change, undo, what] of cases) {
      const gone = (JSON.parse((await savedLineup())!.players_data) as Array<{ playerId: string }>)[5].playerId;
      await db.prepare(change).bind(gone).run();
      expect(await lineupIsStale(db, TEAM, "cal-1"), what).toBe(true);
      const before = calls;
      const res = await enqueueAiCoachJobs(e, "match", now);
      expect(res.teams, what).toBe(1);
      expect(calls, what).toBe(before + 1);
      const rebuilt = JSON.parse((await savedLineup())!.players_data) as Array<{ playerId: string }>;
      expect(rebuilt, what).toHaveLength(11);
      expect(rebuilt.some((p) => p.playerId === gone), what).toBe(false);
      expect(await lineupIsStale(db, TEAM, "cal-1"), what).toBe(false);
      await db.prepare(undo).bind(gone).run();
    }
    expect(first).toHaveLength(11);
  });

  it("zastaralá zpráva (jiný herní den) se zahodí", async () => {
    const res = await handleAiCoachMessage(env(), { ...matchMsg, day: "2026-11-01" });
    expect(res.status).toBe("stale");
    expect(await savedLineup()).toBeNull();
  });

  it("cron bez fronty připraví sestavu hned a podruhé už klub nezařadí", async () => {
    await kv.put(COACH_MODE_KEY, "off");
    const now = new Date(`${DAY}T12:45:00.000Z`);
    const first = await enqueueAiCoachJobs(env(), "match", now);
    expect(first.teams).toBe(1);
    expect(first.inline).toBe(1);
    expect(await savedLineup()).not.toBeNull();
    const second = await enqueueAiCoachJobs(env(), "match", now);
    expect(second.teams).toBe(0);
  });

  it("týdenní správa se mimo herní pondělí nezařadí", async () => {
    const res = await enqueueAiCoachJobs(env(), "weekly", new Date(`${DAY}T07:00:00.000Z`));
    // 2. 11. 2026 je pondělí: zařadí se (bez fronty hned). Úterý by se přeskočilo.
    expect(res.skipped).toBeNull();
    expect(isGameMonday("2026-11-02")).toBe(true);
    expect(isGameMonday("2026-11-03")).toBe(false);
  });

  it("lidský klub AI trenér nespravuje", async () => {
    const res = await handleAiCoachMessage(env(), { ...matchMsg, teamId: "human-team" });
    expect(res.status).toBe("not_ai");
  });
});

describe("AI trenér: týdenní správa", () => {
  const weeklyMsg: AiCoachQueueMessage = { ...matchMsg, task: "weekly", enqueuedAt: `${DAY}T07:00:00.000Z` };

  it("duplicitní pondělní zpráva: správa proběhne jen jednou", async () => {
    const first = await handleAiCoachMessage(env(), weeklyMsg);
    const second = await handleAiCoachMessage(env(), weeklyMsg);
    expect(first.status).toBe("done");
    expect(second.status).toBe("duplicate");
    const log = await db.prepare("SELECT COUNT(*) AS n FROM ai_coach_decisions WHERE kind = 'weekly'").first<{ n: number }>();
    expect(log!.n).toBe(1);
  });

  it("model neodpoví: správa se odloží a zkusí znovu, náhradní pravidlo až při posledním pokusu", async () => {
    const sent: Array<{ body: AiCoachQueueMessage; delaySeconds?: number }> = [];
    const queue = { send: async (body: AiCoachQueueMessage, o?: { delaySeconds?: number }) => { sent.push({ body, delaySeconds: o?.delaySeconds }); } };
    const failing = { ...env(), MATCH_QUEUE: queue, AI: { run: async () => { throw new Error("timeout po 120000 ms"); } } } as unknown as Bindings;
    const decisions = async () => (await db.prepare("SELECT COUNT(*) AS n FROM ai_coach_decisions WHERE kind = 'weekly'").first<{ n: number }>())!.n;

    expect((await handleAiCoachMessage(failing, weeklyMsg)).status).toBe("postponed");
    expect(await decisions()).toBe(0);
    expect(sent).toEqual([{ body: { ...weeklyMsg, attempt: 2 }, delaySeconds: 900 }]);

    expect((await handleAiCoachMessage(failing, sent[0].body)).status).toBe("postponed");
    expect((await handleAiCoachMessage(failing, sent[1].body)).status).toBe("done");
    expect(sent).toHaveLength(2);
    expect(await decisions()).toBe(1);
  });

  it("po otevření čekající ligy projdou správou hned všechny její AI kluby, lidský ne", async () => {
    const sent: AiCoachQueueMessage[] = [];
    const queue = { sendBatch: async (batch: Array<{ body: AiCoachQueueMessage }>) => { sent.push(...batch.map((m) => m.body)); } };
    const league = (await db.prepare("SELECT league_id FROM teams WHERE id = ?").bind(TEAM).first<{ league_id: string }>())!.league_id;
    const expected = await db.prepare("SELECT id FROM teams WHERE league_id = ? AND user_id = 'ai' AND parent_team_id IS NULL ORDER BY id").bind(league).all<{ id: string }>();
    expect(await enqueueOpeningReview({ ...env(), MATCH_QUEUE: queue } as unknown as Bindings, league)).toBe(expected.results.length);
    expect(sent.map((m) => m.teamId)).toEqual(expected.results.map((t) => t.id));
    expect(sent.every((m) => m.task === "weekly" && m.day === DAY)).toBe(true);
    expect(sent.map((m) => m.teamId)).not.toContain("human-team");
  });

  it("režim shadow nic neprovede", async () => {
    await kv.put(COACH_MODE_KEY, JSON.stringify({ weekly: "shadow" }));
    const before = await db.prepare("SELECT training_plan, budget FROM teams WHERE id = ?").bind(TEAM).first<{ training_plan: string | null; budget: number }>();
    await handleAiCoachMessage(env(), weeklyMsg);
    const after = await db.prepare("SELECT training_plan, budget FROM teams WHERE id = ?").bind(TEAM).first<{ training_plan: string | null; budget: number }>();
    expect(after).toEqual(before);
    const log = await db.prepare("SELECT mode, executed FROM ai_coach_decisions WHERE kind = 'weekly'").first<{ mode: string; executed: string | null }>();
    expect(log!.mode).toBe("shadow");
    expect(log!.executed).toBeNull();
  });

  it("bez modelu provede náhradní pravidlo (trénink se nastaví)", async () => {
    await kv.put(COACH_MODE_KEY, "off");
    await db.prepare("UPDATE teams SET training_plan = NULL WHERE id = ?").bind(TEAM).run();
    await handleAiCoachMessage(env(), weeklyMsg);
    const team = await db.prepare("SELECT training_plan FROM teams WHERE id = ?").bind(TEAM).first<{ training_plan: string | null }>();
    expect(team!.training_plan).not.toBeNull();
    const plan = JSON.parse(team!.training_plan!) as Record<string, unknown>;
    expect(plan["1"]).toBeUndefined();
    expect(plan["4"]).toBeUndefined();
  });
});
