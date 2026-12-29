/**
 * Zápasový tick do fronty: v 17:00 kola U21, v 18:00 mužské soutěže a potom údržba lig.
 * 2026-11-09 dostala U21 III. třídy slot dřív než Praha a dávka údržeb v 18:05 přišla
 * do instance s běžícími koly, která pak naráz spadla.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { MAINTENANCE_DELAY_SECONDS, U21_ROUND_DELAY_SECONDS, enqueueMatchTick, enqueueStuckRounds } from "./producer";
import { isMatchTickRetry } from "../lib/match-tick-schedule";
import { findLeaguesWithDueRound } from "../season/league-round";
import type { Bindings } from "../index";

let miniflare: Miniflare;
let db: D1Database;

type RoundRow = [id: string, leagueId: string, at: string, status: string, lockedAt: string | null, season: number];

/** Kola v kalendáři pro jeden test. */
async function setRounds(rows: RoundRow[]): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM season_calendar"),
    ...rows.map((r) => db.prepare("INSERT INTO season_calendar VALUES (?, ?, ?, ?, ?, ?)").bind(...r)),
  ]);
}

/** Fronta, která si jen zapíše, co do ní přišlo. */
function collect() {
  const sent: Array<{ kind: string; leagueId: string; delay: number | undefined }> = [];
  const queue = {
    sendBatch: async (msgs: Array<{ body: { kind: string; leagueId: string }; delaySeconds?: number }>) => {
      for (const m of msgs) sent.push({ kind: m.body.kind, leagueId: m.body.leagueId, delay: m.delaySeconds });
    },
  };
  return { sent, env: { DB: db, MATCH_QUEUE: queue } as unknown as Bindings };
}

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
  for (const sql of [
    "CREATE TABLE leagues (id TEXT PRIMARY KEY, name TEXT, league_type TEXT, waiting INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE teams (id TEXT PRIMARY KEY, league_id TEXT, game_date TEXT, user_id TEXT)",
    "CREATE TABLE season_calendar (id TEXT PRIMARY KEY, league_id TEXT, scheduled_at TEXT, status TEXT, locked_at TEXT, season_number INTEGER)",
  ]) await db.prepare(sql).run();
  await db.batch([
    // Id schválně tak, aby U21 vyšla abecedně první (jako 2914ffa4 III. třída U21 na produ).
    db.prepare(`INSERT INTO leagues (id, name, league_type) VALUES
      ('a-u21', 'III. třída Prachatice U21', 'u21'),
      ('b-prachatice', 'Schwan liga', 'league'),
      ('c-cb', 'Okresní přebor ČB', NULL),
      ('d-praha-u21', 'Přebor Prahy U21', 'u21'),
      ('e-praha', 'Přebor Prahy', 'league')`),
    db.prepare(`INSERT INTO teams VALUES
      ('t1', 'a-u21', '2026-11-09T16:00:00Z', 'u1'),
      ('t2', 'b-prachatice', '2026-11-09T16:00:00Z', 'u2'),
      ('t3', 'c-cb', '2026-11-09T16:00:00Z', 'ai'),
      ('t4', 'd-praha-u21', '2026-11-09T16:00:00Z', 'u4'),
      ('t5', 'e-praha', '2026-11-09T16:00:00Z', 'u5')`),
  ]);
});

afterAll(async () => {
  await miniflare.dispose();
});

