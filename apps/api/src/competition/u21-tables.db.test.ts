/**
 * Povolení funkce a gesce `u21` z administrace nad skutečným schématem.
 *
 * Databáze má všechny migrace, takže tabulky už U21 znají. Test je proto nejdřív vrátí do podoby,
 * kterou má produkce před migrací 0362, a po přestavbě porovná předpis s tím z migrace.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { allowU21InCompetitionTables } from "./u21-tables";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const TABLES = ["competition_officials", "competition_elections", "competition_proposals"] as const;
const IN_TABLES = TABLES.map((t) => `'${t}'`).join(",");

let ctx: DistrictTestDb;
let migrated: Awaited<ReturnType<typeof schema>>;

/** Předpis tabulek a indexů bez uvozovek a mezer, které SQLite při přejmenování mění. */
async function schema() {
  const rows = (await ctx.db.prepare(
    `SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table','index') AND tbl_name IN (${IN_TABLES}) ORDER BY name`,
  ).all<{ name: string; sql: string }>()).results;
  return Object.fromEntries(rows.map((r) => [r.name, r.sql.replace(/["\s]/g, "")]));
}

async function rows() {
  const all: Record<string, unknown[]> = {};
  for (const table of TABLES) all[table] = (await ctx.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results;
  return all;
}

const insertOfficial = (id: string, role: string) => ctx.db.prepare(
  "INSERT INTO competition_officials (id, league_id, role, team_id, season_number) VALUES (?, 'league', ?, ?, 4)",
).bind(id, role, `team-${id}`).run();

/** Podoba před migrací 0362: stejné tabulky, jen podmínka U21 nezná. */
async function toOldShape(): Promise<void> {
  for (const table of TABLES) {
    const defs = (await ctx.db.prepare("SELECT type, sql FROM sqlite_master WHERE sql IS NOT NULL AND tbl_name = ? ORDER BY type DESC")
      .bind(table).all<{ type: string; sql: string }>()).results;
    const create = defs.find((d) => d.type === "table")!.sql.replace(table, `${table}_old`).replace(",'u21'", "");
    await ctx.db.batch([
      ctx.db.prepare(create), ctx.db.prepare(`DROP TABLE ${table}`), ctx.db.prepare(`ALTER TABLE ${table}_old RENAME TO ${table}`),
      ...defs.filter((d) => d.type === "index").map((d) => ctx.db.prepare(d.sql)),
    ]);
  }
}

beforeAll(async () => {
  ctx = await createDistrictDb();
  migrated = await schema();
});
afterAll(async () => { await ctx?.dispose(); });

beforeEach(async () => {
  await ctx.db.prepare("DROP TABLE IF EXISTS competition_proposals_new").run();
  await toOldShape();
  await ctx.db.batch([
    ctx.db.prepare(`INSERT INTO competition_officials
      (id, league_id, role, team_id, season_number, status, used_fines, elected_at, elected_game_date, ended_game_date, proposal_id, used_ref_pause)
      VALUES ('o1', 'league', 'rozhodcich', 'club-a', 3, 'active', 4, '2026-10-20T10:00:00Z', '2026-10-21', NULL, 'p1', 2),
             ('o2', 'league', 'integrita', 'club-b', 3, 'recalled', 0, '2026-10-20T10:00:00Z', '2026-10-21', '2026-11-04', NULL, 0)`),
    ctx.db.prepare(`INSERT INTO competition_elections
      (id, league_id, role, season_number, status, opened_game_date, closed_game_date, winner_team_id, candidates, votes_cast, result_note, created_at)
      VALUES ('e1', 'league', 'predseda', 3, 'decided', '2026-10-14', '2026-10-21', 'club-c', 2, 9, 'těsná volba', '2026-10-14T03:00:00Z')`),
    ctx.db.prepare(`INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id, status, defence, evidence, opened_game_date, votes_pro, created_at)
      VALUES ('p1', 'league', 3, 'win_bonus', 'hospodarska', 'Odměna za výhru', 'text', '{"value":800}', 'club-a', 'passed', 'd', 'e', '2026-11-01', 7, '2026-11-01T08:00:00Z')`),
  ]);
});

describe("allowU21InCompetitionTables", () => {
  it("nanečisto jen řekne, které tabulky U21 neznají a kolik mají řádků", async () => {
    const before = { rows: await rows(), schema: await schema() };
    expect(await allowU21InCompetitionTables(ctx.db, { dryRun: true })).toEqual([
      { table: "competition_officials", rows: 2, allowsU21: false },
      { table: "competition_elections", rows: 1, allowsU21: false },
      { table: "competition_proposals", rows: 1, allowsU21: false },
    ]);
    expect({ rows: await rows(), schema: await schema() }).toEqual(before);
    await expect(insertOfficial("n1", "u21")).rejects.toThrow(/CHECK/);
  });

  it("přenese každý řádek i index a předpis je stejný jako po migraci 0362", async () => {
    const before = await rows();
    expect(await allowU21InCompetitionTables(ctx.db, { dryRun: false })).toEqual([
      { table: "competition_officials", rows: 2, allowsU21: true },
      { table: "competition_elections", rows: 1, allowsU21: true },
      { table: "competition_proposals", rows: 1, allowsU21: true },
    ]);
    expect(await rows()).toEqual(before);
    expect(await schema()).toEqual(migrated);
    await expect(insertOfficial("n1", "u21")).resolves.toBeDefined();
    await expect(insertOfficial("n2", "mladez")).rejects.toThrow(/CHECK/);
  });

  it("podruhé nic nemění", async () => {
    await allowU21InCompetitionTables(ctx.db, { dryRun: false });
    await insertOfficial("n1", "u21");
    const before = { rows: await rows(), schema: await schema() };
    const again = await allowU21InCompetitionTables(ctx.db, { dryRun: false });
    expect(again.map((t) => [t.rows, t.allowsU21])).toEqual([[3, true], [1, true], [1, true]]);
    expect({ rows: await rows(), schema: await schema() }).toEqual(before);
  });

  it("když poslední tabulka selže, zůstanou beze změny všechny tři", async () => {
    await ctx.db.prepare("CREATE TABLE competition_proposals_new (id TEXT)").run();
    const before = { rows: await rows(), schema: await schema() };
    await expect(allowU21InCompetitionTables(ctx.db, { dryRun: false })).rejects.toThrow();
    expect({ rows: await rows(), schema: await schema() }).toEqual(before);
    await expect(insertOfficial("n1", "u21")).rejects.toThrow(/CHECK/);
  });
});
