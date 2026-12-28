/**
 * Migrace 0362 až 0364 na databázi, která už má funkcionáře, volby a návrhy.
 *
 * 0362 přestavuje tři tabulky, protože SQLite neumí uvolnit CHECK. Přenos sloupců jménem se
 * snadno rozejde se sloupcem přidaným později (used_ref_pause z 0181), proto se porovnává
 * každý řádek celý a k tomu všechny indexy.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";

const NEW_MIGRATIONS = ["0362_u21_director.sql", "0363_u21_rules.sql", "0364_competition_cases.sql"];
const REBUILT = ["competition_officials", "competition_elections", "competition_proposals"] as const;
const dir = new URL("../../migrations/", import.meta.url);

let mf: Miniflare;
let db: D1Database;
let before: Awaited<ReturnType<typeof snapshot>>;
let after: Awaited<ReturnType<typeof snapshot>>;

async function applyMigration(file: string): Promise<void> {
  await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
}

async function snapshot() {
  const rows: Record<string, unknown[]> = {};
  for (const table of REBUILT) {
    rows[table] = (await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).results;
  }
  const indexes = (await db.prepare(
    `SELECT name, REPLACE(REPLACE(sql, '  ', ' '), char(10), ' ') AS sql FROM sqlite_master
      WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN ('competition_officials','competition_elections','competition_proposals') ORDER BY name`,
  ).all()).results;
  return { rows, indexes };
}

const insertOfficial = (id: string, role: string) => db.prepare(
  "INSERT INTO competition_officials (id, league_id, role, team_id, season_number) VALUES (?, 'league', ?, ?, 4)",
).bind(id, role, `team-${id}`).run();

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB") as unknown as D1Database;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql") && f < NEW_MIGRATIONS[0]).sort()) await applyMigration(file);

  await db.batch([
    db.prepare(`INSERT INTO competition_officials
      (id, league_id, role, team_id, season_number, status, used_delay, used_meeting, used_suspend, used_fines, used_ban,
       used_bet_ban, used_bet_void, elected_at, elected_game_date, ended_game_date, proposal_id, used_ref_pause)
      VALUES ('o1', 'league', 'rozhodcich', 'club-a', 3, 'active', 1, 2, 3, 4, 5, 6, 7, '2026-10-20T10:00:00Z', '2026-10-21', NULL, 'p1', 2),
             ('o2', 'league', 'integrita', 'club-b', 3, 'recalled', 0, 0, 0, 0, 0, 1, 1, '2026-10-20T10:00:00Z', '2026-10-21', '2026-11-04', NULL, 0)`),
    db.prepare(`INSERT INTO competition_elections
      (id, league_id, role, season_number, status, opened_game_date, closed_game_date, winner_team_id, candidates, votes_cast, result_note, created_at)
      VALUES ('e1', 'league', 'predseda', 3, 'decided', '2026-10-14', '2026-10-21', 'club-c', 2, 9, 'těsná volba', '2026-10-14T03:00:00Z')`),
    db.prepare(`INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id, target_team_id, status, gate_note, opinion, defence, evidence,
       majority, quorum, opened_game_date, meeting_at, deposit, closed_at, closed_game_date, votes_pro, votes_proti, votes_zdrzel, eligible_voters, decided_by,
       result_note, effective_from_season, created_at)
      VALUES ('p1', 'league', 3, 'win_bonus', 'hospodarska', 'Odměna za výhru', 'text', '{"value":800}', 'club-a', 'club-b', 'passed', 'g', 'o', 'd', 'e',
              0.5, 0.4, '2026-11-01', '2026-11-04', 500, '2026-11-04T03:00:00Z', '2026-11-04', 7, 2, 1, 14, 'vote', 'r', 4, '2026-11-01T08:00:00Z')`),
    db.prepare("INSERT INTO competition_rules (id, league_id, season_number) VALUES ('r1', 'league', 3)"),
  ]);
  before = await snapshot();
  for (const file of NEW_MIGRATIONS) await applyMigration(file);
  after = await snapshot();
}, 120_000);

afterAll(async () => { await mf?.dispose(); });

describe("migrace pro Ředitele U21", () => {
  it.each(REBUILT)("tabulka %s přenese každý řádek i sloupec", (table) => {
    expect(before.rows[table].length).toBeGreaterThan(0);
    expect(after.rows[table]).toEqual(before.rows[table]);
  });

  it("indexy zůstanou, i ten, který hlídá jednoho funkcionáře na funkci", () => {
    expect(before.indexes.map((i) => i.name)).toContain("idx_comp_official_active");
    expect(after.indexes).toEqual(before.indexes);
  });

  it("nová funkce i gesce projdou, neznámá ne", async () => {
    await expect(insertOfficial("n1", "u21")).resolves.toBeDefined();
    await expect(insertOfficial("n2", "mladez")).rejects.toThrow(/CHECK/);
    await expect(db.prepare("INSERT INTO competition_elections (id, league_id, role, season_number, opened_game_date) VALUES ('e2', 'league', 'u21', 4, '2027-02-08')").run()).resolves.toBeDefined();
    await expect(db.prepare(`INSERT INTO competition_proposals (id, league_id, season_number, kind, gesce, title, proposed_by_team_id, opened_game_date)
      VALUES ('p2', 'league', 4, 'u21_reward_pct', 'u21', 'Podíl odměn U21', 'club-a', '2027-02-09')`).run()).resolves.toBeDefined();
    await expect(db.prepare(`INSERT INTO competition_proposals (id, league_id, season_number, kind, gesce, title, proposed_by_team_id, opened_game_date)
      VALUES ('p3', 'league', 4, 'x', 'mladez', 'x', 'club-a', '2027-02-09')`).run()).rejects.toThrow(/CHECK/);
  });

  it("sazebník dostane položky U21 i u běžící sezóny", async () => {
    const rules = await db.prepare("SELECT u21_reward_pct, u21_minutes_pot, u21_cup_win_bonus, u21_district_coaches FROM competition_rules WHERE id = 'r1'").first();
    expect(rules).toEqual({ u21_reward_pct: 10, u21_minutes_pot: 0, u21_cup_win_bonus: 0, u21_district_coaches: 1 });
  });

  it("jeden zdroj smí mít jediný běžící nebo povolený případ, zamítnutý a propadlý se nepočítá", async () => {
    const insertCase = (id: string, status: string) => db.prepare(
      `INSERT INTO competition_cases (id, league_id, season_number, kind, department, source_key, team_id, status, opened_game_date, decide_by)
       VALUES (?, 'league', 3, 'u21_older_players', 'u21', '3-club-a', 'club-a', ?, '2026-12-28', '2026-12-31')`,
    ).bind(id, status).run();
    await insertCase("c1", "rejected");
    await insertCase("c2", "closed");
    await insertCase("c3", "granted");
    await expect(insertCase("c4", "open")).rejects.toThrow(/UNIQUE/);
  });

  it("hráč má sloupec s kolem návratu z U21", async () => {
    const columns = (await db.prepare("SELECT name, \"notnull\" AS required FROM pragma_table_info('players') WHERE name = 'u21_return_week'").all()).results;
    expect(columns).toEqual([{ name: "u21_return_week", required: 0 }]);
  });
});
