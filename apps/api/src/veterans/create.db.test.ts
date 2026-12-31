/** Založení Ligy veteránů: které ligy hrají, skupiny, termíny a jediné oznámení. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, seedMatch, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { announceStart, createVeteranCup } from "./create";
import { activeCup, loadPool } from "./store";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const START = new Date("2027-02-08T09:00:00Z");
const count = async (sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;

describe("založení Ligy veteránů", () => {
  it("vezme jen ligy, které hrají, a rozdělí je podle síly", async () => {
    for (const [i, id] of ["la", "lb", "lc", "ld"].entries()) await seedVeteranLeague(t.db, { id, rating: 40 + i * 5 });
    await seedVeteranLeague(t.db, { id: "lz", rating: 80 });
    await t.db.prepare("UPDATE leagues SET waiting = 1 WHERE id = 'lz'").run();
    await seedVeteranLeague(t.db, { id: "ln", rating: 80, playing: false });

    const res = await createVeteranCup(t.db, 91, START);
    expect(res).toMatchObject({ created: true, squads: 4, rounds: 6 });
    const squads = (await t.db.prepare("SELECT league_id, name, group_no, strength FROM veteran_squads ORDER BY strength DESC").all<{ league_id: string; name: string; group_no: number }>()).results;
    expect(squads.map((s) => s.league_id)).toEqual(["ld", "lc", "lb", "la"]);
    expect(squads.every((s) => s.group_no === 1)).toBe(true);
    expect(squads[0].name).toBe("Stará garda Okres ld");
    expect(await count("SELECT COUNT(*) AS n FROM veteran_matches")).toBe(12);
  });

  it("podruhé v téže sezóně nic nezaloží", async () => {
    for (const id of ["la", "lb", "lc"]) await seedVeteranLeague(t.db, { id });
    await createVeteranCup(t.db, 91, START);
    expect((await createVeteranCup(t.db, 91, START)).created).toBe(false);
    expect(await count("SELECT COUNT(*) AS n FROM veteran_squads")).toBe(3);
    expect(await count("SELECT COUNT(*) AS n FROM veteran_matches")).toBe(6);
  });

  it("o začátku dá jednou vědět každému manažerovi hrající ligy, i tomu, kdo přišel před nominací", async () => {
    for (const id of ["la", "lb", "lc"]) await seedVeteranLeague(t.db, { id, humans: 2 });
    await seedClub(t.db, { id: "elsewhere", district: "Praha", players: 0 });
    await createVeteranCup(t.db, 91, START);
    const cup = (await activeCup(t.db))!;
    expect(await announceStart({ DB: t.db }, cup)).toBe(6);
    expect(await announceStart({ DB: t.db }, cup)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM messages")).toBe(6);
    expect(await count("SELECT COUNT(*) AS n FROM messages WHERE instr(body, 'výběr Stará garda Okres l') AND instr(body, 'Nominace vyjde v pondělí 15. 2. ve 20:00')")).toBe(6);
    expect(await count("SELECT COUNT(*) AS n FROM notifications WHERE team_id = 'la-c1'")).toBe(1);
    await t.db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u-new', 'u-new@test.invalid', 'x')").run();
    await t.db.prepare("UPDATE teams SET user_id = 'u-new' WHERE id = 'la-c9'").run();
    expect(await announceStart({ DB: t.db }, cup)).toBe(1);
  });

  it("pod tři ligy se nehraje", async () => {
    for (const id of ["la", "lb"]) await seedVeteranLeague(t.db, { id });
    expect(await createVeteranCup(t.db, 91, START)).toMatchObject({ created: false, squads: 0 });
    expect(await count("SELECT COUNT(*) AS n FROM veteran_cups")).toBe(0);
  });

  it("vynechá sobotu, kdy hraje některá liga nebo velké kolo poháru, malé kolo nevadí", async () => {
    for (const id of ["la", "lb", "lc"]) await seedVeteranLeague(t.db, { id });
    await seedMatch(t.db, { id: "extra", day: "2027-02-20", home: "la-c1", away: "la-c2", leagueId: "la" });
    await t.db.batch([
      t.db.prepare("INSERT INTO cup_competitions (id, season_number, name, status, current_round, total_rounds) VALUES ('cup', 91, 'Pohár', 'active', 1, 6)"),
      t.db.prepare("INSERT INTO cup_teams (id, cup_id, name, strength) VALUES ('ct1', 'cup', 'A', 50), ('ct2', 'cup', 'B', 50)"),
      t.db.prepare("INSERT INTO cup_matches (id, cup_id, round, bracket_pos, home_cup_team_id, away_cup_team_id, scheduled_at, status) VALUES ('cm1', 'cup', 1, 0, 'ct1', 'ct2', '2027-03-06T11:00:00.000Z', 'scheduled')"),
      t.db.prepare("INSERT INTO cup_matches (id, cup_id, round, bracket_pos, home_cup_team_id, away_cup_team_id, scheduled_at, status) VALUES ('cm2', 'cup', 3, 0, 'ct1', 'ct2', '2027-03-20T11:00:00.000Z', 'scheduled')"),
    ]);
    await createVeteranCup(t.db, 91, START);
    const days = (await t.db.prepare("SELECT DISTINCT substr(kickoff_at, 1, 10) AS day FROM veteran_matches ORDER BY day").all<{ day: string }>()).results.map((r) => r.day);
    // 20. 2. hraje liga, 6. 3. je 32 zápasů poháru; 20. 3. už jen osm.
    expect(days.slice(0, 3)).toEqual(["2027-02-27", "2027-03-13", "2027-03-20"]);
  });

  it("do výběru patří hráči od 33 let a brankáři, ne hostující ani U21", async () => {
    await seedVeteranLeague(t.db, { id: "la", clubs: 2 });
    await seedClub(t.db, { id: "young", leagueId: "la", players: 3 });
    await t.db.prepare("UPDATE players SET loan_from_team_id = 'young' WHERE id = 'la-c1-v1'").run();
    await t.db.prepare("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i1', 'la-c1-v2', 'la-c1', 'sval', 'x', 'lehke', 4, 4)").run();
    const pool = await loadPool(t.db, "la");
    expect(pool.some((p) => p.clubId === "young")).toBe(false);
    expect(pool.some((p) => p.playerId === "la-c1-v1")).toBe(false);
    expect(pool.find((p) => p.playerId === "la-c1-v2")?.available).toBe(false);
    expect(pool.find((p) => p.playerId === "la-c2-v2")).toMatchObject({ clubId: "la-c2", available: true, club: "Klub la-c2" });
  });
});
