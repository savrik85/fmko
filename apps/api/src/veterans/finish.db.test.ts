/** Konec Ligy veteránů: pořadí skupin, odměna podle startů, pohár, reputace a zpráva manažerům. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { finishCup } from "./finish";
import { activeCup, latestCup, loadMatches, type CupRow } from "./store";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const NOW = new Date("2027-04-24T14:00:00Z");
const count = async (sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;
const budget = async (id: string) => count("SELECT budget AS n FROM teams WHERE id = ?", id);
const trophies = async (id: string) => JSON.parse((await t.db.prepare("SELECT trophies FROM teams WHERE id = ?").bind(id).first<{ trophies: string | null }>())!.trophies ?? "[]") as Array<Record<string, unknown>>;
const smsOf = async (id: string) => (await t.db.prepare("SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? AND c.id LIKE 'vl-%'").bind(id).all<{ body: string }>())
  .results.map((r) => r.body.replace(/\u00a0/g, " "));
const cup = async () => (await activeCup(t.db)) as CupRow;

/** Liga la vyhraje všechno, lb druhá, lc všechno prohraje. */
async function playAll(): Promise<void> {
  const strength: Record<string, number> = { "vet-s91-la": 3, "vet-s91-lb": 1, "vet-s91-lc": 0 };
  await t.db.batch((await loadMatches(t.db, "vet-s91")).map((m) => t.db.prepare("UPDATE veteran_matches SET status = 'simulated', home_score = ?, away_score = ? WHERE id = ?")
    .bind(strength[m.home_squad_id], strength[m.away_squad_id], m.id)));
}

/** Klub měl v zápasech svého výběru tolik startů, po jednom v zápase. */
async function giveStarts(clubId: string, league: string, starts: number): Promise<void> {
  const own = (await loadMatches(t.db, "vet-s91")).filter((m) => m.home_squad_id === `vet-s91-${league}` || m.away_squad_id === `vet-s91-${league}`);
  await t.db.batch(own.slice(0, starts).map((m) => t.db.prepare(
    "INSERT INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date) VALUES (?, ?, 'veteran_fee', 1000, 0, '', ?, '2027-03-13')",
  ).bind(`${m.id}:${clubId}-v2`, clubId, m.id)));
}

beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 3, rating: 60 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lc", humans: 1, rating: 40 });
  await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
  await t.db.batch([
    t.db.prepare("UPDATE veteran_cups SET status = 'playing'"),
    t.db.prepare("UPDATE veteran_squads SET coach_team_id = 'la-c2' WHERE league_id = 'la'"),
    t.db.prepare("UPDATE teams SET reputation = 50"),
    t.db.prepare("UPDATE managers SET reputation = 40"),
  ]);
});

