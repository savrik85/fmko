/** Oznámení den před zápasem nad skutečnou D1: zápas U21 patří pod áčko, ne pod tým U21. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { remindNextMatch } from "./team-day";

let miniflare: Miniflare;
let db: D1Database;

beforeAll(async () => {
  miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await miniflare.getD1Database("DB");
  await db.prepare("CREATE TABLE teams (id TEXT PRIMARY KEY, parent_team_id TEXT, team_type TEXT, user_id TEXT DEFAULT 'coach')").run();
  await db.prepare("CREATE TABLE u21_lineup_rules (team_id TEXT PRIMARY KEY, formation TEXT, must_play TEXT NOT NULL DEFAULT '[]')").run();
  await db.prepare("CREATE TABLE notifications (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, body TEXT, action_url TEXT, read INTEGER DEFAULT 0)").run();
}, 30_000);

afterAll(async () => { await miniflare.dispose(); });

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM teams"), db.prepare("DELETE FROM notifications"),
    db.prepare("INSERT INTO teams (id, parent_team_id, team_type) VALUES ('club', NULL, 'senior'), ('club-u21', 'club', 'u21'), ('orphan', NULL, 'u21')"),
  ]);
});

const MATCH = { calendarId: "round", scheduledAt: "2026-12-30T17:00:00.000Z", gameDate: "2026-12-29T17:00:00.000Z" };
const sent = async () => (await db.prepare("SELECT team_id, title, body, action_url FROM notifications").all()).results;

describe("oznámení den před zápasem", () => {
  it("áčko dostane výzvu k sestavě", async () => {
    await remindNextMatch({ DB: db }, { id: "club", team_type: "senior" }, "SK Lhota", MATCH);
    expect(await sent()).toEqual([{ team_id: "club", title: "Zítra hrajeme! Nastav sestavu", body: "Zápas proti SK Lhota", action_url: "/zapas" }]);
  });

  it("zápas U21 se hlásí pod áčkem a na sestavu nevyzývá (řádek týmu id áčka nenese)", async () => {
    await remindNextMatch({ DB: db }, { id: "club-u21", team_type: "u21" }, "SK Lhota U21", MATCH);
    expect(await sent()).toEqual([{ team_id: "club", title: "Zítra hraje U21", body: "Zápas proti SK Lhota U21. Sestava se složí sama.", action_url: "/u21" }]);
  });

  it("U21 bez áčka nic neposílá", async () => {
    await remindNextMatch({ DB: db }, { id: "orphan", team_type: "u21" }, "SK Lhota U21", MATCH);
    expect(await sent()).toEqual([]);
  });
});
