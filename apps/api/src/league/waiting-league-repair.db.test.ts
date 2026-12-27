/**
 * Čekající liga zavřená úplně (nechátrá, neplatí, nepokutuje se, nebere dotace) a náprava té,
 * která do 26. 12. 2026 čekala zavřená jen napůl. Skutečná D1 se všemi migracemi.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { collectCompliance, pitchOverview } from "../competition/compliance";
import { DEFAULT_RULES, type CompetitionRules } from "../competition/defaults";
import { canFine, issueSanction } from "../competition/discipline";
import { prijemci } from "../competition/grants";
import { chargeTrainingCost } from "../season/team-day";
import { OPEN_QUEUE_FAILURES_SQL, redeliveredRunsSql } from "../queue/queue-health";
import { WAITING_TEAMS_SQL } from "./waiting-league";
import { raisePitches } from "../stadium/raise-pitch";
import { ensureStadiumRow } from "../stadium/stadium-service";
import { repairOpenedLeague } from "./waiting-league-repair";

const TOP = "league-top";
const LOW = "league-low";
const RULES = { ...DEFAULT_RULES, min_pitch_condition: 80, fine_rule: 1000 } as CompetitionRules;

let mf: Miniflare;
let db: D1Database;

async function run(sql: string, ...args: unknown[]) {
  await db.prepare(sql).bind(...args).run();
}
const setWaiting = (waiting: number) => run("UPDATE leagues SET waiting = ? WHERE id = ?", waiting, LOW);
const count = async (sql: string) => (await db.prepare(sql).first<{ n: number }>())!.n;
const pitchOf = async (id: string) => (await db.prepare("SELECT pitch_condition AS p FROM stadiums WHERE team_id = ?").bind(id).first<{ p: number }>())!.p;
const budgetOf = async (id: string) => (await db.prepare("SELECT budget AS b FROM teams WHERE id = ?").bind(id).first<{ b: number }>())!.b;

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await mf.getD1Database("DB");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  const seasonId = (await db.prepare("SELECT id FROM seasons WHERE status = 'active' LIMIT 1").first<{ id: string }>())!.id;
  await run("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('ai', 'ai@system', 'none')");
  await run("INSERT INTO users (id, email, password_hash) VALUES ('human', 'human@example.test', 'x')");
  for (const [id, name, level] of [[TOP, "Přebor", "okresni_prebor"], [LOW, "IV. třída", "iv_trida"]]) {
    await run("INSERT INTO leagues (id, season_id, district, name, level, status, league_type) VALUES (?, ?, 'Prachatice', ?, ?, 'active', 'senior')", id, seasonId, name, level);
  }
}, 120_000);

afterAll(async () => { await mf?.dispose(); });

async function club(id: string, leagueId: string, pitch: number, o: { user?: string; budget?: number; surface?: string } = {}) {
  await run("INSERT INTO teams (id, user_id, village_id, name, budget, reputation, league_id, game_date, training_type) VALUES (?, ?, 'p04', ?, ?, 50, ?, '2026-12-27T16:00:00.000Z', 'conditioning')",
    id, o.user ?? "ai", `Klub ${id}`, o.budget ?? 0, leagueId);
  await run("INSERT INTO stadiums (id, team_id, pitch_condition, pitch_type) VALUES (?, ?, ?, ?)", `st-${id}`, id, pitch, o.surface ?? "natural");
}

beforeEach(async () => {
  for (const t of ["transactions", "competition_sanctions", "competition_ledger", "matches", "season_calendar", "queue_failures", "queue_runs", "messages", "conversations", "stadiums", "teams"]) {
    await run(`DELETE FROM ${t}`);
  }
  await club("top", TOP, 90, { user: "human" });
  await club("low", LOW, 5, { budget: -5000 });
  await setWaiting(1);
});

describe("zavřená čekající liga", () => {
  it("grémium ji nekontroluje, nepokutuje a z dotace jí nic nedá; otevřené lize ano", async () => {
    expect(await collectCompliance(db, TOP, RULES)).toEqual([]);
    expect((await pitchOverview(db, TOP, 1)).teams.map((t) => t.teamId)).toEqual(["top"]);
    expect(await canFine(db, TOP, "low", 1, "pitch")).toMatchObject({ ok: false });
    expect(await prijemci(db, { leagueId: TOP, kind: "equipment", amount: 40_000 })).toEqual([{ teamId: "top", amount: 40_000 }]);

    await setWaiting(0);
    expect((await collectCompliance(db, TOP, RULES)).map((h) => h.teamId)).toEqual(["low"]);
    expect(await canFine(db, TOP, "low", 1, "pitch")).toEqual({ ok: true });
    expect(await prijemci(db, { leagueId: TOP, kind: "equipment", amount: 40_000 })).toHaveLength(2);
  });

  it("za trénink neplatí, po otevření ano", async () => {
    const team = (await db.prepare("SELECT * FROM teams WHERE id = 'low'").first<Record<string, unknown>>())!;
    const tuesday = "2026-12-29T16:00:00.000Z";
    expect(await chargeTrainingCost(db, team, tuesday)).toBe("waiting_league");
    expect(await budgetOf("low")).toBe(-5000);
    await setWaiting(0);
    expect(await chargeTrainingCost(db, team, tuesday)).toBe("charged");
    expect(await budgetOf("low")).toBeLessThan(-5000);
  });

  it("výčet klubů bere jen zavřené ligy a klub bez ligy nevynechá", async () => {
    await run("INSERT INTO teams (id, user_id, village_id, name, budget, reputation) VALUES ('loose', 'ai', 'p04', 'Bez ligy', 0, 50)");
    const rest = await db.prepare(`SELECT id FROM teams WHERE id NOT IN (${WAITING_TEAMS_SQL}) ORDER BY id`).all<{ id: string }>();
    expect(rest.results.map((t) => t.id)).toEqual(["loose", "top"]);
  });
});

describe("náprava ligy otevřené po čekání", () => {
  const fine = (teamId: string, amount: number, reason: string, o: { kind?: string; at: string }) =>
    issueSanction(db, {
      leagueId: TOP, seasonNumber: 1, teamId, amount, kind: o.kind ?? "rule", reason, evidence: null, issuedBy: "rule",
      issuedByTeamId: null, proposalId: null, gameDate: o.at, referenceId: `${teamId}-${reason}-${o.at}`,
    }).then((id) => run("UPDATE competition_sanctions SET created_at = ? WHERE id = ?", o.at, id));

  beforeEach(async () => {
    await club("taken", LOW, 7, { user: "human", budget: 20_000 });
    await club("plastic", LOW, 40, { surface: "artificial" });
    await club("good", LOW, 95);
    await fine("low", 1000, "Hřiště pod hranicí soutěže", { at: "2026-12-16T16:30:00Z" });
    await fine("low", 5000, "Neudržované hřiště", { kind: "pitch", at: "2026-12-23T16:30:00Z" });
    await fine("low", 3000, "Výtržnosti fanoušků", { kind: "fan_violence", at: "2026-12-23T16:31:00Z" });
    await fine("taken", 1000, "Hřiště pod hranicí soutěže", { at: "2026-12-16T16:30:00Z" });
    // Liga odehrála první zápas 26. 12.: pokuta po něm je už oprávněná.
    await run("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('c1', ?, 1, 1, 'monday', '2026-11-01T17:00:00.000Z', 'simulated')", LOW);
    await run("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status, simulated_at) VALUES ('m1', ?, 'c1', 1, 'low', 'good', 'simulated', '2026-12-26T19:42:00Z')", LOW);
    await fine("low", 1000, "Hřiště pod hranicí soutěže", { at: "2026-12-30T16:30:00Z" });
    await setWaiting(0);
  });

  it("nanečisto nic nezapíše", async () => {
    const before = await budgetOf("low");
    const plan = await repairOpenedLeague(db, { leagueId: LOW, pitch: 90, refundFines: true, dryRun: true });
    expect(plan.pitches.map((p) => p.name)).toEqual(["Klub low", "Klub taken"]);
    expect(plan.fines).toEqual([{ name: "Klub low", count: 2, amount: 6000, budgetBefore: before, budgetAfter: before + 6000 }]);
    expect(await pitchOf("low")).toBe(5);
    expect(await budgetOf("low")).toBe(before);
  });

  it("zvedne trávníky, vrátí jen pokuty za trávník z doby čekání a podruhé nic nepřidá", async () => {
    const before = await budgetOf("low");
    const treasury = await count(`SELECT SUM(amount) AS n FROM competition_ledger WHERE league_id = '${LOW}'`);
    await repairOpenedLeague(db, { leagueId: LOW, pitch: 90, refundFines: true, dryRun: false });
    expect(await Promise.all(["low", "taken", "plastic", "good"].map(pitchOf))).toEqual([90, 90, 40, 95]);
    expect(await budgetOf("low")).toBe(before + 6000);
    expect(await budgetOf("taken")).toBe(19_000);
    expect(await count(`SELECT SUM(amount) AS n FROM competition_ledger WHERE league_id = '${LOW}'`)).toBe(treasury - 6000);

    const again = await repairOpenedLeague(db, { leagueId: LOW, pitch: 90, refundFines: true, dryRun: false });
    expect(again).toMatchObject({ pitches: [], fines: [], finesTotal: 0 });
    expect(await budgetOf("low")).toBe(before + 6000);
  });

  it("liga, která po otevření ještě nehrála, dostane zpátky všechny pokuty za trávník", async () => {
    await run("DELETE FROM matches");
    const plan = await repairOpenedLeague(db, { leagueId: LOW, pitch: 90, refundFines: true, dryRun: true });
    expect(plan.fines).toEqual([expect.objectContaining({ name: "Klub low", count: 3, amount: 7000 })]);
  });

  it("bez vrácení pokut jen trávníky, zavřenou ligu odmítne", async () => {
    const before = await budgetOf("low");
    const res = await repairOpenedLeague(db, { leagueId: LOW, pitch: 90, refundFines: false, dryRun: false });
    expect(res.fines).toEqual([]);
    expect(await pitchOf("low")).toBe(90);
    expect(await budgetOf("low")).toBe(before);
    await setWaiting(1);
    expect(await repairOpenedLeague(db, { leagueId: LOW, pitch: 90, refundFines: true, dryRun: true })).toMatchObject({ ok: false });
  });
});

describe("trávník vyjmenovaných klubů", () => {
  it("zvedne jen vyjmenované kluby, umělku a vyšší trávník nechá, nanečisto nic nezapíše", async () => {
    await club("plastic", LOW, 40, { surface: "artificial" });
    await club("other", LOW, 12);
    const teamIds = ["low", "top", "plastic", "missing"];
    const plan = await raisePitches(db, { teamIds, pitch: 90, dryRun: true });
    expect(plan).toEqual({ dryRun: true, pitches: [{ name: "Klub low", before: 5, after: 90 }], unchanged: ["top", "plastic", "missing"] });
    expect(await pitchOf("low")).toBe(5);
    await raisePitches(db, { teamIds, pitch: 100, dryRun: false });
    expect(await Promise.all(["low", "top", "plastic", "other"].map(pitchOf))).toEqual([100, 100, 40, 12]);
    expect((await raisePitches(db, { teamIds: [], pitch: 100, dryRun: false })).pitches).toEqual([]);
  });

  it("nově založený klub začíná se 100", async () => {
    await run("DELETE FROM stadiums WHERE team_id = 'low'");
    await ensureStadiumRow(db, "low");
    expect(await pitchOf("low")).toBe(100);
  });
});

describe("poruchy fronty v přehledu administrace", () => {
  const failure = (id: string, kind: string, at: string) =>
    run("INSERT INTO queue_failures (id, queue_name, message_kind, league_id, attempts, created_at) VALUES (?, 'q', ?, ?, 4, ?)", id, kind, LOW, at);
  const round = (id: string, at: string, status: string) =>
    run("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, 1, 1, 'monday', ?, ?)", id, LOW, at, status);

  it("selhané kolo svítí, dokud se nedohraje; příští kolo ho nedrží a jiné zprávy svítí dál", async () => {
    await round("played", "2026-12-03T17:00:00.000Z", "lineup_locked");
    await round("next", "2027-01-04T17:00:00.000Z", "scheduled");
    await failure("f1", "league_round", "2026-12-03T17:19:00Z");
    expect(await count(OPEN_QUEUE_FAILURES_SQL)).toBe(1);
    await run("UPDATE season_calendar SET status = 'simulated' WHERE id = 'played'");
    expect(await count(OPEN_QUEUE_FAILURES_SQL)).toBe(0);
    await failure("f2", "round_report", "2026-12-03T17:19:00Z");
    expect(await count(OPEN_QUEUE_FAILURES_SQL)).toBe(1);
  });

  it("opakované doručení se počítá jen za dané dny a bez neškodných konců", async () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString().replace(/\.\d+Z$/, "Z");
    for (const [id, status, hours] of [["a", "done", 1], ["b", "busy", 1], ["c", "no-round", 1], ["d", "done", 30]] as const) {
      await run("INSERT INTO queue_runs (id, kind, status, attempts, created_at) VALUES (?, 'league_round', ?, 2, ?)", id, status, hoursAgo(hours));
    }
    expect(await count(redeliveredRunsSql(1))).toBe(1);
    expect(await count(redeliveredRunsSql(3))).toBe(2);
  });
});
