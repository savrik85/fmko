/**
 * Hádka v kabině v paměti obou hráčů: zápis do `life_context`, snímek pro chat a prompt.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { buildSystemPrompt } from "../messaging/ai-player-chat";
import { loadPlayerSnapshot } from "../messaging/ai-player-spawn";
import { recentQuarrelFrom, saveQuarrel } from "./quarrel";

let miniflare: Miniflare;
let db: D1Database;

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
  await db.prepare("CREATE TABLE players (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT, age INTEGER, position TEXT, personality TEXT, life_context TEXT)").run();
  await db.batch([
    db.prepare(`INSERT INTO players VALUES ('pesek', 'Lukáš', 'Pešek', 27, 'DEF', '{}', '{"morale":55}')`),
    db.prepare(`INSERT INTO players VALUES ('cipin', 'Filip', 'Cipín', 24, 'MID', '{}', '{"morale":60}')`),
    db.prepare(`INSERT INTO players VALUES ('third', 'Jan', 'Třetí', 30, 'GK', '{}', '{"morale":60}')`),
  ]);
});

afterAll(async () => {
  await miniflare.dispose();
});

const snapshot = async (id: string) =>
  loadPlayerSnapshot((await db.prepare("SELECT * FROM players WHERE id = ?").bind(id).first<Record<string, unknown>>())!);

describe("hádka v paměti hráčů", () => {
  it("oba vědí s kým a kvůli čemu, zbytek stavu zůstane a třetí o ničem neví", async () => {
    await saveQuarrel(db, { id: "pesek", name: "Lukáš Pešek" }, { id: "cipin", name: "Filip Cipín" }, "hudbě v kabině", new Date());

    const pesek = await snapshot("pesek");
    const cipin = await snapshot("cipin");
    expect(pesek.recentQuarrel).toMatchObject({ withName: "Filip Cipín", about: "hudbě v kabině" });
    expect(cipin.recentQuarrel).toMatchObject({ withName: "Lukáš Pešek", about: "hudbě v kabině" });
    expect(pesek.morale).toBe(55);
    expect((await snapshot("third")).recentQuarrel).toBeUndefined();
  });

  it("prompt hráči hádku připomene a zakáže ji popírat", async () => {
    const prompt = buildSystemPrompt(await snapshot("pesek"), { teamName: "FK FORPSI Čkyně" });
    expect(prompt).toContain("pohádal s hráčem Filip Cipín kvůli hudbě v kabině");
    expect(prompt).toContain("NIKDY netvrď, že o žádné hádce nevíš");
    expect(buildSystemPrompt(await snapshot("third"), { teamName: "FK FORPSI Čkyně" })).not.toContain("pohádal");
  });

  it("po týdnu se o ní nemluví, rozbitý zápis se přeskočí", () => {
    const at = "2026-12-14T17:10:00.000Z";
    const raw = { withId: "cipin", withName: "Filip Cipín", about: "hudbě v kabině", at };
    expect(recentQuarrelFrom(raw, Date.parse("2026-12-21T17:00:00Z"))).toEqual({ withName: "Filip Cipín", about: "hudbě v kabině", at });
    expect(recentQuarrelFrom(raw, Date.parse("2026-12-21T17:30:00Z"))).toBeUndefined();
    expect(recentQuarrelFrom({ ...raw, at: "nesmysl" })).toBeUndefined();
    expect(recentQuarrelFrom({ at })).toBeUndefined();
    expect(recentQuarrelFrom(null)).toBeUndefined();
  });
});
