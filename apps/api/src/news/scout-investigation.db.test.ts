/** Článek „Zpravodaj zjistil“ na skutečné D1 se všemi migracemi: kdy vyjde, kde všude a komu o něm přijde SMS. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../index";
import { leagueRouter } from "../routes/league";
import { pressKnows } from "../scouting/scout-sightings";
import { createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { loadFeedArticles } from "./feed";
import { SCOUT_NEWS_TYPE, publishAt, publishScoutInvestigations } from "./scout-investigation";

let testDb: DistrictTestDb;
let db: D1Database;
let env: Bindings;
const kvStore = new Map<string, string>();
const model = vi.fn(async (): Promise<{ response: string }> => ({ response: "" }));
const DAY = 86_400_000;
const VISIT = "2026-12-21T05:00:00Z";

/** Poledne v den, kdy už článek o návštěvě smí vyjít. */
const readyDay = (reportId: string) => new Date(Math.ceil(publishAt(reportId, VISIT).getTime() / DAY) * DAY + 11 * 3_600_000);

async function insertReport(tag: string, o: { scoutClub: string; playerId: string; clubName: string; known?: boolean }) {
  let id = "";
  for (let i = 0; !id; i++) if (pressKnows(`${tag}-${i}`) === (o.known ?? true)) id = `${tag}-${i}`;
  await db.prepare(
    `INSERT INTO scout_reports (id, team_id, assignment_id, source, club_name, distance_km, player_data, first_name, last_name, age, position,
       rating_lo, rating_hi, expires_at, created_game_date, created_at)
     VALUES (?, ?, ?, 'village_club', ?, 5, ?, 'X', 'Y', 20, 'MID', 40, 50, '2027-03-01', '2026-12-21', ?)`,
  ).bind(id, o.scoutClub, `as-${o.scoutClub}`, o.clubName, JSON.stringify({ gamePlayerId: o.playerId }), VISIT).run();
  return id;
}

interface NewsRow { id: string; league_id: string; team_id: string; headline: string; body: string; journalist_id: string | null; season_number: number }
const articles = async () => (await db.prepare("SELECT * FROM news WHERE type = ? ORDER BY rowid").bind(SCOUT_NEWS_TYPE).all<NewsRow>()).results;
const messagesOf = async (teamId: string) => (await db.prepare(
  "SELECT m.body, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? AND c.title = 'Redakce Zpravodaje'",
).bind(teamId).all<{ body: string; metadata: string }>()).results;

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  // Na testu i produkci sloupec je, v migracích chybí.
  await db.prepare("ALTER TABLE news ADD COLUMN match_id TEXT").run();
  await seedClub(db, { id: "home" });
  await seedClub(db, { id: "away" });
  await seedClub(db, { id: "far", district: "Strakonice" });
  await seedClub(db, { id: "bot", userId: "ai" });
  await seedU21Team(db, "home", { players: 1 });
  for (const id of ["home", "away", "far", "bot"]) {
    await db.batch([
      db.prepare(
        `INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, weekly_wage, signing_fee, avatar)
         VALUES (?, 'Prachatice', ?, 'skaut', 'skaut', 'Karel', 'Oko', 'm', 40, 300, 900, '{}')`,
      ).bind(`sc-${id}`, id),
      db.prepare(
        `INSERT INTO scout_assignments (id, team_id, staff_id, age_min, age_max, radius_km, weekly_cost, weeks_total, started_game_date)
         VALUES (?, ?, ?, 15, 40, 60, 500, 1, '2026-12-20')`,
      ).bind(`as-${id}`, id, `sc-${id}`),
    ]);
  }
  const kv = { get: async (key: string) => kvStore.get(key) ?? null, put: async (key: string, value: string) => { kvStore.set(key, value); } } as unknown as KVNamespace;
  env = { DB: db, SESSION_KV: kv, CACHE_KV: kv, AI: { run: model } } as unknown as Bindings;
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => {
  kvStore.clear();
  kvStore.set("ai_provider", "off");
  model.mockReset();
  for (const t of ["scout_reports", "messages", "conversations", "news"]) await db.prepare(`DELETE FROM ${t}`).run();
});

