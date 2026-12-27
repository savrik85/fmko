/**
 * Kdy hráči sami nepíšou, nad skutečnou D1 (Miniflare): do telefonu béčka nebo U21, který trenér nevidí,
 * a klubu, kde dvě poslední zprávy od hráčů nikdo neotevřel.
 * Produkce 12/2026: 100 zpráv hráčů U21 za 14 dní, ani jedna přečtená, a 84 uražených hráčů.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";

const fx = vi.hoisted(() => ({ generateInitialMessage: vi.fn(async () => "Trenére, máte chvilku?") }));

vi.mock("../lib/ai-provider", () => ({ isAiEnabled: vi.fn(async () => true) }));
vi.mock("./ai-player-chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ai-player-chat")>()),
  generateInitialMessage: fx.generateInitialMessage,
}));
vi.mock("./voice-message", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./voice-message")>()),
  recordVoiceMessage: vi.fn(async () => null),
}));

import { applyAiPlayerThreads } from "./ai-player-spawn";
import { spawnCasualMessages } from "./casual-messages";

let miniflare: Miniflare;
let db: D1Database;

/** Sobota 14. 11. 2026, 19:30 v Praze. */
const SATURDAY_EVENING = new Date("2026-11-14T18:30:00.000Z");
const daysBefore = (days: number) => new Date(SATURDAY_EVENING.getTime() - days * 86400_000).toISOString();

const TABLES: Record<string, string> = {
  teams: "id TEXT PRIMARY KEY, name TEXT, user_id TEXT, parent_team_id TEXT, village_id TEXT, league_id TEXT, game_date TEXT, fine_fund_balance INTEGER NOT NULL DEFAULT 0, last_ai_player_thread_at TEXT, last_casual_message_at TEXT",
  users: "id TEXT PRIMARY KEY, last_activity_at TEXT",
  players: "id TEXT PRIMARY KEY, team_id TEXT, first_name TEXT, last_name TEXT, nationality TEXT, nickname TEXT, avatar TEXT, age INTEGER, position TEXT, personality TEXT, life_context TEXT, coach_relationship INTEGER, is_celebrity INTEGER, status TEXT, overall_rating INTEGER",
  conversations: "id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, participant_id TEXT, participant_avatar TEXT, last_message_text TEXT, last_message_at TEXT, unread_count INTEGER DEFAULT 0, ai_thread_active INTEGER DEFAULT 0, ai_thread_state TEXT, ai_thread_last_at TEXT, created_at TEXT",
  messages: "id TEXT PRIMARY KEY, conversation_id TEXT, sender_type TEXT, sender_id TEXT, sender_name TEXT, body TEXT, metadata TEXT, sent_at TEXT, read INTEGER",
  matches: "id TEXT PRIMARY KEY, home_team_id TEXT, away_team_id TEXT, home_score INTEGER, away_score INTEGER, status TEXT, simulated_at TEXT",
  match_player_stats: "match_id TEXT, team_id TEXT, player_id TEXT, minutes_played INTEGER, rating REAL",
  club_incidents: "id TEXT, team_id TEXT, status TEXT, category TEXT, subject_player_id TEXT, kind TEXT",
  injuries: "id TEXT, player_id TEXT, description TEXT, days_remaining INTEGER, osobni_volno INTEGER, is_fake INTEGER",
  villages: "id TEXT PRIMARY KEY, name TEXT, size TEXT, district TEXT",
  managers: "team_id TEXT, name TEXT",
  pub_sessions: "team_id TEXT, game_date TEXT, incidents TEXT",
  seasonal_events: "id TEXT, team_id TEXT, league_id TEXT, type TEXT, title TEXT, description TEXT, effects TEXT, season TEXT, game_week INTEGER, status TEXT, created_at TEXT",
  seasons: "number INTEGER, status TEXT",
  player_follow_ups: "id TEXT PRIMARY KEY, team_id TEXT, player_id TEXT, conversation_id TEXT, kind TEXT, due_at TEXT, payload TEXT, created_at TEXT, done_at TEXT",
};

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
});

afterAll(async () => { await miniflare.dispose(); });

