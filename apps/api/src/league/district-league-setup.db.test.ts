/**
 * Přebor nového okresu (Česká Lípa) uprostřed sezóny na skutečné D1 (Miniflare, všechny migrace):
 * data okresu z migrace 0360, zavřená liga 14 AI klubů s U21 podle ligy z jiného okresu, spuštění
 * podle jejích termínů a zakladatel, který dostane klub ze středu tabulky.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { teamsRouter } from "../routes/teams";
import { adminAiClubsRouter } from "../routes/admin-ai-clubs";
import { createSession } from "../auth/session";
import { pickOverwritableAiTeam } from "../ai-clubs/overwrite";
import { openDistrictRegistration } from "../ai-clubs/district-opening";
import { listAiClubs } from "../ai-coach/jobs";
import { leaguePositions, toRankedMatch } from "../stats/standings-order";
import { u21KickoffAfter } from "../lib/match-tick-schedule";
import type { Bindings } from "../index";
import { createDistrictLeague, DistrictLeagueError, type DistrictLeagueResult } from "./district-league-setup";
import { startWaitingLeague } from "./start-league";

const DISTRICT = "Česká Lípa";
const VILLAGES = [
  "cl-novy-bor", "cl-mimon", "cl-doksy", "cl-cvikov", "cl-straz-pod-ralskem", "cl-zakupy", "cl-zandov",
  "cl-duba", "cl-brniste", "cl-struznice", "cl-horni-libchava", "cl-jestrebi", "cl-kravare", "cl-svor",
];
const PLAYED_ROUNDS = 4;
const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/teams", teamsRouter);
app.route("/api/admin/ai-clubs", adminAiClubsRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let referenceId: string;
let referenceU21Id: string;
let referenceRounds: string[];
/** Okamžik, kdy má vzorová liga za sebou první čtyři kola. */
let now: Date;
let created: DistrictLeagueResult;

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  return (await db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;
}

async function snapshot(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of ["leagues", "teams", "players", "season_calendar", "matches", "stadiums", "equipment", "managers"]) {
    out[table] = await count(`SELECT COUNT(*) AS n FROM ${table}`);
  }
  return out;
}

async function roundsOf(leagueId: string): Promise<string[]> {
  return (await db.prepare("SELECT scheduled_at FROM season_calendar WHERE league_id = ? ORDER BY game_week").bind(leagueId)
    .all<{ scheduled_at: string }>()).results.map((r) => r.scheduled_at);
}

async function createTeam(userId: string, villageId: string, name: string) {
  await db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(userId, `${userId}@example.test`).run();
  const token = await createSession(env.SESSION_KV, userId, `${userId}@example.test`, null);
  const res = await app.request("/api/teams", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ villageId, name, managerName: `Trenér ${name}`, managerBackstory: "hospodsky" }),
  }, env);
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

