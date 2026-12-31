/** Volba vedoucího výběru: kandidatura, tajný hlas, sečtení a převzetí výběru, který nikdo nevede. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { announceCoaches, castVote, closeElections, setCandidacy, takeSquad } from "./election";
import { activeCup, type CupRow } from "./store";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
let cup: CupRow;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 5 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lc" });
  await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
  cup = (await activeCup(t.db))!;
});
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const DURING = new Date("2027-02-10T10:00:00Z");
const AFTER = new Date("2027-02-15T19:30:00Z");
const coachOf = async (league: string) => (await t.db.prepare("SELECT coach_team_id FROM veteran_squads WHERE league_id = ?").bind(league).first<{ coach_team_id: string | null }>())!.coach_team_id;
const stand = (teamId: string, on = true) => setCandidacy(t.db, cup, teamId, on, DURING);
const vote = (from: string, to: string, now = DURING) => castVote(t.db, cup, from, to, now);

describe("volba vedoucího výběru", () => {
  it("vyhraje, kdo má nejvíc hlasů; hlas jde změnit a kandidátovi, který odstoupil, propadne", async () => {
    for (const id of ["la-c1", "la-c2", "la-c3"]) expect(await stand(id)).toEqual({ ok: true });
    await vote("la-c1", "la-c1");
    await vote("la-c2", "la-c3");
    await vote("la-c4", "la-c3");
    await vote("la-c5", "la-c1");
    await vote("la-c5", "la-c2");
    await vote("la-c1", "la-c2");
    await stand("la-c3", false);
    await closeElections(t.db, cup, AFTER);
    expect(await coachOf("la")).toBe("la-c2");
    expect((await activeCup(t.db))!.status).toBe("nomination");
  });

  it("při shodě rozhodne reputace manažera", async () => {
    await stand("la-c1");
    await stand("la-c2");
    await vote("la-c1", "la-c1");
    await vote("la-c2", "la-c2");
    await t.db.prepare("UPDATE managers SET reputation = 90 WHERE team_id = 'la-c2'").run();
    await closeElections(t.db, cup, AFTER);
    expect(await coachOf("la")).toBe("la-c2");
  });

  it("jediný kandidát vyhraje i bez hlasů, bez kandidáta výběr nevede nikdo a jde si ho vzít", async () => {
    await stand("lb-c1");
    await closeElections(t.db, cup, AFTER);
    expect(await coachOf("lb")).toBe("lb-c1");
    expect(await coachOf("la")).toBeNull();

    const after = (await activeCup(t.db))!;
    expect(await takeSquad(t.db, after, "la-c4")).toEqual({ ok: true });
    expect(await coachOf("la")).toBe("la-c4");
    expect(await takeSquad(t.db, after, "la-c5")).toMatchObject({ ok: false });
    expect(await coachOf("la")).toBe("la-c4");
  });

  it("AI klub ani klub z jiné ligy nekandiduje a nehlasuje, po uzávěrce už nikdo", async () => {
    expect(await stand("la-c9")).toMatchObject({ ok: false });
    await stand("la-c1");
    expect(await vote("la-c9", "la-c1")).toMatchObject({ ok: false });
    expect(await vote("lb-c1", "la-c1")).toMatchObject({ ok: false });
    expect(await vote("la-c2", "la-c3")).toMatchObject({ ok: false });
    expect(await vote("la-c2", "la-c1", AFTER)).toMatchObject({ ok: false });
    expect(await setCandidacy(t.db, cup, "la-c2", true, AFTER)).toMatchObject({ ok: false });
    expect(await takeSquad(t.db, cup, "la-c2")).toMatchObject({ ok: false });
  });

  it("před uzávěrkou se nic nesečte, zvolený dostane jednu zprávu", async () => {
    await stand("la-c1");
    await closeElections(t.db, cup, DURING);
    expect((await activeCup(t.db))!.status).toBe("voting");
    await closeElections(t.db, cup, AFTER);
    const after = (await activeCup(t.db))!;
    expect(await announceCoaches({ DB: t.db }, after)).toBe(1);
    expect(await announceCoaches({ DB: t.db }, after)).toBe(0);
    const body = (await t.db.prepare("SELECT body FROM messages").first<{ body: string }>())!.body;
    expect(body).toContain("Stará garda Okres la");
    expect(body).toContain("v pondělí 22. 2. ve 20:00");
    expect(body).toMatch(/název|jméno/i);
  });

  it("kdo mezitím odešel ze hry, výběr nevede", async () => {
    await stand("la-c1");
    await stand("la-c2");
    await vote("la-c1", "la-c1");
    await t.db.prepare("UPDATE teams SET user_id = 'ai' WHERE id = 'la-c1'").run();
    await closeElections(t.db, cup, AFTER);
    expect(await coachOf("la")).toBe("la-c2");
  });
});
