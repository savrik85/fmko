/**
 * Kolo hrané po jednom zápase: každá zpráva fronty odehraje jeden zápas a předá kolo další.
 * 2026-11-09 a 2026-12-03 Cloudflare utnul běhy, které hrály celé kolo (8 minut v kuse),
 * a s nimi spadlo všechno. Teď smí pád vzít nanejvýš jeden zápas.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";

const played: string[] = [];
const closed: string[] = [];
const crashing = new Set<string>();
const failing = new Set<string>();
vi.mock("../multiplayer/match-runner", async (original) => ({
  ...(await original<typeof import("../multiplayer/match-runner")>()),
  playRoundMatches: async (d: D1Database, calendarId: string, options: { matchId?: string } = {}) => {
    const rows = await d.prepare("SELECT id FROM matches WHERE calendar_id = ? AND status = 'lineups_open' ORDER BY id").bind(calendarId).all<{ id: string }>();
    const out = [];
    for (const { id } of rows.results.filter((r) => !options.matchId || r.id === options.matchId)) {
      if (crashing.delete(id)) throw new Error("běh utnutý uprostřed zápasu");
      if (failing.has(id)) continue;
      await d.prepare("UPDATE matches SET status = 'simulated', home_score = 1, away_score = 0 WHERE id = ?").bind(id).run();
      played.push(id);
      out.push({ matchId: id, homeScore: 1, awayScore: 0, eventsCount: 0, matchType: "ai_vs_ai" });
    }
    return out;
  },
  closePlayedRound: async (_d: D1Database, calendarId: string) => { closed.push(calendarId); },
}));
vi.mock("../stats/standings", () => ({ calculateStandings: async () => [{ teamId: "t1", points: 12 }] }));

import { meLeagueCacheKey } from "../lib/me-league-cache";
import { handleQueueBatch } from "../queue/consumer";
import type { MatchQueueMessage } from "../queue/messages";
import { loadStandingsBeforeRound } from "./league-round";

type RoundMessage = Extract<MatchQueueMessage, { kind: "league_round" }>;

let miniflare: Miniflare;
let db: D1Database;
const store = new Map<string, string>();
const kv = {
  get: async (key: string, type?: string) => { const v = store.get(key); return v === undefined ? null : type === "json" ? JSON.parse(v) : v; },
  put: async (key: string, value: string) => { store.set(key, value); },
  delete: async (key: string) => { store.delete(key); },
};
const sent: RoundMessage[] = [];
const queue = { send: async (body: RoundMessage) => { sent.push(body); } };
const env = () => ({ DB: db, CACHE_KV: kv, MATCH_QUEUE: queue, VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" }) as never;

const GAME_DATE = "2026-12-03T17:00:00.000Z";
const first = (extra: Partial<RoundMessage> = {}): RoundMessage =>
  ({ kind: "league_round", leagueId: "lg", gameDate: GAME_DATE, enqueuedAt: GAME_DATE, ...extra });

/** Doručí jednu zprávu a vrátí, jestli ji konzumer potvrdil, nebo vrátil do fronty. */
async function deliver(body: RoundMessage, attempts = 1): Promise<"ack" | "retry"> {
  let outcome: "ack" | "retry" = "ack";
  const message = { body, attempts, ack: () => { outcome = "ack"; }, retry: () => { outcome = "retry"; } };
  await handleQueueBatch({ queue: "q", messages: [message] } as never, env(), {} as never);
  return outcome;
}
/** Odbaví frontu do prázdna, vrátí počet doručených zpráv. */
async function drain(): Promise<number> {
  let n = 0;
  while (sent.length > 0 && n < 50) { await deliver(sent.shift()!); n++; }
  return n;
}
const statusOf = async (id: string) => (await db.prepare("SELECT status FROM season_calendar WHERE id = ?").bind(id).first<{ status: string }>())?.status;
const newsCount = async () => (await db.prepare("SELECT COUNT(*) AS n FROM news").first<{ n: number }>())?.n;
const age = (id: string) => db.prepare("UPDATE season_calendar SET locked_at = '2026-12-03T16:00:00.000Z' WHERE id = ?").bind(id).run();

beforeAll(async () => {
  miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await miniflare.getD1Database("DB");
  for (const sql of [
    "CREATE TABLE season_calendar (id TEXT PRIMARY KEY, league_id TEXT, scheduled_at TEXT, status TEXT, locked_at TEXT, season_number INTEGER, game_week INTEGER)",
    "CREATE TABLE leagues (id TEXT PRIMARY KEY, league_type TEXT, waiting INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT, league_id TEXT, game_date TEXT, team_type TEXT, parent_team_id TEXT)",
    "CREATE TABLE players (id TEXT PRIMARY KEY, team_id TEXT, parent_club_id TEXT, next_match_return INTEGER, u21_return_week INTEGER)",
    "CREATE TABLE matches (id TEXT PRIMARY KEY, calendar_id TEXT, home_team_id TEXT, away_team_id TEXT, home_score INTEGER, away_score INTEGER, status TEXT)",
    "CREATE TABLE news (id TEXT PRIMARY KEY, league_id TEXT, type TEXT, headline TEXT, body TEXT, game_week INTEGER, created_at TEXT)",
    "CREATE TABLE coach_interviews (id TEXT PRIMARY KEY, match_calendar_id TEXT, status TEXT, kind TEXT)",
    "CREATE TABLE queue_runs (id TEXT, kind TEXT, league_id TEXT, status TEXT, matches INTEGER, queries INTEGER, duration_ms INTEGER, attempts INTEGER, lag_ms INTEGER, phases TEXT, created_at TEXT)",
  ]) await db.prepare(sql).run();
}, 30_000);

