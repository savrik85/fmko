/** AI klub a jeho hráč ve výběru veteránů: rozhoduje model, bez platné odpovědi se nic neuloží. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAiProfile } from "../ai-coach/profile";
import type { Bindings } from "../index";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { veteranReleaseHourlyHook } from "./ai-release";
import { createVeteranCup } from "./create";
import { closeNominations } from "./nomination";
import { askClubs } from "./release";
import { activeCup } from "./store";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); await t.db.prepare("DELETE FROM ai_coach_decisions").run(); });
afterAll(async () => { await t.dispose(); });

const NOON = new Date("2027-02-23T11:00:00Z");
const NIGHT = new Date("2027-02-23T23:00:00Z");
let club = "";
let mine: string[] = [];

beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lb" });
  await seedVeteranLeague(t.db, { id: "lc" });
  await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
  await t.db.prepare("UPDATE veteran_cups SET status = 'nomination'").run();
  await closeNominations(t.db, (await activeCup(t.db))!, new Date("2027-02-22T19:30:00Z"));
  await askClubs({ DB: t.db }, (await activeCup(t.db))!, new Date("2027-02-22T19:30:00Z"));
  club = (await t.db.prepare("SELECT team_id FROM veteran_players WHERE team_id LIKE 'la-%' AND team_id != 'la-c1' GROUP BY team_id HAVING COUNT(*) = 2 LIMIT 1").first<{ team_id: string }>())!.team_id;
  mine = (await t.db.prepare("SELECT player_id FROM veteran_players WHERE team_id = ? ORDER BY place").bind(club).all<{ player_id: string }>()).results.map((r) => r.player_id);
});

function envWith(answer: unknown, mode = "on") {
  const prompts: string[] = [];
  const env = {
    DB: t.db,
    CACHE_KV: { get: async (key: string) => (key === "ai_coach_mode" ? mode : null) },
    AI: {
      run: async (_model: string, input: { messages: Array<{ content: string }> }) => {
        prompts.push(input.messages[1]?.content ?? "");
        return { choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } };
      },
    },
  } as unknown as Bindings;
  return { env, prompts };
}
const run = (env: Bindings, teamId = club, now = NOON) => veteranReleaseHourlyHook(env, teamId, generateAiProfile(teamId, null), now);
const states = async () => (await t.db.prepare("SELECT release, decided_by FROM veteran_players WHERE team_id = ? ORDER BY place").bind(club).all<{ release: string; decided_by: string | null }>()).results;

describe("AI klub a výběr veteránů", () => {
  it("rozhodne o obou hráčích podle modelu a podruhé se už neptá", async () => {
    const { env, prompts } = envWith({ player_1: "release", player_2: "keep", reason: "Rest the older one." });
    await run(env);
    expect(await states()).toEqual([{ release: "released", decided_by: "ai" }, { release: "refused", decided_by: "ai" }]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Karel Veterán");
    expect(prompts[0]).toContain("Monday and Thursday");
    expect(prompts[0]).toContain("goodwill of your village");
    await run(env);
    expect(prompts).toHaveLength(1);
    const morale = await t.db.prepare("SELECT json_extract(life_context, '$.morale') AS m FROM players WHERE id = ?").bind(mine[1]).first<{ m: number }>();
    expect(morale!.m).toBe(42);
    expect(await t.db.prepare("SELECT COUNT(*) AS n FROM ai_coach_decisions WHERE team_id = ? AND kind = 'veteran_release'").bind(club).first<{ n: number }>()).toEqual({ n: 1 });
  });

  it("neplatná odpověď nic neuloží a další hodina se zeptá znovu", async () => {
    const bad = envWith({ player_1: "release", reason: "x" });
    await run(bad.env);
    expect((await states()).map((s) => s.release)).toEqual(["asked", "asked"]);
    const good = envWith({ player_1: "release", player_2: "release", reason: "Fine." });
    await run(good.env);
    expect((await states()).map((s) => s.release)).toEqual(["released", "released"]);
  });

  it("když výběr odehrál všechny zápasy, modelu se už neptá", async () => {
    await t.db.prepare("UPDATE veteran_matches SET status = 'simulated' WHERE 'vet-s91-la' IN (home_squad_id, away_squad_id)").run();
    const { env, prompts } = envWith({ player_1: "keep", player_2: "keep", reason: "x" });
    await run(env);
    expect(prompts).toEqual([]);
  });

  it("v noci, bez modelu, při vypnutých AI trenérech ani za klub s manažerem nerozhoduje", async () => {
    const answer = { player_1: "keep", player_2: "keep", reason: "x" };
    const night = envWith(answer);
    await run(night.env, club, NIGHT);
    const off = envWith(answer, "off");
    await run(off.env);
    const human = envWith(answer);
    await run(human.env, "la-c1");
    expect([...night.prompts, ...off.prompts, ...human.prompts]).toEqual([]);
    expect((await states()).map((s) => s.release)).toEqual(["asked", "asked"]);
    await run({ ...envWith(answer).env, AI: undefined } as unknown as Bindings);
    expect((await states()).map((s) => s.release)).toEqual(["asked", "asked"]);
  });
});
