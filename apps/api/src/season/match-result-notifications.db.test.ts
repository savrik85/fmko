/** Oznámení o výsledku zápasu nad skutečnou D1: výsledek U21 patří pod áčko, ne pod tým U21, který nikdo neotevírá. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";
import type { Bindings } from "../index";
import { sendMatchResultNotifications } from "./league-round";

const push = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../community/web-push", async (original) => ({ ...(await original<object>()), sendWebPushToTeam: push }));
vi.mock("../injuries/match-injury-alerts", () => ({ notifyMatchInjuries: async () => {} }));

let miniflare: Miniflare;
let db: D1Database;

beforeAll(async () => {
  miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await miniflare.getD1Database("DB");
  await db.batch([
    db.prepare("CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT, team_type TEXT, parent_team_id TEXT)"),
    db.prepare("CREATE TABLE notification_preferences (team_id TEXT PRIMARY KEY)"),
    db.prepare("CREATE TABLE matches (id TEXT PRIMARY KEY, home_team_id TEXT, away_team_id TEXT, home_score INTEGER, away_score INTEGER)"),
    db.prepare("CREATE TABLE notifications (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, body TEXT, action_url TEXT, read INTEGER DEFAULT 0)"),
    // Tým U21 nese stejného uživatele jako áčko, klub bez trenéra má „ai“.
    db.prepare(`INSERT INTO teams (id, name, user_id, team_type, parent_team_id) VALUES
      ('lhota', 'Sokol Lhota', 'u1', 'senior', NULL), ('lhota-u21', 'Sokol Lhota U21', 'u1', 'u21', 'lhota'),
      ('zbytiny', 'FK Zbytiny', 'u2', 'senior', NULL), ('zbytiny-u21', 'FK Zbytiny U21', 'u2', 'u21', 'zbytiny'),
      ('bot', 'SK Bez trenéra', 'ai', 'senior', NULL), ('bot-u21', 'SK Bez trenéra U21', 'ai', 'u21', 'bot')`),
    db.prepare(`INSERT INTO matches VALUES
      ('youth', 'lhota-u21', 'zbytiny-u21', 3, 1), ('youth-bot', 'bot-u21', 'lhota-u21', 0, 2), ('senior', 'lhota', 'bot', 1, 0)`),
  ]);
}, 30_000);

afterAll(async () => { await miniflare.dispose(); });
beforeEach(async () => { push.mockClear(); await db.prepare("DELETE FROM notifications").run(); });

const notify = (...matchIds: string[]) => sendMatchResultNotifications(
  { VAPID_PUBLIC_KEY: "public", VAPID_PRIVATE_KEY: "private", VAPID_SUBJECT: "mailto:x@example.com" } as unknown as Bindings,
  db, matchIds.map((matchId) => ({ matchId, matchType: "human_vs_human" })),
);
const sent = async () => (await db.prepare("SELECT team_id, title, body, action_url FROM notifications ORDER BY team_id").all()).results;

describe("oznámení o výsledku", () => {
  it("zápas U21 se hlásí oběma áčkům i s výsledkem a bez zprávy do telefonu", async () => {
    await notify("youth");
    const u21 = { title: "U21 dohrála", body: "Sokol Lhota U21 3:1 FK Zbytiny U21", action_url: "/u21?tab=liga" };
    expect(await sent()).toEqual([{ team_id: "lhota", ...u21 }, { team_id: "zbytiny", ...u21 }]);
    expect(push).not.toHaveBeenCalled();
  });

  it("klub bez trenéra nedostane nic", async () => {
    await notify("youth-bot");
    expect((await sent()).map((n) => n.team_id)).toEqual(["lhota"]);
  });

  it("zápas áčka se hlásí jako dosud, i do telefonu", async () => {
    await notify("senior");
    expect(await sent()).toEqual([{ team_id: "lhota", title: "⚽ Zápas skončil!", body: "Sokol Lhota vs SK Bez trenéra, výsledek čeká v aplikaci.", action_url: "/zapas" }]);
    expect(push).toHaveBeenCalledTimes(1);
  });
});
