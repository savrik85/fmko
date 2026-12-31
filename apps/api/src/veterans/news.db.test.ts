/** Zpravodaj o Lize veteránů: po dohraném kole článek pro každou hrající ligu, na konci jeden společný. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { playVeteranMatch } from "./match";
import { publishRoundNews, VETERAN_NEWS_TYPE } from "./news";
import { closeNominations } from "./nomination";
import { activeCup, loadMatches, type CupRow, type VeteranEnv, type VeteranMatchRow } from "./store";
import { tickVeterans } from "./tick";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

let firstRound: VeteranMatchRow[] = [];
const cup = async () => (await activeCup(t.db)) as CupRow;
const at = (m: VeteranMatchRow) => new Date(new Date(m.kickoff_at).getTime() + 60_000);

interface Body { article: string; matchId?: string; players?: Array<{ id: string; name: string; teamId: string; teamName: string }> }
const articles = async () => (await t.db.prepare("SELECT id, league_id, headline, body, journalist_id FROM news WHERE type = ? ORDER BY id").bind(VETERAN_NEWS_TYPE)
  .all<{ id: string; league_id: string; headline: string; body: string; journalist_id: string | null }>()).results.map((r) => ({ ...r, content: JSON.parse(r.body) as Body }));

/** Model, který vrací pořád stejný článek. */
function envWith(article: unknown): { env: VeteranEnv; prompts: string[] } {
  const prompts: string[] = [];
  const run = async (_model: string, input: { messages?: Array<{ content: string }>; prompt?: string }) => {
    prompts.push(input.messages?.map((m) => m.content).join("\n") ?? input.prompt ?? "");
    return { choices: [{ message: { content: JSON.stringify(article) } }], response: JSON.stringify(article) };
  };
  return { env: { DB: t.db, CACHE_KV: { get: async (key: string) => (key === "ai_provider" ? "workers-ai" : null) }, AI: { run } } as unknown as VeteranEnv, prompts };
}

beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 2, rating: 60 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lc", rating: 40 });
  await seedVeteranLeague(t.db, { id: "ld", rating: 45 });
  await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
  await t.db.prepare("UPDATE veteran_cups SET status = 'nomination'").run();
  await closeNominations(t.db, await cup(), new Date("2027-02-22T19:30:00Z"));
  firstRound = (await loadMatches(t.db, "vet-s91")).filter((m) => m.round === 1);
});

describe("články po kole", () => {
  it("vyjdou, až se dohraje celé kolo skupiny, každé lize její a jen jednou", async () => {
    expect(firstRound).toHaveLength(2);
    await playVeteranMatch({ DB: t.db }, firstRound[0].id, at(firstRound[0]));
    expect(await publishRoundNews({ DB: t.db }, await cup(), at(firstRound[0]))).toBe(0);
    await playVeteranMatch({ DB: t.db }, firstRound[1].id, at(firstRound[1]));
    expect(await publishRoundNews({ DB: t.db }, await cup(), at(firstRound[1]))).toBe(4);
    expect(await publishRoundNews({ DB: t.db }, await cup(), at(firstRound[1]))).toBe(0);

    const list = await articles();
    expect(list.map((a) => a.league_id).sort()).toEqual(["la", "lb", "lc", "ld"]);
    const matches = await loadMatches(t.db, "vet-s91");
    for (const a of list) {
      const m = matches.find((x) => x.id === a.content.matchId)!;
      const home = m.home_squad_id === `vet-s91-${a.league_id}`;
      expect(a.content.article).toContain(`výběr Stará garda Okres ${a.league_id}`);
      expect(a.content.article).toContain(home ? `${m.home_score}:${m.away_score}` : `${m.away_score}:${m.home_score}`);
      expect(a.journalist_id).not.toBeNull();
      expect(a.content.players!.length).toBeGreaterThan(0);
      expect(a.content.players!.every((p) => p.teamId.startsWith(`${a.league_id}-c`) && p.name && p.teamName && a.content.article.includes(p.name))).toBe(true);
    }
  });

  it("článek od modelu vyjde, jen když sedí na fakta, jinak zůstane šablona", async () => {
    for (const m of firstRound) await playVeteranMatch({ DB: t.db }, m.id, at(m));
    const bad = envWith({ headline: "Veteráni vyhráli 9:9", text: "Zápas sledovalo 5000 diváků a trenér řekl: „Super!“ ".repeat(4) });
    expect(await publishRoundNews(bad.env, await cup(), at(firstRound[1]))).toBe(4);
    expect(bad.prompts).toHaveLength(8);
    const list = await articles();
    expect(list.every((a) => !/9:9|5000/.test(a.headline + a.content.article))).toBe(true);
    // Stejný článek od modelu, který na fakta sedí, vyjde.
    await t.db.prepare("DELETE FROM news").run();
    await t.db.prepare("DELETE FROM district_event_steps WHERE step LIKE 'news:%'").run();
    const own = list.find((a) => a.league_id === "la")!;
    const good = envWith({ headline: "Zkušenost zase jednou zabrala", text: own.content.article });
    await publishRoundNews(good.env, await cup(), at(firstRound[1]));
    const after = await articles();
    expect(after.find((a) => a.league_id === "la")!.headline).toBe("Zkušenost zase jednou zabrala");
    expect(after.find((a) => a.league_id === "lb")!.headline).not.toBe("Zkušenost zase jednou zabrala");
  });

  it("o kontumaci píše šablona, modelu se neptá", async () => {
    await t.db.prepare("DELETE FROM veteran_players").run();
    await t.db.prepare("UPDATE players SET age = 20").run();
    for (const m of firstRound) await playVeteranMatch({ DB: t.db }, m.id, at(m));
    const model = envWith({ headline: "Zkušenost zase jednou zabrala", text: "Něco." });
    expect(await publishRoundNews(model.env, await cup(), at(firstRound[1]))).toBe(4);
    expect(model.prompts).toEqual([]);
    expect((await articles()).every((a) => a.headline.includes("nenastoupil"))).toBe(true);
  });
});

describe("konec soutěže", () => {
  it("v každé hrající lize vyjde stejný závěrečný článek a manažeři dostanou odkaz od redakce, jen jednou", async () => {
    const all = await loadMatches(t.db, "vet-s91");
    const end = at(all[all.length - 1]);
    await tickVeterans({ DB: t.db }, end);
    await tickVeterans({ DB: t.db }, end);
    const finals = (await articles()).filter((a) => a.id.includes("-final-"));
    expect(finals.map((a) => a.league_id).sort()).toEqual(["la", "lb", "lc", "ld"]);
    expect(new Set(finals.map((a) => a.body)).size).toBe(1);
    expect(finals[0].headline).toContain("Liga veteránů");
    expect(finals[0].content.article).toMatch(/výběr Stará garda Okres l[a-d] \(Liga l[a-d]\)/);
    // Po každém kole článek pro obě ligy každého zápasu.
    expect(await articles()).toHaveLength(all.length * 2 + 4);
    const sms = (await t.db.prepare("SELECT c.team_id, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.body LIKE '📰%'").all<{ team_id: string; metadata: string }>()).results;
    expect(sms.map((s) => s.team_id).sort()).toEqual(["la-c1", "la-c2", "lb-c1"]);
    expect(JSON.parse(sms[0].metadata).href).toBe("/zpravodaj?article=vet-s91-final-la");
  });
});