beforeEach(async () => {
  vi.clearAllMocks();
  for (const [table, columns] of Object.entries(TABLES)) {
    await db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
    await db.prepare(`CREATE TABLE ${table} (${columns})`).run();
  }
  await db.batch([
    db.prepare("INSERT INTO teams (id, name, user_id, village_id, game_date) VALUES ('t1', 'TJ Dvory', 'u1', 'v1', '2026-11-14')"),
    db.prepare("INSERT INTO users VALUES ('u1', ?)").bind(daysBefore(0.1)),
    db.prepare("INSERT INTO villages VALUES ('v1', 'Dvory', 'village', 'Prachatice')"),
    db.prepare("INSERT INTO managers VALUES ('t1', 'Zdeněk')"),
  ]);
  await addPlayer("p1", "t1");
  // Los vždy vyjde, takže o zprávě rozhoduje jen to, jestli klub smí psaní dostat.
  vi.spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => { vi.restoreAllMocks(); });

async function addPlayer(id: string, teamId: string) {
  await db.prepare(
    `INSERT INTO players (id, team_id, first_name, last_name, age, position, personality, life_context, coach_relationship, is_celebrity, status, overall_rating)
     VALUES (?, ?, 'Franta', 'Novák', 30, 'MID', '{"alcohol":30,"temper":40}', '{"occupation":"Zedník","morale":40}', 85, 0, 'active', 50)`,
  ).bind(id, teamId).run();
}

/** Zpráva v telefonu klubu. `started` = hráč se ozval sám od sebe. */
async function addMessage(o: { conv: string; days: number; read: boolean; started?: boolean; from?: "player" | "user" }) {
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO conversations (id, team_id, type, participant_id) VALUES (?1, 't1', 'player', 'x-' || ?1)").bind(o.conv),
    db.prepare("INSERT INTO messages (id, conversation_id, sender_type, body, metadata, sent_at, read) VALUES (?, ?, ?, 'x', ?, ?, ?)").bind(
      crypto.randomUUID(), o.conv, o.from ?? "player",
      o.from === "user" ? null : JSON.stringify({ ai_generated: true, turn: o.started === false ? 1 : 0 }),
      daysBefore(o.days), o.read ? 1 : 0,
    ),
  ]);
}

/** Kolik zpráv hráči poslali: odpolední stížnost, nebo zpráva „jen tak“. */
const threads = async () => (await applyAiPlayerThreads(db, {})).spawned;
const casual = async () => (await spawnCasualMessages(db, {}, SATURDAY_EVENING)).sent;

describe("telefon U21", () => {
  it("hráč áčka trenérovi napíše", async () => {
    expect(await threads()).toBe(1);
  });

  it("hráč U21 sám nepíše, jeho telefon trenér nikde nevidí", async () => {
    await db.prepare("DELETE FROM players").run();
    await db.prepare("INSERT INTO teams (id, name, user_id, parent_team_id, village_id, game_date) VALUES ('t1-u21', 'TJ Dvory U21', 'u1', 't1', 'v1', '2026-11-14')").run();
    await addPlayer("y1", "t1-u21");
    expect(await threads()).toBe(0);
    expect(fx.generateInitialMessage).not.toHaveBeenCalled();
  });
});

describe.each([["stížnosti", threads], ["zprávy jen tak", casual]] as const)("pauza po dvou nepřečtených zprávách: %s", (_name, send) => {
  it("dvě poslední zprávy od hráčů nikdo neotevřel: nikdo další nepíše", async () => {
    await addMessage({ conv: "a", days: 9, read: false });
    await addMessage({ conv: "b", days: 5, read: false });
    expect(await send()).toBe(0);
    expect(fx.generateInitialMessage).not.toHaveBeenCalled();
  });

  it("jedna nepřečtená zpráva ještě nic neznamená", async () => {
    await addMessage({ conv: "a", days: 9, read: true });
    await addMessage({ conv: "b", days: 5, read: false });
    expect(await send()).toBe(1);
  });

  it("trenér jednu z nich otevřel: hráči zase píšou", async () => {
    await addMessage({ conv: "a", days: 9, read: false });
    await addMessage({ conv: "b", days: 5, read: true });
    expect(await send()).toBe(1);
  });

  it("trenér mezitím někomu napsal: telefon používá, hráči zase píšou", async () => {
    await addMessage({ conv: "a", days: 9, read: false });
    await addMessage({ conv: "b", days: 5, read: false });
    await addMessage({ conv: "c", days: 1, read: true, from: "user" });
    expect(await send()).toBe(1);
  });

  it("nepřečtená odpověď v rozhovoru se nepočítá, jen to, co hráč začal sám", async () => {
    await addMessage({ conv: "a", days: 9, read: true });
    await addMessage({ conv: "a", days: 8, read: false, started: false });
    await addMessage({ conv: "b", days: 5, read: false });
    expect(await send()).toBe(1);
  });

  it("nový klub bez zpráv není na pauze", async () => {
    expect(await send()).toBe(1);
  });
});
