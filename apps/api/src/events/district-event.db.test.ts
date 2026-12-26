/** Okresní akce nad skutečnou databází: nepovedené pokusy, omluva, utnutý běh, datum v pozvánce a připomínka. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";

const model = vi.hoisted(() => ({ generateText: vi.fn<(ctx: unknown, prompt: string) => Promise<string | null>>() }));
vi.mock("../lib/ai-provider", async (original) => ({
  ...(await original<typeof import("../lib/ai-provider")>()),
  generateText: model.generateText,
  aiContextFromEnv: async () => ({ provider: "gemini" }),
}));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });

import { announceDistrictEvent, finishStuckDistrictEvents, remindUnansweredDistrictEvents, resolveDistrictEvent, resolveDueDistrictEvents } from "./district-event-db";
import { eventIcon, whenPhrase } from "./district-event";
import { createRng } from "../generators/rng";

let t: DistrictTestDb;
const one = <T>(sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).first<T>();
const all = async <T>(sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).all<T>()).results;
const env = () => ({ DB: t.db }) as never;
const statusOf = async (id: string) => (await one<{ status: string }>("SELECT status FROM district_events WHERE id = ?", id))!.status;
const moraleOf = async (id: string) => (await one<{ m: number }>("SELECT json_extract(life_context, '$.morale') AS m FROM players WHERE id = ?", id))!.m;

/** Scéna, ve které první hráč dostane náladu a oba trenéři si vlezou na nervy. */
const REPORT = JSON.stringify({
  headline: "Pouť, na kterou se nezapomene", body: "Bylo veselo.",
  scenes: [{ text: "Hádka u kolotoče.", who: ["C1", "C2", "P1"], players: [{ key: "P1", effects: [{ kind: "morale", value: 5 }] }], coaches: [{ a: "C1", b: "C2", respect: -10, heat: 15 }], squad_morale: [{ coach: "C1", delta: 2 }] }],
});

async function fairWith(eventDate: string): Promise<string> {
  const { eventId } = await announceDistrictEvent(env(), { district: "Prachatice", title: "Pouť", place: "Vacov", description: "Kolotoče.", eventDate });
  await t.db.prepare("UPDATE district_event_teams SET choice = 'with_players' WHERE event_id = ?").bind(eventId).run();
  return eventId;
}

beforeAll(async () => { t = await createDistrictDb(); });
afterAll(async () => { await t.dispose(); });
beforeEach(async () => {
  await clearDistrictDb(t.db);
  model.generateText.mockReset();
  model.generateText.mockResolvedValue(null);
  await seedClub(t.db, { id: "a" });
  await seedClub(t.db, { id: "b" });
});

describe("nepovedené pokusy modelu", () => {
  it("akce se zruší až po třetím a každý klub dostane omluvu", async () => {
    const id = await fairWith("2027-01-09");
    await resolveDistrictEvent(env(), id);
    await resolveDistrictEvent(env(), id);
    expect(await statusOf(id)).toBe("announced");
    expect(await all("SELECT id FROM messages WHERE body LIKE '%nekonala%'")).toHaveLength(0);

    await resolveDistrictEvent(env(), id);
    expect(await statusOf(id)).toBe("failed");
    const apologies = await all<{ team_id: string; ai_thread_active: number }>(
      "SELECT c.team_id, c.ai_thread_active FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.body LIKE '%nekonala%' ORDER BY c.team_id");
    expect(apologies).toEqual([{ team_id: "a", ai_thread_active: 0 }, { team_id: "b", ai_thread_active: 0 }]);
  });
});

