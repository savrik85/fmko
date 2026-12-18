/**
 * Historie staveb stadionu a vrácení omylem postavené tribuny nebo zázemí, nad skutečným schématem.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { upgradeStadiumFacility } from "../services/stadium";
import { BUILD_UNDO_HOURS, loadStadiumBuilds, revertStadiumBuild } from "./build-history";

let miniflare: Miniflare;
let db: D1Database;
const TEAM = "club";
const START_BUDGET = 500_000;

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const source = readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " ");
    await db.exec(source);
  }
  const village = await db.prepare("SELECT id FROM villages LIMIT 1").first<{ id: string }>();
  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-club', 'club@example.test', 'x')"),
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('season-3', 3, 'active')"),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, reputation, game_date) VALUES (?, 'u-club', ?, 'Jiskra', ?, 50, '2026-11-12T16:00:00.000Z')")
      .bind(TEAM, village!.id, START_BUDGET),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, reputation, game_date) VALUES ('other', 'ai', ?, 'Soupeř', 50000, 50, '2026-11-12T16:00:00.000Z')")
      .bind(village!.id),
    db.prepare("INSERT INTO stadiums (id, team_id) VALUES ('st-club', ?)").bind(TEAM),
  ]);
}, 180_000);

afterAll(async () => { await miniflare.dispose(); });

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM stadium_builds"),
    db.prepare("DELETE FROM stadium_extensions"),
    db.prepare("DELETE FROM stadium_damage"),
    db.prepare("DELETE FROM transactions"),
    db.prepare("DELETE FROM matches"),
    db.prepare("DELETE FROM club_events"),
    db.prepare(`UPDATE stadiums SET stand_main = 0, stand_opposite = 0, stand_goal_west = 0, stand_goal_east = 0, roof = 0, vip_box = 0,
      lighting = 0, showers = 0, fence = 0, security = 0, refreshments = 0, ultras_stand = 0, concession_mode = 'external' WHERE team_id = ?`).bind(TEAM),
    db.prepare("UPDATE teams SET budget = ? WHERE id = ?").bind(START_BUDGET, TEAM),
  ]);
});

const budget = async () => (await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(TEAM).first<{ budget: number }>())!.budget;
const levelOf = async (side: string) =>
  (await db.prepare(`SELECT ${side} AS level FROM stadiums WHERE team_id = ?`).bind(TEAM).first<{ level: number }>())!.level;
async function build(facility: string): Promise<number> {
  const res = await upgradeStadiumFacility(db, TEAM, facility, { ignoreProgressLocks: true });
  if (!res.ok) throw new Error(`stavba ${facility} neprošla: ${res.error}`);
  return res.cost;
}
const hoursLater = (h: number) => new Date(Date.now() + h * 3600_000);

describe("historie staveb", () => {
  it("stavba zapíše, co se postavilo, z jaké na jakou úroveň a za kolik", async () => {
    const first = await build("stand_main");
    const second = await build("stand_main");
    const builds = await loadStadiumBuilds(db, TEAM);
    expect(builds.map((b) => ({ label: b.label, from: b.fromLevel, to: b.toLevel, cost: b.cost }))).toEqual(
      expect.arrayContaining([
        { label: "Hlavní tribuna", from: 0, to: 1, cost: first },
        { label: "Hlavní tribuna", from: 1, to: 2, cost: second },
      ]),
    );
    expect(builds).toHaveLength(2);
  });

  it("starší stavby bez záznamu se dohledají z plateb ve financích", async () => {
    await db.prepare(
      "INSERT INTO transactions (id, team_id, type, amount, balance_after, description, game_date, created_at) VALUES ('t-old', ?, 'stadium_upgrade', -43700, 0, 'Vylepšení stadionu: Hlavní tribuna', '2026-10-10', '2026-10-10 12:00:00')",
    ).bind(TEAM).run();
    // Nejstarší platby nesly místo názvu klíč sloupce.
    await db.prepare(
      "INSERT INTO transactions (id, team_id, type, amount, balance_after, description, game_date, created_at) VALUES ('t-older', ?, 'stadium_upgrade', -95000, 0, 'Vylepšení stadionu: lighting', '2026-08-23', '2026-08-23 20:49:00')",
    ).bind(TEAM).run();
    const builds = await loadStadiumBuilds(db, TEAM);
    expect(builds).toEqual([
      expect.objectContaining({ label: "Hlavní tribuna", cost: 43700, toLevel: null, undo: null, builtAt: "2026-10-10T12:00:00Z" }),
      expect.objectContaining({ label: "Osvětlení", cost: 95000 }),
    ]);
  });
});

describe("vrácení omylem postavené tribuny", () => {
  it("do 48 hodin vrátí úroveň i celou částku, podruhé už ne", async () => {
    const cost = await build("stand_goal_west");
    expect(await budget()).toBe(START_BUDGET - cost);
    const [entry] = await loadStadiumBuilds(db, TEAM);
    expect(entry.undo).toMatchObject({ available: true, blockedReason: null });

    const res = await revertStadiumBuild(db, TEAM, entry.id);
    expect(res).toEqual({ ok: true, refund: cost, level: 0, label: "Tribuna za levou brankou" });
    expect(await levelOf("stand_goal_west")).toBe(0);
    expect(await levelOf("stands")).toBe(0);
    expect(await budget()).toBe(START_BUDGET);
    const refund = await db.prepare("SELECT amount, description FROM transactions WHERE type = 'stadium_refund'").first();
    expect(refund).toEqual({ amount: cost, description: "Vrácení stavby: Tribuna za levou brankou" });

    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409 });
    expect(await budget()).toBe(START_BUDGET);
    expect((await loadStadiumBuilds(db, TEAM))[0]).toMatchObject({ undo: null });
  });

  it("po 48 hodinách už vrátit nejde", async () => {
    await build("stand_main");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    const late = hoursLater(BUILD_UNDO_HOURS + 1);
    expect(await revertStadiumBuild(db, TEAM, entry.id, { now: late })).toMatchObject({ ok: false, status: 400 });
    expect((await loadStadiumBuilds(db, TEAM, { now: late }))[0].undo).toBeNull();
    expect(await levelOf("stand_main")).toBe(1);
  });

  it("vrátit jde jen poslední stavba na dané straně", async () => {
    await build("stand_main");
    await new Promise((r) => setTimeout(r, 1100));
    await build("stand_main");
    const builds = await loadStadiumBuilds(db, TEAM);
    const older = builds.find((b) => b.toLevel === 1)!;
    const newer = builds.find((b) => b.toLevel === 2)!;
    expect(older.undo).toMatchObject({ available: false });
    expect(await revertStadiumBuild(db, TEAM, older.id)).toMatchObject({ ok: false, status: 409 });
    expect(await revertStadiumBuild(db, TEAM, newer.id)).toMatchObject({ ok: true, level: 1 });
    // Po vrácení novější je na řadě ta starší.
    expect(await revertStadiumBuild(db, TEAM, older.id)).toMatchObject({ ok: true, level: 0 });
  });

  it("nevrátí tribunu, na které stojí zastřešení, přístavba, nebo je poškozená", async () => {
    await build("stand_main");
    const [entry] = await loadStadiumBuilds(db, TEAM);

    await db.prepare("UPDATE stadiums SET roof = 1 WHERE team_id = ?").bind(TEAM).run();
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("zastřešit") });
    await db.prepare("UPDATE stadiums SET roof = 0 WHERE team_id = ?").bind(TEAM).run();

    await db.prepare("INSERT INTO stadium_extensions (team_id, slot, kind, level) VALUES (?, 'ext_main', 'length', 1)").bind(TEAM).run();
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("přístavba") });
    await db.prepare("DELETE FROM stadium_extensions").run();

    await db.prepare(
      "INSERT INTO stadium_damage (id, team_id, facility, levels, repair_cost, popis, game_date) VALUES ('d1', ?, 'stand_main', 1, 1000, 'rozbité sedačky', '2026-11-12')",
    ).bind(TEAM).run();
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("poškozená") });
    expect(await levelOf("stand_main")).toBe(1);
  });

  it("po odehraném domácím zápase už vrátit nejde (kapacita by se půjčila zadarmo)", async () => {
    await build("stand_main");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    const soon = new Date(Date.now() + 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    // Venkovní zápas nevadí, domácí ano.
    await db.prepare("INSERT INTO matches (id, home_team_id, away_team_id, status, simulated_at) VALUES ('m-away', 'other', ?, 'simulated', ?)").bind(TEAM, soon).run();
    expect((await loadStadiumBuilds(db, TEAM))[0].undo).toMatchObject({ available: true });
    await db.prepare("INSERT INTO matches (id, home_team_id, away_team_id, status, simulated_at) VALUES ('m-home', ?, 'other', 'simulated', ?)").bind(TEAM, soon).run();
    expect((await loadStadiumBuilds(db, TEAM))[0].undo).toMatchObject({ available: false, blockedReason: expect.stringContaining("domácí zápas") });
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409 });
    expect(await levelOf("stand_main")).toBe(1);
  });

  it("i pohárový domácí zápas vrácení zavře: pozná se podle vybraného vstupného", async () => {
    await build("stand_main");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    await db.prepare(
      "INSERT INTO transactions (id, team_id, type, amount, balance_after, description, game_date, created_at) VALUES ('t-gate', ?, 'match_income', 9000, 0, 'Vstupné: 300 × 30 Kč', '2026-11-14', datetime('now', '+1 hour'))",
    ).bind(TEAM).run();
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("domácí zápas") });
    expect(await levelOf("stand_main")).toBe(1);
  });

  it("vrací se jen to, co se za stavbu opravdu strhlo", async () => {
    const cost = await build("stand_opposite");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    // Stržení při stavbě selhalo: platba chybí, není co vracet.
    await db.prepare("DELETE FROM transactions WHERE type = 'stadium_upgrade'").run();
    await db.prepare("UPDATE teams SET budget = ? WHERE id = ?").bind(START_BUDGET, TEAM).run();
    expect(cost).toBeGreaterThan(0);
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toEqual({ ok: true, refund: 0, level: 0, label: "Protější tribuna" });
    expect(await budget()).toBe(START_BUDGET);
  });

  it("cizí klub stavbu nevrátí", async () => {
    await build("stand_main");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    expect(await revertStadiumBuild(db, "someone-else", entry.id)).toMatchObject({ ok: false, status: 404 });
  });
});

/** Odehraný domácí zápas hodinu po stavbě. */
async function playHomeMatch(): Promise<void> {
  const soon = hoursLater(1).toISOString().replace(/\.\d{3}Z$/, "Z");
  await db.prepare("INSERT INTO matches (id, home_team_id, away_team_id, status, simulated_at) VALUES ('m-home', ?, 'other', 'simulated', ?)").bind(TEAM, soon).run();
}

