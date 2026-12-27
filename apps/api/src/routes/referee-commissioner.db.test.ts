/**
 * API komisaře rozhodčích na skutečné D1 (Miniflare, všechny migrace): školení, licence,
 * výměna podle licence a hlavně to, že důvěru sudích nevidí nikdo jiný než komisař.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { createSession } from "../auth/session";
import { validateProposal } from "../competition/proposals";
import { DEFAULT_RULES, type CompetitionRules } from "../competition/defaults";
import type { Bindings } from "../index";
import competitionRouter from "./competition";
import { refereesRouter } from "./referees";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", competitionRouter);
app.route("/api", refereesRouter);

let mf: Miniflare;
let db: D1Database;
let env: Bindings;
let boss: string;
let rival: string;

const DAY = "2026-12-22T16:00:00.000Z";
const get = async (path: string, token?: string) =>
  (await app.request(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }, env)).json() as Promise<any>;
const post = async (path: string, body: unknown, token?: string) => {
  const res = await app.request(path, {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }, env);
  return { status: res.status, body: await res.json() as any };
};
const list = (token?: string, teamId = "boss") => get(`/api/competition/L1/referees?teamId=${teamId}`, token);
const course = (refereeId: string, kind = "rules", token = boss, teamId = "boss") =>
  post(`/api/teams/${teamId}/competition/referee-courses`, { refereeId, kind }, token);
const setBudget = (n: number) => db.prepare("UPDATE competition_rules SET referee_training_budget = ?").bind(n).run();

beforeAll(async () => {
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"], kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  db = await mf.getD1Database("DB") as unknown as D1Database;
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  // 24 sudích, ať se listina sama nedoplňuje. Zkušenost 20 až 89: licence C (r0–r8), B (r9–r16), A (r17–r23).
  const referees = Array.from({ length: 24 }, (_, i) => db.prepare(
    `INSERT INTO referees (id, district, first_name, last_name, age, occupation, archetype, experience, avatar)
     VALUES (?, 'Prachatice', 'Jan', ?, 40, 'zedník', 'pohodar', ?, '{}')`,
  ).bind(`r${i}`, `Sudí${i}`, 20 + 3 * i));
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-boss', 'boss@example.test', 'x'), ('u-rival', 'rival@example.test', 'x')"),
    db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES ('v1', 'Lhota', 'Prachatice', 'Jihočeský', 300, 'village', 49, 14)"),
    db.prepare("INSERT OR IGNORE INTO seasons (id, number) VALUES ('s1', 1)"),
    db.prepare("INSERT INTO leagues (id, season_id, district, name) VALUES ('L1', (SELECT id FROM seasons WHERE number = 1), 'Prachatice', 'Okresní přebor')"),
    db.prepare(`INSERT INTO teams (id, user_id, village_id, name, league_id, game_date) VALUES
      ('boss', 'u-boss', 'v1', 'Sokol Lhota', 'L1', ?1), ('rival', 'u-rival', 'v1', 'FK Zbytiny', 'L1', ?1)`).bind(DAY),
    db.prepare("INSERT INTO competition_governance (league_id, enabled, enabled_from_season, balance_cache) VALUES ('L1', 1, 1, 1000000)"),
    db.prepare("INSERT INTO competition_ledger (id, league_id, season_number, type, amount, game_date) VALUES ('g1', 'L1', 1, 'subsidy', 1000000, ?)").bind(DAY),
    db.prepare("INSERT INTO competition_rules (id, league_id, season_number) VALUES ('cr1', 'L1', 1)"),
    db.prepare("INSERT INTO competition_officials (id, league_id, role, team_id, season_number) VALUES ('o1', 'L1', 'rozhodcich', 'boss', 1)"),
    db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES ('c1', 'L1', 1, 9, 'thursday', '2026-12-24T17:00:00Z')"),
    db.prepare("INSERT INTO matches (id, league_id, calendar_id, home_team_id, away_team_id, status, referee_id) VALUES ('m1', 'L1', 'c1', 'boss', 'rival', 'scheduled', 'r23')"),
    ...referees,
  ]);
  boss = await createSession(env.SESSION_KV, "u-boss", "boss@example.test", null);
  rival = await createSession(env.SESSION_KV, "u-rival", "rival@example.test", null);
}, 60_000);
afterAll(async () => { await mf.dispose(); });

describe("API komisaře rozhodčích", () => {
  it("listina nese licence, kurzy a rozpočet", async () => {
    const data = await list(boss);
    const byId = Object.fromEntries(data.referees.map((r: any) => [r.refereeId, r]));
    expect([byId.r0.licence, byId.r9.licence, byId.r23.licence]).toEqual(["C", "B", "A"]);
    expect(data.training).toMatchObject({ budget: 0, spent: 0, price: 3000, days: 14, maxRunning: 3, running: 0, licensed: true });
    expect(data.training.kinds.map((k: any) => [k.kind, k.gain])).toEqual([["rules", 10], ["fitness", 15], ["emotions", 15]]);
  });

  it("bez odhlasovaného rozpočtu školit nejde, cizí klub nemůže nikdy", async () => {
    expect(await course("r10")).toMatchObject({ status: 409, body: { error: expect.stringMatching(/rozpočet/) } });
    await setBudget(9_000);
    expect((await course("r10", "rules", rival, "rival")).status).toBe(403);
    expect((await course("r10", "rules", rival, "boss")).status).toBeGreaterThanOrEqual(401);
    expect((await post("/api/teams/boss/competition/referee-courses", { refereeId: "r10", kind: "rules" })).status).toBe(401);
  });

  it("komisař pošle sudího na školení a listina to hned ukáže", async () => {
    const res = await course("r10");
    expect(res).toMatchObject({ status: 200, body: { ok: true, change: 10, endsAt: "2027-01-05T16:00:00.000Z" } });
    const data = await list(boss);
    expect(data.training).toMatchObject({ spent: 3000, running: 1 });
    const trained = data.referees.find((r: any) => r.refereeId === "r10");
    expect(trained.course).toMatchObject({ kind: "rules", status: "running", change: 10 });
    expect(trained.trust).toMatchObject({ value: 15 });
    // Náhled přínosu pro toho, kdo ještě letos na školení nebyl.
    expect(data.referees.find((r: any) => r.refereeId === "r11").gains).toMatchObject({ rules: 10, fitness: 15, emotions: 0 });
  });

  it("důvěru vidí jen komisař", async () => {
    for (const data of [await list(), await list(rival), await list(rival, "rival")]) {
      expect(JSON.stringify(data)).not.toMatch(/"trust"|"gains"/);
    }
    expect(JSON.stringify(await get("/api/referees/r10?teamId=rival"))).not.toMatch(/trust|Díky za to/);
  });

  it("licenci dá jen tomu, kdo na ni má", async () => {
    const grant = (refereeId: string) => post("/api/teams/boss/competition/referee-licences", { refereeId }, boss);
    expect((await grant("r10")).status).toBe(409);
    await db.prepare("UPDATE referees SET experience = 75 WHERE id = 'r10'").run();
    expect((await list(boss)).referees.find((r: any) => r.refereeId === "r10").nextLicence).toBe("A");
    expect(await grant("r10")).toMatchObject({ status: 200, body: { ok: true, licence: "A" } });
    expect((await post("/api/teams/rival/competition/referee-licences", { refereeId: "r11" }, rival)).status).toBe(403);
  });

  it("na přebor jde nasadit jen náhradník s licencí A", async () => {
    const data = await list(boss);
    expect(data.freeReferees.map((r: any) => r.refereeId).sort()).toEqual(["r10", "r17", "r18", "r19", "r20", "r21", "r22"]);
    expect(data.freeReferees.every((r: any) => r.licence === "A")).toBe(true);
    const swap = (refereeId: string) => post("/api/teams/boss/competition/referee-swap", { matchId: "m1", refereeId, note: "Chci zkušenějšího sudího." }, boss);
    expect((await swap("r9")).status).toBe(409);
    expect((await swap("r20")).status).toBe(200);
    expect((await list(boss)).referees.find((r: any) => r.refereeId === "r23").trust).toMatchObject({ value: -10 });
  });

  it("přímé vyškrtnutí stojí komisaře důvěru", async () => {
    expect((await post("/api/teams/boss/competition/referee-bans/direct", { refereeId: "r0", note: "Dlouhodobě to nezvládá." }, boss)).status).toBe(200);
    expect((await list(boss)).referees.find((r: any) => r.refereeId === "r0").trust).toMatchObject({ value: -40 });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM referee_team_relations").first()).toEqual({ n: 0 });
  });

  it("důvod vyškrtnutí vidí v listině i cizí klub, u hlasovaného i to, že rozhodlo grémium", async () => {
    await db.prepare(
      "INSERT INTO competition_referee_bans (id, league_id, referee_id, season_number, until_season, reason, source) VALUES ('voted', 'L1', 'r1', 1, 1, '', 'snem')",
    ).run();
    const seen = (await list(rival, "rival")).referees;
    await db.prepare("DELETE FROM competition_referee_bans WHERE id = 'voted'").run();
    const row = (id: string) => seen.find((r: any) => r.refereeId === id);
    expect(row("r0")).toMatchObject({ banned: true, ban: { reason: "Dlouhodobě to nezvládá.", voted: false } });
    expect(row("r1")).toMatchObject({ banned: true, ban: { reason: "", voted: true } });
    expect(row("r5")).toMatchObject({ banned: false, ban: null });
  });

  it("karta sudího ukáže licenci a absolvované kurzy", async () => {
    const card = await get("/api/referees/r10");
    expect(card.licence).toBe("A");
    expect(card.courses).toEqual([expect.objectContaining({ label: "Výklad pravidel", status: "running", change: 10, seasonNumber: 1 })]);
  });
});

describe("stopka v panelu", () => {
  const pause = (refereeId: string) => post("/api/teams/boss/competition/referee-pauses", { refereeId, note: "Ať si chvíli odpočine." }, boss);
  const setReferee = (id: string | null) => db.prepare("UPDATE matches SET referee_id = ? WHERE id = 'm1'").bind(id).run();

  it("udělená stopka je v listině hned, i když začne až dalším kolem", async () => {
    expect(await list(boss)).toMatchObject({ canPause: true, pauseReason: null, pauseFrom: null });
    expect((await pause("r2")).body).toMatchObject({ fromWeek: 10, untilWeek: 12 });
    expect((await list(boss)).referees.find((r: any) => r.refereeId === "r2")).toMatchObject({ paused: false, pausedUntil: 12 });
    expect((await list(rival, "rival")).referees.find((r: any) => r.refereeId === "r2").pausedFor).toBe("Ať si chvíli odpočine.");
  });

  it("mezi koly řekne, na co se čeká, a běžící stopku ukazuje dál", async () => {
    await setReferee(null);
    const data = await list(boss);
    await setReferee("r20");
    expect(data).toMatchObject({ round: null, canPause: false, pauseReason: "Stopku jde dát, až los obsadí nejbližší kolo." });
    expect(data.referees.find((r: any) => r.refereeId === "r2").pausedUntil).toBe(12);
  });

  it("vyčerpané stopky hlásí jen komisaři", async () => {
    await db.prepare("UPDATE competition_officials SET used_ref_pause = 3 WHERE id = 'o1'").run();
    expect(await list(boss)).toMatchObject({ canPause: false, pauseReason: "Stopky máš za tuhle sezónu vyčerpané (3 ze 3)." });
    expect((await list(rival, "rival")).canPause).toBe(true);
    expect((await pause("r3")).status).toBe(409);
  });
});

describe("přeřazení na U21", () => {
  const move = (refereeId: string, note = "Ať se na mladších rozpíská.", token = boss, teamId = "boss") =>
    post(`/api/teams/${teamId}/competition/referee-u21`, { refereeId, note }, token);
  const rowOf = async (id: string, token?: string, teamId?: string) => (await list(token, teamId)).referees.find((r: any) => r.refereeId === id);

  beforeAll(async () => {
    await db.batch([10, 11, 12].map((week) => db.prepare(
      "INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES (?, 'L1', 1, ?, 'thursday', ?)",
    ).bind(`c${week}`, week, `2027-01-${week}T17:00:00Z`)));
  });

  it("smí ho jen komisař a jen s důvodem", async () => {
    expect((await move("r21", "krátké")).status).toBe(400);
    expect((await move("r21", undefined, rival, "rival")).status).toBe(403);
    expect((await move("r21", undefined, rival)).status).toBe(403);
    expect((await rowOf("r21", boss)).u21).toBeNull();
  });

  it("panel předem řekne, která kola trest zabere", async () => {
    expect((await list(boss)).u21).toEqual({
      blocked: null, remaining: 2, matches: 4, grade: 2.5,
      window: { fromWeek: 10, untilWeek: 12, untilAt: "2027-01-12T17:00:00Z", rounds: 3 },
    });
  });

  it("trest i s důvodem vidí všechny kluby, důvěru jen komisař", async () => {
    expect((await move("r21")).body).toMatchObject({ ok: true, untilWeek: 12, remaining: 1 });
    const term = { untilWeek: 12, reason: "Ať se na mladších rozpíská.", played: 0, average: null };
    expect(await rowOf("r21", boss)).toMatchObject({ u21: term, trust: { value: -25 } });
    const seen = await rowOf("r21", rival, "rival");
    expect(seen.u21).toEqual(term);
    expect(seen.trust).toBeUndefined();
    expect((await list(boss)).freeReferees.map((r: any) => r.refereeId)).not.toContain("r21");
    expect((await move("r21")).status).toBe(409);
  });
});

describe("rozpočet na školení", () => {
  const propose = (value: number, balance: number) => validateProposal({
    db, leagueId: "L1", level: "okresni_prebor", seasonNumber: 1, currentRules: { ...DEFAULT_RULES } as CompetitionRules,
    balance, kind: "referee_training_budget", value,
    treasuries: [
      { name: "Přebor", level: "okresni_prebor", teams: 14, balance, governing: true },
      { name: "III. třída", level: "okresni_soutez", teams: 14, balance: 0 },
    ],
  });

  it("platí ho jen pokladna řídící soutěže a jen z volných peněz", async () => {
    const ok = await propose(30_000, 200_000);
    expect(ok).toMatchObject({ ok: true, effectiveFromSeason: null });
    expect(ok.ok && ok.budgetNote).toMatch(/−30\s000\sKč/);
    expect(await propose(30_000, 29_999)).toMatchObject({ ok: false, error: expect.stringMatching(/voln/) });
    expect(await propose(60_001, 200_000)).toMatchObject({ ok: false });
  });
});