describe("konec Ligy veteránů", () => {
  it("dokud se nedohrálo, nic neuzavře", async () => {
    expect(await finishCup({ DB: t.db }, await cup(), NOW)).toBe(false);
    expect((await cup()).status).toBe("playing");
  });

  it("odměnu rozdělí podle startů a klub, který nikoho neposlal, nedostane nic", async () => {
    await playAll();
    await giveStarts("la-c1", "la", 3);
    await giveStarts("la-c2", "la", 1);
    await giveStarts("lb-c4", "lb", 2);
    await giveStarts("lc-c1", "lc", 4);
    expect(await finishCup({ DB: t.db }, await cup(), NOW)).toBe(true);

    const squads = (await t.db.prepare("SELECT league_id, place, prize FROM veteran_squads ORDER BY place").all()).results;
    expect(squads).toEqual([{ league_id: "la", place: 1, prize: 100_000 }, { league_id: "lb", place: 2, prize: 50_000 }, { league_id: "lc", place: 3, prize: 0 }]);
    expect(await Promise.all(["la-c1", "la-c2", "la-c3", "lb-c4", "lb-c1", "lc-c1"].map(budget))).toEqual([115_000, 65_000, 40_000, 90_000, 40_000, 40_000]);
    expect(await count("SELECT COUNT(*) AS n FROM transactions WHERE type = 'veteran_prize'")).toBe(3);
    expect((await latestCup(t.db))!).toMatchObject({ status: "finished", finished_at: NOW.toISOString() });
  });

  it("pohár a reputace jen klubům, které pomohly vyhrát, a trenérská reputace vedoucímu", async () => {
    await playAll();
    await giveStarts("la-c1", "la", 3);
    await giveStarts("lb-c4", "lb", 2);
    await finishCup({ DB: t.db }, await cup(), NOW);
    expect(await trophies("la-c1")).toEqual([{ seasonNumber: 91, leagueId: "vet-s91", leagueName: "Liga veteránů, výběr Stará garda Okres la", place: 1, title: "Vítěz: Liga veteránů, výběr Stará garda Okres la" }]);
    expect(await trophies("la-c3")).toEqual([]);
    expect(await trophies("lb-c4")).toEqual([]);
    const reputation = (id: string) => count("SELECT reputation AS n FROM teams WHERE id = ?", id);
    expect(await Promise.all(["la-c1", "la-c2", "lb-c4"].map(reputation))).toEqual([52, 50, 50]);
    expect(await count("SELECT reputation AS n FROM managers WHERE team_id = 'la-c2'")).toBe(43);
    expect(await count("SELECT reputation AS n FROM managers WHERE team_id = 'la-c1'")).toBe(40);
  });

  it("každý manažer dostane jednu zprávu podle toho, jak to dopadlo pro jeho klub", async () => {
    await playAll();
    await giveStarts("la-c1", "la", 4);
    await giveStarts("lc-c1", "lc", 2);
    await finishCup({ DB: t.db }, await cup(), NOW);
    const [winner] = await smsOf("la-c1");
    expect(winner).toContain("Výběr Stará garda Okres la vyhrál Ligu veteránů!");
    expect(winner).toContain("za 4 starty dostává 100 000 Kč");
    expect((await smsOf("la-c2"))[0]).toContain("trenérská reputace");
    expect((await smsOf("la-c3"))[0]).toContain("nikdo nehrál");
    expect((await smsOf("lb-c1"))[0]).toContain("skončil druhý.");
    expect((await smsOf("lc-c1"))[0]).toContain("skončil třetí.");
    expect((await smsOf("lc-c1"))[0]).toContain("2 000 Kč");
    expect(await count("SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.id LIKE 'vl-%'")).toBe(5);
  });

  it("když je skupin víc, mluví se o vítězi skupiny", async () => {
    await t.db.prepare("UPDATE veteran_squads SET group_no = 2 WHERE league_id = 'lc'").run();
    await playAll();
    await giveStarts("la-c1", "la", 1);
    await finishCup({ DB: t.db }, await cup(), NOW);
    expect((await smsOf("la-c1"))[0]).toContain("Výběr Stará garda Okres la vyhrál svou skupinu!");
    expect((await smsOf("lb-c1"))[0]).toContain("skončil ve skupině druhý.");
    expect((await trophies("la-c1"))[0]).toMatchObject({
      title: "Vítěz skupiny: Liga veteránů, výběr Stará garda Okres la", leagueName: "Liga veteránů (skupina 1), výběr Stará garda Okres la",
    });
  });

  it("utnutý a zopakovaný závěr nic nezdvojí", async () => {
    await playAll();
    await giveStarts("la-c1", "la", 3);
    await finishCup({ DB: t.db }, await cup(), NOW);
    await t.db.prepare("UPDATE veteran_cups SET status = 'playing', finished_at = NULL").run();
    expect(await finishCup({ DB: t.db }, await cup(), NOW)).toBe(true);
    expect(await budget("la-c1")).toBe(140_000);
    expect(await trophies("la-c1")).toHaveLength(1);
    expect(await count("SELECT reputation AS n FROM teams WHERE id = 'la-c1'")).toBe(52);
    expect(await count("SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.id LIKE 'vl-%'")).toBe(5);
  });

  it("zrušená liga soutěž nezastaví, zbylé výběry se seřadí", async () => {
    await playAll();
    await t.db.prepare("DELETE FROM veteran_squads WHERE league_id = 'la'").run();
    expect(await finishCup({ DB: t.db }, await cup(), NOW)).toBe(true);
    expect((await t.db.prepare("SELECT league_id, place FROM veteran_squads ORDER BY place").all()).results).toEqual([{ league_id: "lb", place: 1 }, { league_id: "lc", place: 2 }]);
  });
});
