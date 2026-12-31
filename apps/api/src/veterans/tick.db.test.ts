/** Hodinový běh Ligy veteránů: od volby po konec soutěže sám, bez opakování a bez zpráv v noci. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { latestCup, loadMatches, type CupRow, type VeteranEnv } from "./store";
import { handleVeteranMatch, tickVeterans } from "./tick";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const count = async (sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;
const cup = async () => (await latestCup(t.db)) as CupRow;
const tick = (at: string, env: Partial<VeteranEnv> = {}) => tickVeterans({ DB: t.db, ...env }, new Date(at));
const sms = (text: string) => count("SELECT COUNT(*) AS n FROM messages WHERE body LIKE ?", `%${text}%`);

beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 2, rating: 60 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lc", rating: 40 });
  await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
});

describe("hodinový běh", () => {
  it("bez běžící soutěže nic nedělá", async () => {
    await t.db.prepare("UPDATE veteran_cups SET status = 'finished'").run();
    await tick("2027-02-08T12:30:00Z");
    expect(await count("SELECT COUNT(*) AS n FROM messages")).toBe(0);
  });

  it("projde volbu i nominace, v noci mlčí a každou zprávu pošle jednou", async () => {
    await tick("2027-02-08T02:30:00Z");
    expect(await count("SELECT COUNT(*) AS n FROM messages")).toBe(0);
    await tick("2027-02-08T12:30:00Z");
    await tick("2027-02-08T13:30:00Z");
    expect(await sms("Začíná Liga veteránů")).toBe(3);

    await t.db.prepare("INSERT INTO veteran_candidacies (squad_id, team_id) VALUES ('vet-s91-la', 'la-c2')").run();
    await tick("2027-02-15T18:30:00Z");
    expect((await cup()).status).toBe("voting");
    await tick("2027-02-15T19:30:00Z");
    expect((await cup()).status).toBe("nomination");
    expect(await sms("vedeš ty")).toBe(1);

    await tick("2027-02-22T19:30:00Z");
    expect((await cup()).status).toBe("playing");
    expect(await count("SELECT COUNT(*) AS n FROM veteran_players WHERE place IS NOT NULL")).toBeGreaterThanOrEqual(48);
    expect(await sms("Pusť") + await sms("Pustíš")).toBe(3);
    await tick("2027-02-23T08:30:00Z");
    expect(await sms("Pustíš")).toBe(3);
  });

  it("s frontou pošle každý zápas zvlášť, bez ní ho odehraje rovnou", async () => {
    await t.db.prepare("UPDATE veteran_cups SET status = 'playing'").run();
    const [first] = await loadMatches(t.db, "vet-s91");
    const sent: unknown[] = [];
    const queue = { send: async (body: unknown) => { sent.push(body); }, sendBatch: async (messages: Array<{ body: unknown }>) => { sent.push(...messages.map((x) => x.body)); } };
    await tick(first.kickoff_at, { MATCH_QUEUE: queue as unknown as VeteranEnv["MATCH_QUEUE"] });
    expect(sent).toEqual([expect.objectContaining({ kind: "veteran_match", matchId: first.id })]);
    expect((await loadMatches(t.db, "vet-s91")).filter((m) => m.status === "simulated")).toHaveLength(0);

    await tick(first.kickoff_at);
    expect((await loadMatches(t.db, "vet-s91")).filter((m) => m.status === "simulated").map((m) => m.id)).toEqual([first.id]);
    expect(await handleVeteranMatch({ DB: t.db }, first.id, new Date(first.kickoff_at))).toBe(false);
  });

  it("po posledním zápase výběru zavře jeho klubům vlákno, ostatním až na konci", async () => {
    await t.db.batch([
      t.db.prepare("UPDATE veteran_cups SET status = 'nomination'"),
      t.db.prepare("UPDATE teams SET user_id = 'u-la-c1' WHERE id = 'lc-c1'"),
      // Klub bez veteránů: soutěž mu za celou dobu nic nenapíše, až výsledek.
      t.db.prepare("UPDATE players SET age = 25 WHERE team_id = 'lb-c9'"),
    ]);
    const threads = async () => (await t.db.prepare(
      "SELECT 'vet-s91-' || t.league_id AS squad, c.ai_thread_active AS open FROM conversations c JOIN teams t ON t.id = c.team_id WHERE c.id LIKE 'vl-%'",
    ).all<{ squad: string; open: number }>()).results;
    await tick("2027-02-22T19:30:00Z");
    expect((await threads()).map((x) => x.open)).toEqual([1, 1, 1, 1]);

    const all = await loadMatches(t.db, "vet-s91");
    const last = all[all.length - 1];
    await tick(all[all.length - 2].kickoff_at);
    const open = await threads();
    expect(new Set(open.filter((x) => x.open).map((x) => x.squad))).toEqual(new Set([last.home_squad_id, last.away_squad_id]));
    expect(open.some((x) => !x.open)).toBe(true);

    // Klub bez veteránů převezme manažer až teď, jeho vlákno proto vznikne teprve zprávou o výsledku.
    await t.db.prepare("UPDATE teams SET user_id = 'u-la-c2' WHERE id = 'lb-c9'").run();
    await tick(last.kickoff_at);
    expect((await threads()).map((x) => x.open)).toEqual([0, 0, 0, 0, 0]);
  });

  it("zmeškané zápasy dohraje a po posledním soutěž sám uzavře", async () => {
    await t.db.prepare("UPDATE veteran_cups SET status = 'playing'").run();
    const all = await loadMatches(t.db, "vet-s91");
    await tick(all[all.length - 1].kickoff_at);
    expect((await loadMatches(t.db, "vet-s91")).every((m) => m.status === "simulated")).toBe(true);
    expect((await cup()).status).toBe("finished");
    expect(await count("SELECT COUNT(*) AS n FROM veteran_squads WHERE place IS NOT NULL")).toBe(3);
  });
});
