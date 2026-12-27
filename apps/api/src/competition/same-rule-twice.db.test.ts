/**
 * Dva schválené návrhy na tutéž sazbu: platí ten podaný později.
 * Zasedání je uzavře klidně v téže vteřině, takže samotné `closed_at` pořadí neurčí
 * a hráči hra slibuje, že rozhoduje čas podání.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { DEFAULT_RULES } from "./defaults";
import { nextSeasonRules } from "./proposals";

let mf: Miniflare;
let db: D1Database;

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB") as unknown as D1Database;
  await db.prepare(`CREATE TABLE competition_proposals (id TEXT PRIMARY KEY, league_id TEXT, kind TEXT, status TEXT, payload TEXT,
    effective_from_season INTEGER, created_at TEXT, closed_at TEXT)`).run();
}, 30_000);
afterAll(async () => { await mf.dispose(); });
beforeEach(async () => { await db.prepare("DELETE FROM competition_proposals").run(); });

const passed = (id: string, value: number, createdAt: string, closedAt: string) => db.prepare(
  "INSERT INTO competition_proposals VALUES (?, 'L', 'referee_fee', 'passed', ?, 4, ?, ?)",
).bind(id, JSON.stringify({ value, from: 1150 }), createdAt, closedAt).run();

const fee = async () => (await nextSeasonRules(db, "L", DEFAULT_RULES, 4)).referee_fee;

describe("dva schválené návrhy na odměnu rozhodčích", () => {
  it("uzavřené v téže vteřině: platí později podaný, ať jsou v tabulce jakkoli", async () => {
    await passed("later", 600, "2026-12-26T18:08:53Z", "2026-12-30T03:00:05Z");
    await passed("earlier", 2000, "2026-12-26T10:47:14Z", "2026-12-30T03:00:05Z");
    expect(await fee()).toBe(600);
  });

  it("z různých zasedání: platí rozhodnutí z pozdějšího", async () => {
    await passed("second", 900, "2026-12-26T10:00:00Z", "2027-01-06T03:00:00Z");
    await passed("first", 600, "2026-12-26T18:00:00Z", "2026-12-30T03:00:00Z");
    expect(await fee()).toBe(900);
  });
});
