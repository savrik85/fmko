/** Okresní ples nad skutečnou databází: pozvánka, odpovědi do uzávěrky a připomínka. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });
vi.mock("../lib/ai-provider", async (original) => ({
  ...(await original<typeof import("../lib/ai-provider")>()), generateText: async () => null, aiContextFromEnv: async () => ({ provider: "off" }),
}));

import { resolveDueDistrictEvents } from "../events/district-event-db";
import { handleDistrictEventReply } from "../events/district-event-db";
import { answerBall } from "./invite";
import { wipeAiClubForNewcomer } from "../ai-clubs/overwrite";
import { tickBall } from "./tick";
import { ballRouter } from "../routes/ball";

const SOUTH = "ball-s91-south";
const PRAGUE = "ball-s91-prague";
const INVITE = new Date("2027-01-08T08:31:00Z");
const BEFORE_DEADLINE = new Date("2027-01-15T16:59:00Z");
const DEADLINE = new Date("2027-01-15T17:00:00Z");

let t: DistrictTestDb;
const kv = new Map<string, string>();
const sent: unknown[] = [];
const env = () => ({ DB: t.db, CACHE_KV: { get: async (key: string) => kv.get(key) ?? null }, MATCH_QUEUE: { send: async (m: unknown) => { sent.push(m); } } }) as never;
const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const one = <T>(sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).first<T>();
const all = async <T>(sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).all<T>()).results;
const row = (teamId: string, eventId = SOUTH) => one<{ choice: string | null; raffle_gift: number; guest: string | null; conv_id: string }>("SELECT choice, raffle_gift, guest, conv_id FROM district_event_teams WHERE event_id = ? AND team_id = ?", eventId, teamId);
const answer = (teamId: string, over: Partial<Parameters<typeof answerBall>[1]> = {}, now = BEFORE_DEADLINE) =>
  answerBall(t.db, { eventId: SOUTH, teamId, choice: "with_players", gift: 0, guest: null, ...over }, now);

async function seedRounds(leagueId: string): Promise<void> {
  for (const [week, day, name] of [[20, "2027-01-14", "thursday"], [21, "2027-01-18", "monday"], [26, "2027-02-04", "thursday"]] as const) {
    await run("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES (?, ?, 91, ?, ?, ?)", `${leagueId}-${week}`, leagueId, week, name, `${day}T17:00:00.000Z`);
  }
}

beforeAll(async () => { t = await createDistrictDb(); });
afterAll(async () => { await t.dispose(); });
beforeEach(async () => {
  await clearDistrictDb(t.db);
  kv.clear();
  sent.length = 0;
  for (const id of ["a", "b"]) await seedClub(t.db, { id });
  await seedClub(t.db, { id: "st", district: "Strakonice" });
  await seedClub(t.db, { id: "pr", district: "Praha" });
  await seedClub(t.db, { id: "bot", userId: "ai" });
  for (const league of ["l-Prachatice", "l-Strakonice", "l-Praha"]) await seedRounds(league);
});

describe("pozvánka na ples", () => {
  it("týden předem založí ples pro jih a zvlášť pro Prahu, AI kluby ne a podruhé nic", async () => {
    await tickBall(env(), new Date("2027-01-08T07:59:00Z"));
    expect(await all("SELECT id FROM district_events")).toHaveLength(0);

    await tickBall(env(), INVITE);
    await tickBall(env(), new Date("2027-01-08T09:31:00Z"));
    const events = await all("SELECT id, kind, status, event_date, deadline_at, district, districts, place FROM district_events ORDER BY id");
    expect(events).toEqual([
      { id: PRAGUE, kind: "ball", status: "announced", event_date: "2027-01-15", deadline_at: "2027-01-15T17:00:00.000Z", district: "Praha", districts: '["Praha"]', place: "Národní dům Smíchov" },
      { id: SOUTH, kind: "ball", status: "announced", event_date: "2027-01-15", deadline_at: "2027-01-15T17:00:00.000Z", district: "Prachatice", districts: '["Prachatice","Strakonice"]', place: "Kulturní dům Prachatice" },
    ]);
    expect((await all<{ team_id: string }>("SELECT team_id FROM district_event_teams ORDER BY team_id")).map((r) => r.team_id)).toEqual(["a", "b", "pr", "st"]);
    const invites = await all<{ body: string; metadata: string }>("SELECT body, metadata FROM messages");
    expect(invites).toHaveLength(4);
    expect(invites[0].body).toContain("v pátek 15. 1.");
    expect(JSON.parse(invites[0].metadata)).toMatchObject({ type: "district_event", options: [{ id: "with_players" }, { id: "alone" }, { id: "skip" }] });
    expect(await all("SELECT id FROM notifications")).toHaveLength(4);
  });

  it("vypnutý ples se neohlásí; tři dny předem ještě ano, dva už ne", async () => {
    kv.set("district_ball", "off");
    await tickBall(env(), INVITE);
    expect(await all("SELECT id FROM district_events")).toHaveLength(0);
    kv.clear();
    await tickBall(env(), new Date("2027-01-13T10:00:00Z"));
    expect(await all("SELECT id FROM district_events")).toHaveLength(0);
    await tickBall(env(), new Date("2027-01-12T10:00:00Z"));
    expect(await all("SELECT id FROM district_events")).toHaveLength(2);
  });

  it("pohár v sobotu po plese ho posune o týden", async () => {
    await run("INSERT INTO cup_competitions (id, season_number, name, total_rounds) VALUES ('cup', 91, 'Pohár', 1)");
    await run("INSERT INTO cup_matches (id, cup_id, round, bracket_pos, scheduled_at) VALUES ('cm', 'cup', 1, 0, '2027-01-16T11:00:00.000Z')");
    await tickBall(env(), INVITE);
    expect(await all("SELECT id FROM district_events")).toHaveLength(0);
    await tickBall(env(), new Date("2027-01-15T08:31:00Z"));
    expect((await one<{ event_date: string }>("SELECT event_date FROM district_events WHERE id = ?", SOUTH))!.event_date).toBe("2027-01-22");
  });

  it("zavře staré tlačítko plesu a nový klub pozve dodatečně", async () => {
    await run("INSERT INTO seasonal_events (id, league_id, type, title, description, effects, season, game_week, team_id) VALUES ('old', 'l-Prachatice', 'ples', 'Fotbalový ples', '', '[]', '91', 20, 'a'), ('other', 'l-Prachatice', 'pout', 'Pouť', '', '[]', '91', 20, 'a')");
    await tickBall(env(), INVITE);
    expect(await all("SELECT id, status, chosen_choice_id FROM seasonal_events ORDER BY id")).toEqual([
      { id: "old", status: "resolved", chosen_choice_id: "replaced" }, { id: "other", status: "pending", chosen_choice_id: null }]);
    await seedClub(t.db, { id: "late" });
    await tickBall(env(), new Date("2027-01-10T08:31:00Z"));
    expect(await row("late")).toMatchObject({ choice: null });
    await seedClub(t.db, { id: "tooLate" });
    await tickBall(env(), new Date("2027-01-15T17:31:00Z"));
    expect(await row("tooLate")).toBeNull();
  });
});

describe("kdo s kým tančí", () => {
  const LIPA = "ball-s91-lipa";
  const invitedTo = async (eventId: string) => (await all<{ team_id: string }>("SELECT team_id FROM district_event_teams WHERE event_id = ? ORDER BY team_id", eventId)).map((r) => r.team_id);
  const seedDistrict = async (district: string, ids: string[]) => { for (const id of ids) await seedClub(t.db, { id, district }); };

  it("do Prachatic jede jen jih Čech", async () => {
    await seedDistrict("České Budějovice", ["cb"]);
    await seedDistrict("Český Krumlov", ["ck"]);
    await seedDistrict("Česká Lípa", ["l1", "l2", "l3"]);
    await seedDistrict("Semily", ["x1", "x2", "x3", "x4", "x5"]);
    await tickBall(env(), INVITE);
    expect(await invitedTo(SOUTH)).toEqual(["a", "b", "cb", "ck", "st"]);
    expect(await invitedTo(PRAGUE)).toEqual(["pr"]);
    expect((await one<{ districts: string }>("SELECT districts FROM district_events WHERE id = ?", SOUTH))!.districts)
      .toBe('["Prachatice","Strakonice","České Budějovice","Český Krumlov"]');
    // Tři trenéři z Lípy na vlastní ples nestačí a okres, který v seznamu není, nedostane nic.
    expect(await all("SELECT id FROM district_events")).toHaveLength(2);
    expect(await all("SELECT id FROM notifications")).toHaveLength(6);
  });

  it("Česká Lípa má vlastní ples, jakmile tam jsou čtyři trenéři", async () => {
    await seedDistrict("Česká Lípa", ["l1", "l2", "l3"]);
    await seedClub(t.db, { id: "lbot", district: "Česká Lípa", userId: "ai" });
    await tickBall(env(), INVITE);
    expect(await all("SELECT id FROM district_events WHERE id = ?", LIPA)).toHaveLength(0);
    await seedClub(t.db, { id: "l4", district: "Česká Lípa" });
    await tickBall(env(), new Date("2027-01-10T08:31:00Z"));
    expect(await one("SELECT district, districts, place, event_date FROM district_events WHERE id = ?", LIPA))
      .toEqual({ district: "Česká Lípa", districts: '["Česká Lípa"]', place: "Kulturní dům Crystal", event_date: "2027-01-15" });
    expect(await invitedTo(LIPA)).toEqual(["l1", "l2", "l3", "l4"]);
    expect(await invitedTo(SOUTH)).toEqual(["a", "b", "st"]);
  });

  it("čtvrtý trenér až dva dny před plesem už nic nezaloží", async () => {
    await seedDistrict("Česká Lípa", ["l1", "l2", "l3"]);
    await tickBall(env(), INVITE);
    await seedClub(t.db, { id: "l4", district: "Česká Lípa" });
    await tickBall(env(), new Date("2027-01-13T10:00:00Z"));
    expect(await all("SELECT id FROM district_events")).toHaveLength(2);
  });

  it("staré tlačítko plesu zavře jen klubům, které na nový ples zve", async () => {
    await seedDistrict("Česká Lípa", ["l1"]);
    await run("INSERT INTO seasonal_events (id, league_id, type, title, description, effects, season, game_week, team_id) VALUES ('oldA', 'l-Prachatice', 'ples', 'Fotbalový ples', '', '[]', '91', 20, 'a'), ('oldL', 'l-Česká Lípa', 'ples', 'Fotbalový ples', '', '[]', '91', 20, 'l1')");
    await tickBall(env(), INVITE);
    expect(await all("SELECT id, status FROM seasonal_events ORDER BY id")).toEqual([{ id: "oldA", status: "resolved" }, { id: "oldL", status: "pending" }]);
  });
});

describe("odpověď trenéra", () => {
  beforeEach(async () => { await tickBall(env(), INVITE); });

  it("platí poslední volba před uzávěrkou, v 18:00 už nic", async () => {
    expect(await answer("a", { choice: "alone", gift: 500 })).toMatchObject({ ok: true });
    expect(await answer("a", { gift: 1500, guest: "mayor" })).toMatchObject({ ok: true });
    expect(await answer("a", { choice: "skip" }, DEADLINE)).toMatchObject({ ok: false, error: expect.stringContaining("Uzávěrka") });
    expect(await row("a")).toMatchObject({ choice: "with_players", raffle_gift: 1500, guest: "mayor" });
  });

  it("kdo nejde, nic nedává a nikoho nezve", async () => {
    await answer("a", { choice: "alone", gift: 1500, guest: "mayor" });
    await answer("a", { choice: "skip", gift: 1500, guest: "mayor" });
    expect(await row("a")).toMatchObject({ choice: "skip", raffle_gift: 0, guest: null });
  });

  it("sponzora ke stolu pozve jen klub, který ho má; nepozvaný klub nic", async () => {
    expect(await answer("a", { guest: "sponsor" })).toMatchObject({ ok: false, error: expect.stringContaining("sponzor") });
    await run("INSERT INTO district_sponsors (id, district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max) VALUES (7, 'Prachatice', 'Autoservis Mikeš', 'autoservis', 1, 2, 1, 2)");
    await run("INSERT INTO sponsor_contracts (id, team_id, sponsor_name, sponsor_type, monthly_amount, sponsor_id) VALUES ('sc', 'a', 'Autoservis Mikeš', 'autoservis', 100, 7)");
    expect(await answer("a", { guest: "sponsor" })).toMatchObject({ ok: true });
    expect(await row("a")).toMatchObject({ guest: "sponsor" });
    expect(await answer("bot")).toMatchObject({ ok: false });
    expect(await answer("pr")).toMatchObject({ ok: false });
  });

  it("v SMS stačí tlačítko nebo vlastní slova, nejasnou odpověď organizátor nebere", async () => {
    const convId = (await row("a"))!.conv_id;
    const reply = (text: string, option: string | null = null, now = BEFORE_DEADLINE) => handleDistrictEventReply(t.db, convId, "a", text, option, now);
    const last = async () => (await one<{ body: string; metadata: string | null }>("SELECT body, metadata FROM messages WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1", convId))!;
    await reply("a kolik to bude stát?");
    expect((await row("a"))!.choice).toBeNull();
    expect(JSON.parse((await last()).metadata!)).toMatchObject({ options: [{ id: "with_players" }, { id: "alone" }, { id: "skip" }] });
    await reply("Jasně, vezmu i kluky!");
    expect((await row("a"))!.choice).toBe("with_players");
    expect(JSON.parse((await last()).metadata!)).toMatchObject({ type: "guide", href: "/udalosti" });
    await reply("", "skip");
    expect((await row("a"))!.choice).toBe("skip");
    await reply("", "alone", DEADLINE);
    expect((await row("a"))!.choice).toBe("skip");
    expect((await last()).body).toContain("Uzávěrka");
    // I nejasná zpráva po uzávěrce se dozví, že je pozdě. Tlačítka by nabízela něco, co už nejde.
    await reply("a kolik to bude stát?", null, DEADLINE);
    expect(await last()).toMatchObject({ body: expect.stringContaining("Uzávěrka"), metadata: null });
  });

  it("nový trenér převzatého klubu dostane vlastní pozvánku a volbu po předchůdci nezdědí", async () => {
    await answer("a", { gift: 1500 });
    await wipeAiClubForNewcomer(t.db, "a", { now: BEFORE_DEADLINE, previousName: "Klub a" });
    expect(await row("a")).toBeNull();
    await tickBall(env(), new Date("2027-01-11T08:31:00Z"));
    expect(await row("a")).toMatchObject({ choice: null, raffle_gift: 0 });
    expect(await all("SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = 'a'")).toHaveLength(1);
  });

  it("cena a host vydrží, když trenér jen v SMS změní, s kým jde", async () => {
    await answer("a", { gift: 1500, guest: "mayor" });
    await handleDistrictEventReply(t.db, (await row("a"))!.conv_id, "a", "", "alone", BEFORE_DEADLINE);
    expect(await row("a")).toMatchObject({ choice: "alone", raffle_gift: 1500, guest: "mayor" });
  });
});

describe("připomínka a noční běh", () => {
  it("ve čtvrtek večer jednou a jen tomu, kdo neodpověděl", async () => {
    await tickBall(env(), INVITE);
    await answer("a", { choice: "skip" });
    await run("DELETE FROM notifications");
    await tickBall(env(), new Date("2027-01-14T17:31:00Z"));
    expect(await all("SELECT id FROM notifications")).toHaveLength(0);
    await tickBall(env(), new Date("2027-01-14T18:31:00Z"));
    await tickBall(env(), new Date("2027-01-14T19:31:00Z"));
    const reminders = await all<{ team_id: string; title: string; body: string }>("SELECT team_id, title, body FROM notifications ORDER BY team_id");
    expect(reminders.map((r) => r.team_id)).toEqual(["b", "pr", "st"]);
    expect(reminders[0].body).toContain("18:00");
  });

  it("noční tick na ples nesáhne", async () => {
    await tickBall(env(), INVITE);
    expect(await resolveDueDistrictEvents(env(), "2027-01-16")).toBe(0);
    expect((await one<{ status: string }>("SELECT status FROM district_events WHERE id = ?", SOUTH))!.status).toBe("announced");
  });
});

describe("uložení volby z Událostí", () => {
  const put = (teamId: string, body: unknown, userId: string | null = "u-a") => ballRouter.request(
    `/teams/${teamId}/ball/${SOUTH}`,
    { method: "PUT", headers: { "Content-Type": "application/json", Authorization: "Bearer x" }, body: typeof body === "string" ? body : JSON.stringify(body) },
    { ...(env() as object), SESSION_KV: { get: async () => (userId ? JSON.stringify({ userId, teamId: null }) : null) } } as never,
  );
  const good = { choice: "with_players", gift: 500, guest: "mayor" };

  beforeEach(async () => {
    await run("UPDATE teams SET user_id = 'u-' || id WHERE user_id != 'ai'");
    // Cesta se řídí skutečnými hodinami, proto uzávěrka daleko v budoucnu.
    await tickBall(env(), INVITE);
    await run("UPDATE district_events SET deadline_at = '2999-01-01T00:00:00.000Z'");
  });

  it("uloží volbu vlastnímu klubu, cizímu ne", async () => {
    expect((await put("a", good, null)).status).toBe(401);
    expect((await put("b", good)).status).toBe(403);
    expect((await row("b"))!.choice).toBeNull();
    expect((await put("a", good)).status).toBe(200);
    expect(await row("a")).toMatchObject({ choice: "with_players", raffle_gift: 500, guest: "mayor" });
  });

  it("nesmyslnou volbu, cenu ani hosta nevezme", async () => {
    for (const bad of [{ ...good, choice: "maybe" }, { ...good, gift: 700 }, { ...good, gift: "500" }, { ...good, guest: "president" }, {}, "není json"]) {
      expect((await put("a", bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await row("a"))!.choice).toBeNull();
  });

  it("po uzávěrce vrátí důvod", async () => {
    await run("UPDATE district_events SET deadline_at = '2000-01-01T00:00:00.000Z'");
    const res = await put("a", good);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("Uzávěrka") });
  });
});