describe("zápasový tick do fronty", () => {
  const SENIORS = ["b-prachatice", "c-cb", "e-praha"];

  it("mužské soutěže jsou v seznamu první, U21 až za nimi", async () => {
    const due = await findLeaguesWithDueRound(db);
    expect(due.map((d) => [d.leagueId, d.isU21])).toEqual([
      ["b-prachatice", false], ["c-cb", false], ["e-praha", false], ["a-u21", true], ["d-praha-u21", true],
    ]);
  });

  it("v 17:00 jdou do fronty jen kola U21, hned a bez údržby", async () => {
    await setRounds([
      ["r-u21", "a-u21", "2026-11-09T16:00:00.000Z", "scheduled", null, 3],
      ["r-praha", "e-praha", "2026-11-09T17:00:00.000Z", "scheduled", null, 3],
    ]);
    const { sent, env } = collect();
    const res = await enqueueMatchTick(env, { scope: "u21" });
    expect(sent).toEqual([
      { kind: "league_round", leagueId: "a-u21", delay: undefined },
      { kind: "league_round", leagueId: "d-praha-u21", delay: undefined },
    ]);
    expect(res).toEqual({ rounds: 2, maintenance: 0, leagues: ["a-u21", "d-praha-u21"] });
  });

  it("v 18:00 jdou hned kola mužů a údržba o 15 minut později, dohraná U21 se znovu neřadí", async () => {
    await setRounds([
      ["r-u21", "a-u21", "2026-11-09T16:00:00.000Z", "simulated", null, 3],
      ["r-praha-u21", "d-praha-u21", "2026-11-09T16:00:00.000Z", "lineup_locked", new Date().toISOString(), 3],
      ["r-praha", "e-praha", "2026-11-09T17:00:00.000Z", "scheduled", null, 3],
    ]);
    const { sent, env } = collect();
    const res = await enqueueMatchTick(env, { scope: "all" });

    expect(sent.filter((m) => m.kind === "league_round")).toEqual(SENIORS.map((leagueId) => ({ kind: "league_round", leagueId, delay: undefined })));
    expect(res.rounds).toBe(3);

    const maintenance = sent.filter((m) => m.kind === "league_maintenance");
    expect(maintenance.length).toBeGreaterThan(0);
    expect(maintenance.every((m) => m.delay === MAINTENANCE_DELAY_SECONDS)).toBe(true);
    expect(MAINTENANCE_DELAY_SECONDS).toBe(900);
    // Údržba se do fronty dostane až po všech kolech.
    const lastRound = sent.map((m) => m.kind).lastIndexOf("league_round");
    expect(sent.findIndex((m) => m.kind === "league_maintenance")).toBeGreaterThan(lastRound);
  });

  it("U21, kterou v 17:00 nikdo nezamkl, se dohraje po áčkách o 8 minut později", async () => {
    await setRounds([
      ["r-u21", "a-u21", "2026-11-09T16:00:00.000Z", "scheduled", null, 3],
      ["r-praha-u21", "d-praha-u21", "2026-11-09T16:00:00.000Z", "simulated", null, 3],
    ]);
    const { sent, env } = collect();
    await enqueueMatchTick(env, { scope: "all" });
    expect(sent.filter((m) => m.kind === "league_round")).toEqual([
      ...SENIORS.map((leagueId) => ({ kind: "league_round", leagueId, delay: undefined })),
      { kind: "league_round", leagueId: "a-u21", delay: U21_ROUND_DELAY_SECONDS },
    ]);
    expect(U21_ROUND_DELAY_SECONDS).toBe(480);
  });

  it("ruční spuštění bez rozsahu hraje všechno jako v 18:00", async () => {
    await setRounds([["r-u21", "a-u21", "2026-11-09T16:00:00.000Z", "scheduled", null, 3]]);
    const { sent, env } = collect();
    await enqueueMatchTick(env);
    expect(sent.filter((m) => m.kind === "league_round").map((m) => m.leagueId)).toEqual([...SENIORS, "a-u21"]);
  });
});

/**
 * Druhý zápasový cron (:05) posílal celou dávku podruhé do instance s běžícími koly.
 * Teď řadí jen ligy, jejichž kolo zůstalo nezamčené, a pojistka dvacet minut po výkopu vrací
 * do fronty každé zaseklé kolo zvlášť (dřív dohrála v cronu jen jedno).
 */
describe("pojistný tick a zaseklá kola", () => {
  const stale = new Date(Date.now() - 20 * 60_000).toISOString();
  const fresh = new Date().toISOString();
  const rounds: RoundRow[] = [
    // Praha: první tick kolo nezařadil, pořád čeká. Loňské nezamčené kolo se nepočítá.
    ["c-praha", "e-praha", "2026-11-09T17:00:00.000Z", "scheduled", null, 3],
    ["c-cb-old", "c-cb", "2026-06-11T16:00:00.000Z", "scheduled", null, 1],
    ["c-cb", "c-cb", "2026-11-09T17:00:00.000Z", "lineup_locked", stale, 3],
    // Prachatice právě hrají (čerstvý puls), U21 má kolo až zítra.
    ["c-prachatice", "b-prachatice", "2026-11-09T17:00:00.000Z", "lineup_locked", fresh, 3],
    ["c-u21", "a-u21", "2026-11-10T16:00:00.000Z", "scheduled", null, 3],
  ];

  it("cron v :05 je pojistný, v :00 ne", () => {
    expect(isMatchTickRetry("5 15 * * *")).toBe(true);
    expect(isMatchTickRetry("5 17 * * *")).toBe(true);
    expect(isMatchTickRetry("5 16 * * *")).toBe(true);
    expect(isMatchTickRetry("0 17 * * *")).toBe(false);
    expect(isMatchTickRetry(undefined)).toBe(false);
  });

  it("pojistný tick zařadí jen ligu s nezamčeným dnešním kolem a žádnou údržbu", async () => {
    await setRounds(rounds);
    const { sent, env } = collect();
    const res = await enqueueMatchTick(env, { retryOnly: true });
    expect(sent).toEqual([{ kind: "league_round", leagueId: "e-praha", delay: undefined }]);
    expect(res).toMatchObject({ rounds: 1, maintenance: 0 });
  });

  it("v 17:05 zařadí jen nezamčenou U21, áčko téhož dne nechá na 18:00", async () => {
    await setRounds([...rounds.slice(0, 4), ["c-u21", "a-u21", "2026-11-09T16:00:00.000Z", "scheduled", null, 3]]);
    const { sent, env } = collect();
    await enqueueMatchTick(env, { retryOnly: true, scope: "u21" });
    expect(sent).toEqual([{ kind: "league_round", leagueId: "a-u21", delay: undefined }]);
  });

  it("pojistka vrátí do fronty každé kolo bez pulsu, běžící kolo nechá být", async () => {
    await setRounds(rounds);
    const { sent, env } = collect();
    expect(await enqueueStuckRounds(env, 6)).toBe(1);
    expect(sent).toEqual([{ kind: "league_round", leagueId: "c-cb", delay: undefined }]);
  });
});