describe("vrácení omylem postaveného zázemí", () => {
  it("osvětlení jde do 48 hodin vrátit i s penězi", async () => {
    const cost = await build("lighting");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    expect(entry.undo).toMatchObject({ available: true, blockedReason: null });
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toEqual({ ok: true, refund: cost, level: 0, label: "Osvětlení" });
    expect(await levelOf("lighting")).toBe(0);
    expect(await budget()).toBe(START_BUDGET);
    expect((await loadStadiumBuilds(db, TEAM))[0]).toMatchObject({ undo: null, revertedAt: expect.any(String) });
  });

  it("po 48 hodinách ani po domácím zápase už ne", async () => {
    await build("lighting");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    expect(await revertStadiumBuild(db, TEAM, entry.id, { now: hoursLater(BUILD_UNDO_HOURS + 1) })).toMatchObject({ ok: false, status: 400 });
    await playHomeMatch();
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("domácí zápas") });
    expect(await levelOf("lighting")).toBe(1);
  });

  it("stavět a vracet stejnou úroveň dokola nejde (sprchy pomáhají každý den)", async () => {
    await build("showers");
    const [first] = await loadStadiumBuilds(db, TEAM);
    expect(await revertStadiumBuild(db, TEAM, first.id)).toMatchObject({ ok: true });
    await build("showers");
    const again = (await loadStadiumBuilds(db, TEAM)).find((b) => !b.revertedAt)!;
    expect(again.undo).toMatchObject({ available: false, blockedReason: expect.stringContaining("jednou vracel") });
    expect(await revertStadiumBuild(db, TEAM, again.id)).toMatchObject({ ok: false, status: 409 });
    expect(await levelOf("showers")).toBe(1);
  });

  it("oplocení nejde vrátit, dokud na něm stojí pořadatelská služba", async () => {
    await build("fence");
    await build("security");
    const builds = await loadStadiumBuilds(db, TEAM);
    const fence = builds.find((b) => b.facility === "fence")!;
    const security = builds.find((b) => b.facility === "security")!;
    expect(await revertStadiumBuild(db, TEAM, fence.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("pořadatelská služba") });
    expect(await revertStadiumBuild(db, TEAM, security.id)).toMatchObject({ ok: true });
    expect(await revertStadiumBuild(db, TEAM, fence.id)).toMatchObject({ ok: true });
  });

  it("občerstvení nejde vrátit, dokud bufet běží ve vlastním provozu", async () => {
    await build("refreshments");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    await db.prepare("UPDATE stadiums SET concession_mode = 'self' WHERE team_id = ?").bind(TEAM).run();
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("vlastním provozu") });
    await db.prepare("UPDATE stadiums SET concession_mode = 'external' WHERE team_id = ?").bind(TEAM).run();
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: true });
  });

  it("stavbu, za kterou už zaplatil sponzor, hráč nevrátí", async () => {
    await build("lighting");
    const [entry] = await loadStadiumBuilds(db, TEAM);
    const sponsor = await db.prepare("SELECT id FROM district_sponsors LIMIT 1").first<{ id: number }>();
    await db.prepare(
      `INSERT INTO sponsor_contracts (id, team_id, sponsor_name, sponsor_type, monthly_amount, win_bonus, seasons_total, seasons_remaining)
       VALUES ('c-light', ?, 'Elektro Novák', 'shop', 1000, 0, 1, 1)`,
    ).bind(TEAM).run();
    const promise = (level: number, status: string) => db.prepare(
      `INSERT OR REPLACE INTO sponsor_promises (id, contract_id, team_id, sponsor_id, kind, params, value_share, status)
       VALUES ('p-light', 'c-light', ?, ?, 'stadium_upgrade', ?, 0.05, ?)`,
    ).bind(TEAM, sponsor!.id, JSON.stringify({ facility: "lighting", level }), status).run();
    await promise(1, "pending");
    expect((await loadStadiumBuilds(db, TEAM))[0].undo).toMatchObject({ available: true });
    await promise(1, "fulfilled");
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("sponzorovi") });
    await db.batch([
      db.prepare("DELETE FROM sponsor_promises WHERE id = 'p-light'"),
      db.prepare("DELETE FROM sponsor_contracts WHERE id = 'c-light'"),
    ]);
  });

  it("s vráceným sektorem zmizí i radost kotle, kterou ještě nikdo nevstřebal", async () => {
    const joy = async () => (await db.prepare("SELECT COUNT(*) AS n FROM club_events WHERE kind = 'vylepseni_kotle'").first<{ n: number }>())!.n;
    await build("ultras_stand");
    expect(await joy()).toBe(1);
    const [entry] = await loadStadiumBuilds(db, TEAM);
    expect(await revertStadiumBuild(db, TEAM, entry.id)).toMatchObject({ ok: true });
    expect(await joy()).toBe(0);
  });

  it("přístavbu ani dárek vrátit nejde", async () => {
    await db.batch([
      db.prepare("INSERT INTO stadium_builds (id, team_id, facility, label, from_level, to_level, cost) VALUES ('b-ext', ?, 'extension:ext_main', 'Přístavba', 0, 1, 9000)").bind(TEAM),
      db.prepare("INSERT INTO stadium_builds (id, team_id, facility, label, from_level, to_level, cost) VALUES ('b-gift', ?, 'toilets', 'Sociálky (dárek od Ježíška)', 0, 1, 0)").bind(TEAM),
    ]);
    for (const byAdmin of [false, true]) {
      expect((await loadStadiumBuilds(db, TEAM, { byAdmin })).map((b) => b.undo)).toEqual([null, null]);
      expect(await revertStadiumBuild(db, TEAM, "b-ext", { byAdmin })).toMatchObject({ ok: false, status: 400 });
      expect(await revertStadiumBuild(db, TEAM, "b-gift", { byAdmin })).toMatchObject({ ok: false, status: 400 });
    }
  });
});

