/**
 * Zmrazená liga (Děčín, 30. 12. 2026) v noci stojí úplně: noční běh, denní trh ani delegace
 * rozhodčích na jejích klubech nezmění ani řádek. Skutečná D1 se všemi migracemi.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../index";
import { createRng } from "../generators/rng";
import { delegateReferees } from "../referees/delegation";
import { maintainStaffPool } from "../staff/staff-generator";
import { createDistrictDb, seedClub, seedMatch, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { maintainFreeAgentPool } from "../transfers/free-agent-pool";
import { executeTransferPressureTick } from "../transfers/transfer-pressure-tick";
import { executeDailyTick } from "./daily-tick";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

const YESTERDAY = "2027-01-11T16:00:00.000Z";
const NIGHT = new Date("2027-01-12T03:00:00.000Z");
const FROZEN = "Děčín";
const LIVE = "Strakonice";
/** Herní datum se posouvá všem, jinak by se zmrazená liga po otevření rozešla se zbytkem hry. */
const SHARED_COLUMNS = new Set(["game_date"]);

let ctx: DistrictTestDb;
let db: D1Database;
const marks = new Map<string, string>();
const env = () => ({ DB: db, CACHE_KV: {
  get: async (key: string) => marks.get(key) ?? null, put: async (key: string, value: string) => { marks.set(key, value); },
  delete: async (key: string) => { marks.delete(key); }, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
} }) as unknown as Bindings;

/** Všechny řádky, které v databázi patří klubům okresu, po tabulkách. */
async function footprint(prefix: string): Promise<Record<string, string[]>> {
  const columns = await db.prepare(
    `SELECT m.name AS tbl, p.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) p
      WHERE m.type = 'table' AND m.name NOT LIKE '\\_cf%' ESCAPE '\\' AND p.name IN ('team_id', 'player_id')`,
  ).all<{ tbl: string; col: string }>();
  const byTable = new Map<string, string[]>([["teams", ["id"]], ["players", ["team_id"]]]);
  for (const c of columns.results) if (c.tbl !== "players") byTable.set(c.tbl, [...(byTable.get(c.tbl) ?? []), c.col]);
  const out: Record<string, string[]> = {};
  for (const [table, cols] of byTable) {
    const rows = await db.prepare(`SELECT * FROM "${table}" WHERE ${cols.map((c) => `${c} LIKE '${prefix}%'`).join(" OR ")}`).all<Record<string, unknown>>();
    out[table] = rows.results.map((r) => JSON.stringify(Object.entries(r).filter(([k]) => !SHARED_COLUMNS.has(k)))).sort();
  }
  return out;
}
const changed = (before: Record<string, string[]>, after: Record<string, string[]>) =>
  Object.keys(after).filter((t) => JSON.stringify(before[t]) !== JSON.stringify(after[t])).sort();

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  await db.prepare("INSERT OR REPLACE INTO game_clock (id, offset_days) VALUES (1, 0)").run();
  for (const [prefix, district] of [["fr", FROZEN], ["li", LIVE]] as const) {
    for (const n of [1, 2]) {
      const id = `${prefix}-${n}`;
      await seedClub(db, { id, players: 14, gameDate: YESTERDAY, district, userId: "ai" });
      await seedU21Team(db, id, { players: 14 });
      await db.batch([
        db.prepare("INSERT INTO fans (id, team_id, satisfaction, loyalty) VALUES (?, ?, 90, 10)").bind(`fans-${id}`, id),
        db.prepare("INSERT OR IGNORE INTO equipment (id, team_id) VALUES (?, ?)").bind(`eq-${id}`, id),
        db.prepare("UPDATE equipment SET gym_corner = 2, gym_corner_condition = 100 WHERE team_id = ?").bind(id),
      ]);
    }
    await db.prepare("UPDATE players SET life_context = json_set(life_context, '$.condition', 40, '$.morale', 80), residence = (SELECT v.name FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = players.team_id) WHERE team_id LIKE ?").bind(`${prefix}-%`).run();
    await seedMatch(db, { id: `${prefix}-m`, day: "2027-01-14", home: `${prefix}-1`, away: `${prefix}-2`, leagueId: `l-${district}` });
  }
  await db.prepare("UPDATE leagues SET waiting = 1 WHERE id LIKE ?").bind(`l-${FROZEN}%`).run();
});
afterAll(async () => { await ctx.dispose(); });

describe("zmrazená liga v noci", () => {
  it("noční běh nezmění klubům zmrazené ligy nic, hrající lize ano", async () => {
    const before = [await footprint("fr-"), await footprint("li-")];
    const random = vi.spyOn(Math, "random").mockReturnValue(0.001);
    await executeDailyTick(env(), NIGHT).finally(() => random.mockRestore());

    expect(changed(before[1], await footprint("li-"))).toEqual(expect.arrayContaining(["condition_log", "fans", "players", "teams", "training_log", "transactions"]));
    const frozen = await footprint("fr-");
    expect(frozen.players).toEqual(before[0].players);
    expect(changed(before[0], frozen)).toEqual([]);
    const dates = await db.prepare("SELECT DISTINCT substr(game_date, 1, 10) AS day FROM teams").all<{ day: string }>();
    expect(dates.results.map((d) => d.day)).toEqual(["2027-01-12"]);
  });

  it("volní hráči, zaměstnanci a poptávky se pro zmrazený okres nedoplňují", async () => {
    await db.batch(["free_agents", "staff_members", "transfer_demands"].map((t) => db.prepare(`DELETE FROM ${t}`)));
    for (let seed = 1; seed <= 6; seed++) await maintainFreeAgentPool(db, createRng(seed), NIGHT);
    await maintainStaffPool(db, createRng(7), NIGHT);
    for (let i = 0; i < 6; i++) await executeTransferPressureTick(env(), { force: true });
    const districts = async (table: string) => (await db.prepare(`SELECT DISTINCT district FROM ${table}`).all<{ district: string }>()).results.map((r) => r.district);
    expect(await districts("free_agents")).toEqual([LIVE]);
    expect(await districts("staff_members")).toEqual([LIVE]);
    expect(await districts("transfer_demands")).not.toContain(FROZEN);
  });

  it("na kola zmrazené ligy se nedelegují rozhodčí", async () => {
    await delegateReferees(db, "2027-01-12T16:00:00.000Z");
    const rows = await db.prepare("SELECT id FROM matches WHERE referee_id IS NOT NULL").all<{ id: string }>();
    expect(rows.results.map((r) => r.id)).toEqual(["li-m"]);
  });
});