afterAll(async () => { await miniflare.dispose(); });

beforeEach(async () => {
  store.clear(); sent.length = 0; played.length = 0; closed.length = 0; crashing.clear(); failing.clear();
  for (const t of ["season_calendar", "leagues", "teams", "matches", "news", "queue_runs"]) await db.prepare(`DELETE FROM ${t}`).run();
  await db.batch([
    db.prepare("INSERT INTO leagues (id, league_type) VALUES ('lg', 'u21')"),
    ...["t1", "t2", "t3", "t4", "t5", "t6"].map((id) => db.prepare("INSERT INTO teams (id, name, user_id, league_id, game_date, team_type) VALUES (?, ?, 'ai', 'lg', ?, 'u21')").bind(id, id, GAME_DATE)),
    db.prepare("INSERT INTO season_calendar VALUES ('c1', 'lg', ?, 'scheduled', NULL, 3, 7)").bind(GAME_DATE),
    db.prepare("INSERT INTO matches VALUES ('m1', 'c1', 't1', 't2', NULL, NULL, 'scheduled'), ('m2', 'c1', 't3', 't4', NULL, NULL, 'scheduled'), ('m3', 'c1', 't5', 't6', NULL, NULL, 'scheduled')"),
  ]);
});

describe("kolo po jednom zápase", () => {
  it("každá zpráva odehraje jeden zápas a kolo uzavře až samostatná poslední", async () => {
    await deliver(first());
    expect(played).toEqual(["m1"]);
    expect(await statusOf("c1")).toBe("lineup_locked");
    expect(closed).toEqual([]);

    expect(await drain()).toBe(3);
    expect(played).toEqual(["m1", "m2", "m3"]);
    expect(closed).toEqual(["c1"]);
    expect(await statusOf("c1")).toBe("simulated");
    expect(await newsCount()).toBe(1);
  });

  it("po každém zápase smaže uložené místo v liště, ať nesvítí jiné než v tabulce", async () => {
    const key = meLeagueCacheKey("t6", GAME_DATE);
    await db.prepare("UPDATE teams SET user_id = 'u-1' WHERE id = 't6'").run();
    for (const whole of [false, true]) {
      store.set(key, "{}");
      await deliver(whole ? first({ whole }) : first());
      expect(store.has(key)).toBe(false);
      await age("c1");
    }
  });

  it("utnutý běh nechá odehrané zápasy být a po vypršení pulsu se pokračuje tam, kde skončil", async () => {
    await deliver(first());
    const next = sent.shift()!;
    crashing.add("m2");
    expect(await deliver(next)).toBe("retry");
    // Hned po pádu má kolo čerstvý puls, zpráva počká ve frontě.
    expect(await deliver(next, 2)).toBe("retry");
    await age("c1");
    await deliver(next, 3);
    await drain();
    expect(played).toEqual(["m1", "m2", "m3"]);
    expect(await statusOf("c1")).toBe("simulated");
  });

  it("dvakrát doručená zpráva nic nezdvojí a nerozehraje další splatné kolo", async () => {
    await db.batch([
      db.prepare("INSERT INTO season_calendar VALUES ('c2', 'lg', ?, 'scheduled', NULL, 3, 8)").bind(GAME_DATE),
      db.prepare("INSERT INTO matches VALUES ('m9', 'c2', 't1', 't3', NULL, NULL, 'scheduled')"),
    ]);
    await deliver(first());
    const next = sent.shift()!;
    await deliver(next);
    expect(await deliver(next)).toBe("retry");
    expect(played).toEqual(["m1", "m2"]);
    expect(await statusOf("c2")).toBe("scheduled");
  });

  it("zápas, který opakovaně padá na chybě, nezastaví zbytek kola", async () => {
    failing.add("m1");
    await deliver(first());
    expect(await drain()).toBe(3);
    expect(played).toEqual(["m2", "m3"]);
    expect(await statusOf("c1")).toBe("simulated");
  });

  it("běh, kterému kolo mezitím převzal jiný, další zprávu nepošle", async () => {
    const { processLeagueRound } = await import("./league-round");
    const slowDb = new Proxy(db, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (prop !== "prepare") return typeof value === "function" ? value.bind(target) : value;
        return (sql: string) => {
          // Před předáním kola ho převezme jiný běh.
          if (/locked_at = \? WHERE id = \? AND status = 'lineup_locked' AND locked_at = \?/.test(sql)) {
            return target.prepare("UPDATE season_calendar SET locked_at = ? WHERE id = ? AND status = 'lineup_locked' AND locked_at = ? AND 0");
          }
          return target.prepare(sql);
        };
      },
    });
    const result = await processLeagueRound({ ...(env() as object), DB: slowDb } as never, "lg", { matchQueue: queue as never });
    expect(result.status).toBe("partial");
    expect(sent).toEqual([]);
  });

  it("dopočítávané kolo (whole) se odehraje celé v jedné zprávě", async () => {
    await deliver(first({ whole: true }));
    expect(played).toEqual(["m1", "m2", "m3"]);
    expect(closed).toEqual(["c1"]);
    expect(sent).toEqual([]);
    expect(await statusOf("c1")).toBe("simulated");
  });
});

describe("tabulka před kolem pro Zpravodaj", () => {
  it("uloží ji první běh, poslední si ji přečte; bez ní radši žádná než rozehraná", async () => {
    const table = [{ teamId: "t1", points: 12 }];
    expect(await loadStandingsBeforeRound(env(), db, "lg", "c1", false)).toBeNull();
    expect(await loadStandingsBeforeRound(env(), db, "lg", "c1", true)).toEqual(table);
    expect(await loadStandingsBeforeRound(env(), db, "lg", "c1", false)).toEqual(table);
  });
});
