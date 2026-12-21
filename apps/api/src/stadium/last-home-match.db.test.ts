import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { loadLastHomeMatch } from "./last-home-match";

/** Tabule ve 3D stadionu dřív svítila pořád 0:0. Teď ukazuje poslední domácí zápas, který manažer už viděl. */
describe("poslední domácí zápas na tabuli", () => {
  let miniflare: Miniflare;
  let db: D1Database;

  beforeAll(async () => {
    miniflare = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('ok'); } }",
      d1Databases: ["DB"],
    });
    db = await miniflare.getD1Database("DB");
    for (const sql of [
      "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT)",
      `CREATE TABLE matches (id TEXT PRIMARY KEY, home_team_id TEXT, away_team_id TEXT, status TEXT,
        home_score INTEGER, away_score INTEGER, simulated_at TEXT, home_seen_at TEXT)`,
      "CREATE TABLE cup_teams (id TEXT PRIMARY KEY, team_id TEXT, name TEXT)",
      `CREATE TABLE cup_matches (id TEXT PRIMARY KEY, home_cup_team_id TEXT, away_cup_team_id TEXT, status TEXT,
        home_score INTEGER, away_score INTEGER, simulated_at TEXT, scheduled_at TEXT, home_seen_at TEXT)`,
      "INSERT INTO teams VALUES ('club', 'Sokol Domácí', 'user-1'), ('rival', 'Tatran Hosté', 'user-2'), ('robot', 'AI Lhota', 'ai')",
      "INSERT INTO cup_teams VALUES ('ct-club', 'club', 'Sokol Domácí'), ('ct-big', NULL, 'Velkoklub')",
    ]) await db.prepare(sql).run();
  });

  afterAll(async () => { await miniflare.dispose(); });

  beforeEach(async () => {
    await db.prepare("DELETE FROM matches").run();
    await db.prepare("DELETE FROM cup_matches").run();
  });

  async function played(id: string, o: { home?: string; score: [number, number]; at: string; seen?: string | null; status?: string }) {
    const home = o.home ?? "club";
    await db.prepare("INSERT INTO matches VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, home, home === "rival" ? "club" : "rival", o.status ?? "simulated", o.score[0], o.score[1], o.at, o.seen === undefined ? o.at : o.seen).run();
  }

  it("klub bez odehraného domácího zápasu nemá co ukázat", async () => {
    await played("away", { home: "rival", score: [1, 0], at: "2026-12-01" });
    await played("future", { score: [0, 0], at: "2026-12-20", status: "scheduled" });
    expect(await loadLastHomeMatch(db, "club")).toBeNull();
  });

  it("bere nejnovější domácí zápas z ligy i poháru", async () => {
    await played("l1", { score: [2, 1], at: "2026-12-01" });
    expect(await loadLastHomeMatch(db, "club")).toEqual({ homeName: "Sokol Domácí", awayName: "Tatran Hosté", homeScore: 2, awayScore: 1 });
    await db.prepare("INSERT INTO cup_matches VALUES ('c1', 'ct-club', 'ct-big', 'simulated', 0, 7, '2026-12-05', '2026-12-05', '2026-12-05')").run();
    expect(await loadLastHomeMatch(db, "club")).toEqual({ homeName: "Sokol Domácí", awayName: "Velkoklub", homeScore: 0, awayScore: 7 });
  });

  it("výsledek zápasu, který manažer ještě neviděl, tabule neprozradí", async () => {
    await played("seen", { score: [2, 1], at: "2026-12-01" });
    await played("unseen", { score: [0, 5], at: "2026-12-08", seen: null });
    expect(await loadLastHomeMatch(db, "club")).toMatchObject({ homeScore: 2, awayScore: 1 });
  });

  it("u klubu vedeného AI platí poslední zápas, i když ho nikdo neviděl", async () => {
    await played("ai", { home: "robot", score: [3, 3], at: "2026-12-08", seen: null });
    expect(await loadLastHomeMatch(db, "robot")).toMatchObject({ homeName: "AI Lhota", homeScore: 3, awayScore: 3 });
  });
});