describe("kdy a kde článek vyjde", () => {
  it("vyjde až den po návštěvě, v soutěži hráče i v soutěži klubu, který skauta poslal, a oba trenéři dostanou odkaz do svých novin", async () => {
    const id = await insertReport("r", { scoutClub: "far", playerId: "home-p1", clubName: "Klub home" });
    expect(await publishScoutInvestigations(env, new Date("2026-12-21T12:00:00Z"))).toBe(0);
    expect(await publishScoutInvestigations(env, readyDay(id))).toBe(1);

    const [main, copy, ...rest] = await articles();
    expect(rest).toHaveLength(0);
    expect(main).toMatchObject({ league_id: "l-Prachatice", team_id: "home", season_number: 91, journalist_id: expect.any(String) });
    expect(copy).toMatchObject({ league_id: "l-Strakonice", team_id: "far", headline: main.headline, body: main.body, journalist_id: main.journalist_id });
    expect(JSON.parse(main.body)).toEqual({
      article: expect.stringContaining("Jan Hráčhome1"), playerId: "home-p1", playerName: "Jan Hráčhome1",
      teamId: "home", teamName: "Klub home", scouts: [{ teamId: "far", teamName: "Klub far" }],
    });

    for (const [teamId, article, about] of [["home", main, "tvém hráči"], ["far", copy, "tvém skautovi"]] as const) {
      const [sms, ...others] = await messagesOf(teamId);
      expect(others).toHaveLength(0);
      expect(sms.body).toBe(`📰 Dnes píšeme o ${about}: „${article.headline}“`);
      expect(JSON.parse(sms.metadata)).toMatchObject({ type: "guide", href: `/zpravodaj?article=${article.id}`, newsId: article.id });
      const feed = await loadFeedArticles(db, article.league_id, teamId);
      expect(feed.filter((a) => a.type === SCOUT_NEWS_TYPE).map((a) => a.id)).toEqual([article.id]);
    }
    expect(await messagesOf("away")).toHaveLength(0);
  });

  it("na stránce redaktora je článek jednou, i když vyšel ve dvou soutěžích", async () => {
    const id = await insertReport("r", { scoutClub: "far", playerId: "home-p1", clubName: "Klub home" });
    await publishScoutInvestigations(env, readyDay(id));
    const [main, copy] = await articles();
    expect(copy.journalist_id).toBe(main.journalist_id);
    const res = await leagueRouter.request(`/journalists/${main.journalist_id}`, {}, env);
    expect((await res.json<{ articles: Array<{ id: string }> }>()).articles.map((a) => a.id)).toEqual([main.id]);
  });

  it("jeden hráč jednou za měsíc, soutěž jednou za deset dní", async () => {
    const id = await insertReport("r", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home" });
    const first = readyDay(id);
    expect(await publishScoutInvestigations(env, first)).toBe(1);
    await insertReport("other", { scoutClub: "away", playerId: "home-p2", clubName: "Klub home" });
    expect(await publishScoutInvestigations(env, first)).toBe(0);
    expect(await publishScoutInvestigations(env, new Date(Date.parse(VISIT) + 7 * DAY + 6 * 3_600_000))).toBe(0);
    expect(await articles()).toHaveLength(1);
    // Po deseti dnech už soutěž článek mít smí, ale o jiném hráči.
    await db.prepare("UPDATE scout_reports SET created_at = ?").bind(new Date(first.getTime() + 6 * DAY).toISOString()).run();
    expect(await publishScoutInvestigations(env, new Date(first.getTime() + 11 * DAY))).toBe(1);
    expect((await articles()).map((a) => JSON.parse(a.body).playerId)).toEqual(["home-p1", "home-p2"]);
  });

  it("v noci, o staré návštěvě a o skautovi, kterého redakce nezachytila, nevyjde nic", async () => {
    const id = await insertReport("r", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home" });
    await insertReport("hidden", { scoutClub: "far", playerId: "home-p2", clubName: "Klub home", known: false });
    expect(await publishScoutInvestigations(env, new Date(readyDay(id).getTime() + 12 * 3_600_000))).toBe(0);
    expect(await publishScoutInvestigations(env, new Date(Date.parse(VISIT) + 9 * DAY + 6 * 3_600_000))).toBe(0);
  });

  it("hráč lidského klubu má přednost před hráčem AI klubu a AI klub SMS nedostane", async () => {
    await insertReport("bot", { scoutClub: "home", playerId: "bot-p1", clubName: "Klub bot" });
    const late = new Date(Date.parse(VISIT) + 5 * DAY + 6 * 3_600_000);
    const id = await insertReport("mine", { scoutClub: "bot", playerId: "home-y1", clubName: "Klub home U21" });
    expect(publishAt(id, VISIT) <= late).toBe(true);
    expect(await publishScoutInvestigations(env, late)).toBe(1);
    expect((await articles()).map((a) => [a.league_id, JSON.parse(a.body).playerId])).toEqual([["l-Prachatice", "home-y1"]]);
    expect(await messagesOf("home")).toHaveLength(1);
    expect(await messagesOf("bot")).toHaveLength(0);
  });
});

describe("článek od modelu", () => {
  const TEXT = "Jan Hráčhome1 z klubu Klub home má pozorovatele. Redakce zjistila, že se na něj byl podívat skaut klubu Klub away, a tak už to ví i sousedi.";

  it("dobrý se vydá tak, jak ho model napsal", async () => {
    kvStore.set("ai_provider", "workers-ai");
    model.mockResolvedValue({ response: JSON.stringify({ headline: "Za plotem někdo stál", text: TEXT }) });
    const id = await insertReport("r", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home" });
    expect(await publishScoutInvestigations(env, readyDay(id))).toBe(1);
    const [article] = await articles();
    expect(article.headline).toBe("Za plotem někdo stál");
    expect(JSON.parse(article.body).article).toBe(TEXT);
  });

  it("s vymyšlenou nabídkou se zahodí a vyjde šablona", async () => {
    kvStore.set("ai_provider", "workers-ai");
    model.mockResolvedValue({ response: JSON.stringify({ headline: "Za plotem někdo stál", text: `${TEXT} Nabídka už je na stole.` }) });
    const id = await insertReport("r", { scoutClub: "away", playerId: "home-p1", clubName: "Klub home" });
    expect(await publishScoutInvestigations(env, readyDay(id))).toBe(1);
    const [article] = await articles();
    expect(JSON.parse(article.body).article).not.toContain("Nabídka");
    expect(JSON.parse(article.body).article).toContain("Klub away");
  });
});
