/**
 * Práce zaměstnanců na skutečné D1 (Miniflare): po utnutém běhu se pokračuje tam, kde skončil,
 * a žádný klub nedostane masáž, údržbu ani psychologa dvakrát.
 *
 * Utnutí Cloudflarem hraje databáze, která od určitého dotazu neodpoví.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";
import { staffTickProblem } from "../lib/watchdog";
import { EQUIP_CATEGORIES, executeStaffTick, staffTickProgress } from "./staff-tick";

// Trh zaměstnanců a skauti mají vlastní testy a vlastní pojistky, tady jde o kluby a navazování.
vi.mock("./staff-generator", () => ({ maintainStaffPool: async () => 0 }));
vi.mock("../scouting/scout-work", () => ({ maintainScoutReports: async () => ({ expired: 0, gone: 0 }), runScoutWork: async () => ({ reports: 0 }) }));

let mf: Miniflare;
let db: D1Database;

const NOW = new Date("2026-12-23T05:00:00.000Z");
const DAY = "2026-12-23";
const TEAMS = ["t1", "t2", "t3", "t4"];
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

async function runSql(sql: string) {
  for (const stmt of sql.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean)) await db.prepare(stmt).run();
}

type StaffEnv = Parameters<typeof executeStaffTick>[0];
const env = (database: D1Database = db) => ({ DB: database }) as StaffEnv;

/** Databáze, na které běh spadne při dávce `failAt` (počítáno od jedné) a dál už neodpovídá. */
function cutAtBatch(failAt: number): { database: D1Database; batches: () => number } {
  let batches = 0;
  let dead = false;
  const cut = () => { throw new Error("běh utnut"); };
  const database = new Proxy(db, {
    get(target, prop) {
      if (prop === "batch") {
        return async (stmts: D1PreparedStatement[]) => {
          batches++;
          if (dead || batches >= failAt) { dead = true; cut(); }
          return target.batch(stmts);
        };
      }
      if (prop === "prepare") return (sql: string) => { if (dead) cut(); return target.prepare(sql); };
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { database, batches: () => batches };
}

/** Kolik dotazů běh pošle do databáze (dávka je jeden). */
function counting(): { database: D1Database; count: () => number } {
  let n = 0;
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => new Proxy(stmt, {
    get(target, prop) {
      if (prop === "bind") return (...args: unknown[]) => wrap(target.bind(...args));
      if (prop === "__raw") return target;
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => { n++; return (value as (...a: unknown[]) => unknown).apply(target, args); };
    },
  });
  const raw = (s: D1PreparedStatement) => (s as unknown as { __raw?: D1PreparedStatement }).__raw ?? s;
  const database = {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: (stmts: D1PreparedStatement[]) => { n++; return db.batch(stmts.map(raw)); },
  } as unknown as D1Database;
  return { database, count: () => n };
}

async function state() {
  const conditions = await db.prepare("SELECT team_id, json_extract(life_context, '$.condition') AS c, json_extract(life_context, '$.morale') AS m FROM players ORDER BY team_id")
    .all<{ team_id: string; c: number; m: number }>();
  const logs = await db.prepare("SELECT team_id, COUNT(*) AS n FROM condition_log WHERE source = 'staff' GROUP BY team_id ORDER BY team_id").all<{ team_id: string; n: number }>();
  return {
    condition: conditions.results.map((r) => r.c), morale: conditions.results.map((r) => r.m),
    logged: logs.results.map((r) => `${r.team_id}:${r.n}`),
  };
}

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB");
  await runSql(`
    CREATE TABLE game_clock (id INTEGER PRIMARY KEY, offset_days INTEGER NOT NULL);
    CREATE TABLE villages (id TEXT PRIMARY KEY, name TEXT, district TEXT);
    CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT, village_id TEXT, parent_team_id TEXT, league_id TEXT, budget INTEGER DEFAULT 0);
    CREATE TABLE players (id TEXT PRIMARY KEY, team_id TEXT, first_name TEXT, last_name TEXT, life_context TEXT);
    CREATE TABLE injuries (id TEXT PRIMARY KEY, player_id TEXT, days_remaining INTEGER, is_fake INTEGER DEFAULT 0, osobni_volno INTEGER DEFAULT 0);
    CREATE TABLE stadiums (team_id TEXT PRIMARY KEY, pitch_condition INTEGER);
    CREATE TABLE equipment (team_id TEXT PRIMARY KEY);
    CREATE TABLE conversations (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, pinned INTEGER, unread_count INTEGER, last_message_text TEXT, last_message_at TEXT, created_at TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, sender_type TEXT, sender_name TEXT, body TEXT, metadata TEXT, sent_at TEXT);
  `);
  for (const file of ["0082_condition_log.sql", "0115_staff.sql", "0246_staff_tasks.sql", "0308_daily_tick_steps.sql"]) {
    await runSql(readFileSync(resolve(__dirname, "../../migrations", file), "utf8"));
  }
  for (const cat of EQUIP_CATEGORIES) {
    await db.prepare(`ALTER TABLE equipment ADD COLUMN ${cat} INTEGER DEFAULT 0`).run();
    await db.prepare(`ALTER TABLE equipment ADD COLUMN ${cat}_condition INTEGER NOT NULL DEFAULT 50`).run();
  }
  await db.prepare("INSERT INTO game_clock VALUES (1, 0)").run();
  await db.prepare("INSERT INTO villages VALUES ('v1', 'Lhota', 'Prachatice')").run();
});

afterAll(async () => { await mf.dispose(); });

beforeEach(async () => {
  await db.batch(["daily_tick_steps", "condition_log", "staff_tasks", "staff_members", "injuries", "players", "stadiums", "equipment", "messages", "conversations", "teams"]
    .map((t) => db.prepare(`DELETE FROM ${t}`)));
  const stmts: D1PreparedStatement[] = [];
  for (const t of TEAMS) {
    stmts.push(db.prepare("INSERT INTO teams (id, name, user_id, village_id, league_id) VALUES (?, ?, 'u', 'v1', 'l1')").bind(t, `Klub ${t}`));
    stmts.push(db.prepare("INSERT INTO players VALUES (?, ?, 'Jan', 'Novák', ?)").bind(`p-${t}`, t, JSON.stringify({ condition: 60, morale: 40 })));
    stmts.push(db.prepare("INSERT INTO stadiums VALUES (?, 50)").bind(t));
    stmts.push(db.prepare("INSERT INTO equipment (team_id, balls, laundry) VALUES (?, 1, 0)").bind(t));
    for (const role of ["maser", "psycholog", "spravce_hriste", "lekar"]) {
      stmts.push(db.prepare(
        `INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, coaching, medicine, maintenance, judgement, communication, work_rate, charm, weekly_wage, signing_fee, avatar, description)
         VALUES (?, 'Prachatice', ?, ?, ?, 'Eva', 'Malá', 'f', 40, 20, 20, 20, 20, 20, 20, 20, 100, 0, '{}', '')`,
      ).bind(`${t}-${role}`, t, role, role));
    }
  }
  await db.batch(stmts);
});

describe("práce zaměstnanců", { timeout: 30_000 }, () => {
  it("každý klub dostane masáž i psychologa jednou a druhé spuštění téhož dne nic nepřidá", async () => {
    await executeStaffTick(env(), NOW);
    const first = await state();
    expect(first.condition).toEqual([65, 65, 65, 65]);
    expect(first.morale).toEqual([41, 41, 41, 41]);
    expect(first.logged).toEqual(["t1:1", "t2:1", "t3:1", "t4:1"]);

    await executeStaffTick(env(), later(60));
    expect(await state()).toEqual(first);
  });

  it("utnutý běh se v 6:00 dokončí a kluby, které už hotové byly, nic nedostanou podruhé", async () => {
    const cut = cutAtBatch(3);
    await executeStaffTick(env(cut.database), NOW).catch((e: unknown) => e);
    expect((await state()).condition).toEqual([65, 65, 60, 60]);
    expect(await staffTickProblem(env(), NOW)).toMatchObject({ kod: "staff_tick" });

    await executeStaffTick(env(), later(60));
    const after = await state();
    expect(after.condition).toEqual([65, 65, 65, 65]);
    expect(after.morale).toEqual([41, 41, 41, 41]);
    expect(after.logged).toEqual(["t1:1", "t2:1", "t3:1", "t4:1"]);
    expect(await staffTickProblem(env(), NOW)).toBeNull();
  });

  it("dokud může první běh ještě běžet, druhý do něj nesáhne", async () => {
    await db.prepare("INSERT INTO daily_tick_steps VALUES (?, 'staff:started', ?)").bind(DAY, NOW.toISOString()).run();
    await executeStaffTick(env(), later(5));
    expect((await state()).condition).toEqual([60, 60, 60, 60]);
  });

  it("ruční dodělání vynechá kluby, na které se už dostalo, i když o tom není záznam", async () => {
    await db.prepare("INSERT INTO condition_log (player_id, team_id, old_value, new_value, delta, source, description, created_at) VALUES ('p-t2', 't2', 60, 65, 5, 'staff', 'Masér', ?)")
      .bind(`${DAY} 05:08:00`).run();
    const progress = await staffTickProgress(db, NOW);
    expect(progress.teams.map((t) => [t.teamId, t.masseurLogged])).toEqual([["t1", false], ["t2", true], ["t3", false], ["t4", false]]);

    await executeStaffTick(env(), later(60), { force: true, doneTeamIds: ["t1", "t2"] });
    expect((await state()).condition).toEqual([60, 60, 65, 65]);
  });

  it("správce opraví jen vybavení, které klub má, a nic nejde přes sto", async () => {
    await db.prepare("UPDATE equipment SET balls_condition = 100 WHERE team_id = 't1'").run();
    // Denně přibude nejvýš bod s pravděpodobností 80 %, za třicet dní se to musí projevit.
    for (let i = 0; i < 30; i++) {
      await db.prepare("DELETE FROM daily_tick_steps").run();
          await executeStaffTick(env(), NOW);
    }
    const rows = await db.prepare("SELECT balls_condition AS b, laundry_condition AS l FROM equipment ORDER BY team_id").all<{ b: number; l: number }>();
    expect(rows.results[0].b).toBe(100);
    for (const r of rows.results.slice(1)) { expect(r.b).toBeGreaterThan(55); expect(r.b).toBeLessThanOrEqual(80); }
    expect(rows.results.map((r) => r.l)).toEqual([50, 50, 50, 50]);
  });

  it("správce klubu se stará i o vybavení U21, cizí nechá být", async () => {
    await db.batch([
      db.prepare("INSERT INTO teams (id, name, user_id, village_id, parent_team_id) VALUES ('t1-u21', 'Klub t1 U21', 'u', 'v1', 't1'), ('t9-u21', 'Klub t9 U21', 'u', 'v1', 't9')"),
      db.prepare("INSERT INTO equipment (team_id, balls, laundry) VALUES ('t1-u21', 1, 0), ('t9-u21', 1, 0)"),
    ]);
    for (let i = 0; i < 30; i++) {
      await db.prepare("DELETE FROM daily_tick_steps").run();
      await executeStaffTick(env(), NOW);
    }
    const condition = async (teamId: string) => (await db.prepare("SELECT balls_condition AS b, laundry_condition AS l FROM equipment WHERE team_id = ?").bind(teamId).first<{ b: number; l: number }>())!;
    expect((await condition("t1-u21")).b).toBeGreaterThan(55);
    expect((await condition("t1-u21")).l).toBe(50);
    expect((await condition("t9-u21")).b).toBe(50);
  });

  it("psycholog zvedá náladu i klukům z U21 klubu, cizím ne", async () => {
    await db.batch([
      db.prepare("INSERT INTO teams (id, name, user_id, village_id, parent_team_id) VALUES ('t1-u21', 'Klub t1 U21', 'u', 'v1', 't1'), ('t9-u21', 'Klub t9 U21', 'u', 'v1', 't9')"),
      ...[["t1-u21", 40], ["t1-u21", 54], ["t1-u21", 55], ["t9-u21", 40]].map(([teamId, morale], i) =>
        db.prepare("INSERT INTO players VALUES (?, ?, 'Petr', 'Mladý', ?)").bind(`y${i}`, teamId, JSON.stringify({ condition: 60, morale }))),
    ]);
    await executeStaffTick(env(), NOW);
    const rows = await db.prepare("SELECT json_extract(life_context, '$.morale') AS m, json_extract(life_context, '$.condition') AS c FROM players WHERE id LIKE 'y%' ORDER BY id").all<{ m: number; c: number }>();
    // Nejlepší psycholog drží náladu na 55. Masér ale dělá jen s áčkem, kondice U21 se nemění.
    expect(rows.results).toEqual([{ m: 41, c: 60 }, { m: 55, c: 60 }, { m: 55, c: 60 }, { m: 40, c: 60 }]);
  });

  it("na klub stačí jeden dotaz, takže nezáleží na tom, jak daleko od databáze běh je", async () => {
    // Tolik potřebují kroky společné pro celou hru, bez jediného klubu.
    const all = counting();
    await executeStaffTick(env(all.database), NOW);
    const withTeams = all.count();

    await db.batch([db.prepare("DELETE FROM daily_tick_steps"), db.prepare("DELETE FROM staff_members WHERE team_id IN ('t2', 't3', 't4')")]);
      const one = counting();
    await executeStaffTick(env(one.database), NOW);
    expect(withTeams - one.count()).toBeLessThanOrEqual(3);
  });
});