async function admin(path: string) {
  const token = await createSession(env.SESSION_KV, "admin", "admin@example.test", null);
  const res = await app.request(`/api/admin/ai-clubs/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }, env);
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

const setup = (over: Partial<Parameters<typeof createDistrictLeague>[1]> = {}) =>
  createDistrictLeague(db, { district: DISTRICT, referenceLeagueId: referenceId, villageIds: VILLAGES, seed: 41, dryRun: true, now, ...over });

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  // `users.last_activity_at` má produkce, ale žádná migrace ho nezakládá (přidán ručně).
  if (!(await db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'last_activity_at'").first())) {
    await db.exec("ALTER TABLE users ADD COLUMN last_activity_at TEXT");
  }
  await db.prepare("INSERT OR REPLACE INTO district_registrations (district, status, ready_at) VALUES ('Prachatice', 'ready', '2026-09-01'), (?, 'preparing', NULL)").bind(DISTRICT).run();
  await db.prepare("INSERT INTO users (id, email, password_hash, is_admin) VALUES ('admin', 'admin@example.test', 'x', 1)").run();

  // Vzorová liga: přebor jiného okresu, ve kterém jsou všechny kluby lidské a aktivní.
  const founder = await createTeam("reference-founder", "p02", "FK Vimperk");
  expect(founder.status).toBe(201);
  referenceId = String(founder.body.leagueId);
  referenceU21Id = (await db.prepare("SELECT id FROM leagues WHERE parent_league_id = ?").bind(referenceId).first<{ id: string }>())!.id;
  const clubs = (await db.prepare("SELECT id FROM teams WHERE league_id = ? AND user_id = 'ai'").bind(referenceId).all<{ id: string }>()).results;
  for (const [i, t] of clubs.entries()) {
    await db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(`human-${i}`, `human-${i}@example.test`).run();
    await db.prepare("UPDATE teams SET user_id = ? WHERE id = ? OR parent_team_id = ?").bind(`human-${i}`, t.id, t.id).run();
  }
  referenceRounds = await roundsOf(referenceId);
  now = new Date(Date.parse(referenceRounds[PLAYED_ROUNDS - 1]) + 3_600_000);
  await db.prepare("UPDATE users SET last_activity_at = ? WHERE id <> 'ai'").bind(now.toISOString()).run();
}, 300_000);

afterAll(async () => {
  await mf.dispose();
});

describe("data okresu", () => {
  it("57 obcí se zajímavostmi, 500 příjmení a 30 sponzorů s krátkými názvy", async () => {
    const villages = (await db.prepare("SELECT id, size, population, lat, lng, flavor_facts FROM villages WHERE district = ?").bind(DISTRICT)
      .all<{ id: string; size: string; population: number; lat: number; lng: number; flavor_facts: string }>()).results;
    expect(villages).toHaveLength(57);
    for (const v of villages) {
      const facts = JSON.parse(v.flavor_facts) as string[];
      expect(facts.length, v.id).toBeGreaterThanOrEqual(3);
      expect(facts[0].length, v.id).toBeLessThanOrEqual(150);
      expect(facts.join(" "), v.id).not.toMatch(/[–—]/);
      expect(v.population, v.id).toBeGreaterThan(0);
    }
    expect(await count("SELECT COUNT(*) AS n FROM district_surnames WHERE district = ?", DISTRICT)).toBe(500);
    const sponsors = (await db.prepare("SELECT name, monthly_min, monthly_max FROM district_sponsors WHERE district = ?").bind(DISTRICT)
      .all<{ name: string; monthly_min: number; monthly_max: number }>()).results;
    expect(sponsors).toHaveLength(30);
    for (const s of sponsors) {
      expect(s.name.length, s.name).toBeLessThanOrEqual(14);
      expect(s.monthly_min).toBeLessThan(s.monthly_max);
    }
    expect(sponsors.filter((s) => s.monthly_max >= 6400)).toHaveLength(15);
  });
});

describe("přebor nového okresu podle ligy z jiného okresu", () => {
  it("odmítne otevřený okres, okres bez dat, špatné obce a vzor bez rozpisu", async () => {
    await expect(setup({ district: "Prachatice" })).rejects.toThrow(/otevřený/);
    await expect(setup({ district: "Benešov" })).rejects.toBeInstanceOf(DistrictLeagueError);
    await expect(setup({ villageIds: VILLAGES.slice(1) })).rejects.toThrow(/přesně 14/);
    await expect(setup({ villageIds: ["p02", ...VILLAGES.slice(1)] })).rejects.toThrow(/p02/);
    await expect(setup({ referenceLeagueId: referenceU21Id })).rejects.toThrow(/Vzorová liga/);
    await expect(setup({ referenceLeagueId: "missing" })).rejects.toThrow(/Vzorová liga/);
  }, 60_000);

  it("nanečisto nic nezapíše a ukáže kluby a termíny vzoru, endpoint dá totéž", async () => {
    const before = await snapshot();
    const dry = await setup();
    expect(dry).toMatchObject({ dryRun: true, resumed: false, leagueId: null, name: "Okresní přebor Česká Lípa" });
    expect(dry.reference).toMatchObject({ leagueId: referenceId, rounds: 26, overdueRounds: PLAYED_ROUNDS, nextRoundAt: referenceRounds[PLAYED_ROUNDS] });
    expect(dry.teams.map((t) => t.villageId).sort()).toEqual([...VILLAGES].sort());
    const query = `district-league?district=${encodeURIComponent(DISTRICT)}&refLeagueId=${referenceId}&villages=${VILLAGES.join(",")}&seed=41&dryRun=1`;
    const res = await admin(query);
    expect(res.status).toBe(200);
    expect((res.body.teams as Array<{ name: string }>).map((t) => t.name)).toEqual(dry.teams.map((t) => t.name));
    expect((await admin(query.replace(VILLAGES[0], "p02"))).status).toBe(400);
    expect(await snapshot()).toEqual(before);
  }, 60_000);

  it("naostro: 14 zavřených AI klubů s U21, bez rozpisu, síla podle lidí ze vzoru", async () => {
    const dry = await setup();
    created = await setup({ dryRun: false });
    expect(created.teams.map((t) => t.name).sort()).toEqual(dry.teams.map((t) => t.name).sort());
    const leagues = (await db.prepare("SELECT id, level, waiting, status FROM leagues WHERE id IN (?, ?)").bind(created.leagueId, created.u21LeagueId)
      .all<{ id: string; level: string; waiting: number; status: string }>()).results;
    expect(leagues).toHaveLength(2);
    for (const l of leagues) expect(l).toMatchObject({ level: "okresni_prebor", waiting: 1, status: "active" });

    const reference = await db.prepare("SELECT MAX(game_date) AS game_date, MAX(season_end) AS season_end FROM teams WHERE league_id = ?")
      .bind(referenceId).first<{ game_date: string; season_end: string | null }>();
    for (const leagueId of [created.leagueId!, created.u21LeagueId!]) {
      const teams = (await db.prepare("SELECT id, user_id, game_date FROM teams WHERE league_id = ?").bind(leagueId)
        .all<{ id: string; user_id: string; game_date: string }>()).results;
      expect(teams).toHaveLength(14);
      for (const t of teams) {
        expect(t.user_id).toBe("ai");
        expect(t.game_date).toBe(reference!.game_date);
        expect(await count("SELECT COUNT(*) AS n FROM stadiums WHERE team_id = ?", t.id)).toBe(1);
      }
      expect(await count("SELECT COUNT(*) AS n FROM season_calendar WHERE league_id = ?", leagueId)).toBe(0);
    }

    // Místní trenér je z okresu, rodiště vede na profil obce z Českolipska.
    const managers = (await db.prepare(
      `SELECT m.backstory, v.district FROM managers m JOIN teams t ON t.id = m.team_id LEFT JOIN villages v ON v.id = m.birthplace_village_id
        WHERE t.league_id = ?`,
    ).bind(created.leagueId).all<{ backstory: string; district: string | null }>()).results;
    expect(managers).toHaveLength(14);
    for (const m of managers.filter((x) => x.backstory !== "pristehovalec")) expect(m.district).toBe(DISTRICT);

    const { senior, u21 } = created.leveling;
    expect(senior!.plan.reference).toMatchObject({ leagueIds: [referenceId], teams: 14 });
    expect(u21!.plan.reference.leagueIds).toEqual([referenceU21Id]);
    expect(senior!.result!.failedStatements + u21!.result!.failedStatements).toBe(0);
    const { min, max } = senior!.plan.reference.top11!;
    for (const club of senior!.plan.clubs) {
      expect(club.target.top11).toBeGreaterThanOrEqual(min - 0.1);
      expect(club.target.top11).toBeLessThanOrEqual(max + 0.1);
    }

    // Zavřená liga: AI trenéři jejích klubů nic nedělají.
    const active = new Set((await listAiClubs(db)).map((c) => (typeof c === "string" ? c : (c as { teamId: string }).teamId)));
    expect(created.teams.some((t) => active.has(t.teamId!))).toBe(false);
  }, 300_000);

  it("opakované volání ligu jen dokončí, nic nezdvojí", async () => {
    const before = await snapshot();
    const again = await setup({ dryRun: false });
    expect(again).toMatchObject({ resumed: true, leagueId: created.leagueId, u21LeagueId: created.u21LeagueId });
    expect(await snapshot()).toEqual(before);
  }, 300_000);

  it("spuštění: bez vzoru to nejde, se vzorem má stejné termíny a U21 o den později", async () => {
    const leagueId = created.leagueId!;
    expect(await startWaitingLeague(db, leagueId, { dryRun: true, now })).toMatchObject({ ok: false });
    expect(await startWaitingLeague(db, leagueId, { dryRun: true, now, referenceLeagueId: referenceU21Id })).toMatchObject({ ok: false });
    const viaEndpoint = await admin(`start-league?leagueId=${leagueId}&refLeagueId=${referenceId}&dryRun=1`);
    expect(viaEndpoint).toMatchObject({ status: 200, body: { ok: true, referenceLeagueId: referenceId } });
    expect(await count("SELECT COUNT(*) AS n FROM season_calendar WHERE league_id = ?", leagueId)).toBe(0);

    const started = await startWaitingLeague(db, leagueId, { dryRun: false, seed: 5, now, referenceLeagueId: referenceId });
    expect(started).toMatchObject({ ok: true, rounds: 26, matches: 182, overdue: PLAYED_ROUNDS });
    expect(await roundsOf(leagueId)).toEqual(referenceRounds);
    expect(await roundsOf(created.u21LeagueId!)).toEqual(referenceRounds.map((at) => u21KickoffAfter(at).toISOString()));
    expect(await count("SELECT COUNT(*) AS n FROM leagues WHERE id IN (?, ?) AND waiting = 0", leagueId, created.u21LeagueId)).toBe(2);
    await expect(setup({ dryRun: false })).rejects.toThrow(/už v okrese existuje/);
  }, 120_000);

  it("zakladatel dostane klub ze středu tabulky, další nováček už podle losu", async () => {
    const leagueId = created.leagueId!;
    // Zameškaná kola: vyhrává tým s nižším id, tabulka je tak jasně daná.
    await db.prepare(
      `UPDATE matches SET status = 'simulated', home_score = CASE WHEN home_team_id < away_team_id THEN 2 ELSE 0 END, away_score = CASE WHEN home_team_id < away_team_id THEN 0 ELSE 2 END
        WHERE league_id = ? AND round <= ?`,
    ).bind(leagueId, PLAYED_ROUNDS).run();
    const teamIds = created.teams.map((t) => t.teamId!);
    const played = (await db.prepare("SELECT home_team_id, away_team_id, home_score, away_score FROM matches WHERE league_id = ? AND status = 'simulated'")
      .bind(leagueId).all()).results;
    expect(played).toHaveLength(PLAYED_ROUNDS * 7);
    const positions = leaguePositions(teamIds, played.map(toRankedMatch));
    const seventh = teamIds.find((id) => positions.get(id) === 7)!;

    expect((await openDistrictRegistration(db, DISTRICT, false)).after).toBe("ready");
    const founder = await createTeam("founder-cl", "cl-ceska-lipa", "FK Česká Lípa");
    expect(founder.status).toBe(201);
    expect(founder.body).toMatchObject({ id: seventh, leagueId });
    expect(await count("SELECT COUNT(*) AS n FROM teams WHERE league_id = ? AND user_id = 'ai'", leagueId)).toBe(13);
    expect(await count("SELECT COUNT(*) AS n FROM teams WHERE parent_team_id = ? AND user_id = 'founder-cl' AND village_id = 'cl-ceska-lipa'", seventh)).toBe(1);

    const picks = new Set<string>();
    for (let i = 0; i < 25; i++) picks.add((await pickOverwritableAiTeam(db, leagueId, now))!);
    expect(picks.size).toBeGreaterThan(1);
    expect(picks.has(seventh)).toBe(false);
  }, 120_000);
});