describe("vrácení stavby správcem hry", () => {
  it("jde i po 48 hodinách a po domácím zápase, peníze se vrátí jednou", async () => {
    const cost = await build("lighting");
    await playHomeMatch();
    const late = hoursLater(BUILD_UNDO_HOURS * 10);
    const [forPlayer] = await loadStadiumBuilds(db, TEAM, { now: late });
    expect(forPlayer.undo).toBeNull();
    const [forAdmin] = await loadStadiumBuilds(db, TEAM, { now: late, byAdmin: true });
    expect(forAdmin.undo).toMatchObject({ available: true });

    const results = await Promise.all([1, 2].map(() => revertStadiumBuild(db, TEAM, forAdmin.id, { now: late, byAdmin: true })));
    expect(results.filter((r) => r.ok)).toEqual([{ ok: true, refund: cost, level: 0, label: "Osvětlení" }]);
    expect(await levelOf("lighting")).toBe(0);
    expect(await budget()).toBe(START_BUDGET);
  });

  it("návaznosti staveb platí i pro něj", async () => {
    await build("fence");
    await build("security");
    const fence = (await loadStadiumBuilds(db, TEAM, { byAdmin: true })).find((b) => b.facility === "fence")!;
    expect(fence.undo).toMatchObject({ available: false, blockedReason: expect.stringContaining("pořadatelská služba") });
    expect(await revertStadiumBuild(db, TEAM, fence.id, { byAdmin: true })).toMatchObject({ ok: false, status: 409 });
    expect(await levelOf("fence")).toBe(1);
  });
});