describe("běh utnutý uprostřed vyhodnocení", () => {
  it("po hodině se akce dokončí a následky se nezapíšou podruhé", async () => {
    const id = await fairWith("2027-01-09");
    model.generateText.mockResolvedValue(REPORT);
    await resolveDistrictEvent(env(), id, createRng(5));
    const hit = (await all<{ id: string }>("SELECT id FROM players WHERE json_extract(life_context, '$.morale') > 52"))[0].id;
    const before = { morale: await moraleOf(hit), relation: await one("SELECT respect, heat FROM manager_relations"), news: (await all("SELECT id FROM news")).length, sms: (await all("SELECT id FROM messages")).length };

    // Jako by Cloudflare běh utnul těsně před závěrem: zápisy proběhly, stav zůstal viset.
    await t.db.prepare("UPDATE district_events SET status = 'resolving', resolving_at = '2027-01-09T04:00:00.000Z' WHERE id = ?").bind(id).run();
    expect(await finishStuckDistrictEvents(env(), new Date("2027-01-09T04:40:00Z"))).toBe(0);
    expect(await statusOf(id)).toBe("resolving");

    expect(await finishStuckDistrictEvents(env(), new Date("2027-01-09T08:30:00Z"))).toBe(1);
    expect(await statusOf(id)).toBe("done");
    expect({ morale: await moraleOf(hit), relation: await one("SELECT respect, heat FROM manager_relations"), news: (await all("SELECT id FROM news")).length, sms: (await all("SELECT id FROM messages")).length }).toEqual(before);
  });

  it("dokončí to, co běh nestihl: následky ze stejných scén, zprávy i reportáž", async () => {
    const id = await fairWith("2027-01-09");
    model.generateText.mockResolvedValue(REPORT);
    await resolveDistrictEvent(env(), id, createRng(5));
    const messages = (await all("SELECT id FROM messages")).length;
    const stored = (await one<{ report: string }>("SELECT report FROM district_events WHERE id = ?", id))!.report;
    // Běh skončil hned po uložení scén.
    await t.db.batch([
      t.db.prepare("DELETE FROM district_event_steps"), t.db.prepare("DELETE FROM news"),
      t.db.prepare("DELETE FROM messages WHERE body LIKE '%Hádka u kolotoče%' OR body LIKE '%reportáž%'"),
      t.db.prepare("UPDATE players SET life_context = '{\"condition\":100,\"morale\":50}'"),
      t.db.prepare("UPDATE district_events SET status = 'resolving', resolving_at = '2027-01-09T04:00:00.000Z' WHERE id = ?").bind(id),
    ]);
    model.generateText.mockResolvedValue(null);

    expect(await finishStuckDistrictEvents(env(), new Date("2027-01-09T08:30:00Z"))).toBe(1);
    expect(await statusOf(id)).toBe("done");
    expect((await one<{ report: string }>("SELECT report FROM district_events WHERE id = ?", id))!.report).toBe(stored);
    expect(await all("SELECT id FROM players WHERE json_extract(life_context, '$.morale') > 52")).toHaveLength(1);
    expect((await all("SELECT id FROM messages")).length).toBe(messages);
    expect(await all("SELECT id FROM news")).toHaveLength(1);
  });

  it("dokončí i pouť, na kterou přišlo přes sto hráčů", async () => {
    await seedClub(t.db, { id: "big", players: 130 });
    const id = await fairWith("2027-01-09");
    const players = Array.from({ length: 130 }, (_, i) => `big-p${i + 1}`);
    const report = { attendance: { coaches: [], players }, report: { headline: "Velká pouť", body: "Bylo plno.", scenes: [
      { text: "Hráčbig130 vyhrál perníkové srdce.", teamIds: ["big"], people: [{ kind: "player", id: "big-p130", teamId: "big" }], effects: [{ playerId: "big-p130", kind: "morale", value: 3 }], coachRelations: [], squadMorale: [] }] } };
    await t.db.prepare("UPDATE district_events SET status = 'resolving', resolving_at = '2027-01-09T04:00:00.000Z', report = ? WHERE id = ?").bind(JSON.stringify(report), id).run();
    expect(await finishStuckDistrictEvents(env(), new Date("2027-01-09T08:30:00Z"))).toBe(1);
    expect(await statusOf(id)).toBe("done");
    expect(await all("SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = 'big' AND m.body LIKE '%perníkové srdce%Jan Hráčbig130%'")).toHaveLength(1);
  });

  it("ples nechá noční běh i dokončování pouti být", async () => {
    await t.db.prepare(
      `INSERT INTO district_events (id, district, title, place, description, invitation, event_date, season_number, kind, status, resolving_at) VALUES
        ('ball-1', 'Prachatice', 'Ples', 'Prachatice', '', '', '2027-01-08', 91, 'ball', 'announced', NULL),
        ('ball-2', 'Prachatice', 'Ples', 'Prachatice', '', '', '2027-01-08', 91, 'ball', 'resolving', '2027-01-08T04:00:00.000Z')`).run();
    expect(await resolveDueDistrictEvents(env(), "2027-01-09")).toBe(0);
    expect(await finishStuckDistrictEvents(env(), new Date("2027-01-09T08:30:00Z"))).toBe(0);
    expect([await statusOf("ball-1"), await statusOf("ball-2")]).toEqual(["announced", "resolving"]);
  });
});

describe("datum a ikona podle akce", () => {
  it("dnes, zítra a jinak den v týdnu s datem", () => {
    expect(whenPhrase("2027-01-15", "2027-01-15")).toBe("dnes");
    expect(whenPhrase("2027-01-15", "2027-01-14")).toBe("zítra");
    expect(whenPhrase("2027-01-15", "2027-01-08")).toBe("v pátek 15. 1.");
    expect(whenPhrase("2027-01-13", "2027-01-08")).toBe("ve středu 13. 1.");
  });

  it("ikona sedí k akci", () => {
    expect(eventIcon("ball", "Okresní fotbalový ples")).toBe("💃");
    expect(eventIcon("event", "Pouť")).toBe("🎡");
    expect(eventIcon("event", "Dožínky")).toBe("🌾");
    expect(eventIcon("event", "Sousedské posezení")).toBe("🎪");
  });

  it("pozvánka na akci za týden neříká zítra, ani když ji píše model", async () => {
    await announceDistrictEvent(env(), { district: "Prachatice", title: "Dožínky", place: "Vacov", description: "Kapela.", eventDate: "2027-01-15" });
    const { invitation } = (await one<{ invitation: string }>("SELECT invitation FROM district_events"))!;
    const note = (await one<{ title: string; body: string }>("SELECT title, body FROM notifications LIMIT 1"))!;
    const prompt = model.generateText.mock.calls[0][1];
    for (const text of [invitation, note.body, prompt]) {
      expect(text.toLowerCase()).not.toMatch(/zítra|zítřejší/);
      expect(text).toContain("v pátek 15. 1.");
    }
    expect(note.title).toContain("🌾");
  });
});

describe("připomínka", () => {
  it("odejde jen den před akcí", async () => {
    await announceDistrictEvent(env(), { district: "Prachatice", title: "Pouť", place: "Vacov", description: "Kolotoče.", eventDate: "2027-01-15" });
    expect(await remindUnansweredDistrictEvents(t.db, {})).toBe(0);
    await t.db.prepare("UPDATE teams SET game_date = '2027-01-14T04:00:00.000Z'").run();
    expect(await remindUnansweredDistrictEvents(t.db, {})).toBe(2);
  });
});
