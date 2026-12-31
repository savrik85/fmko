/** Kdo hrál za výběr veteránů, učí v klubu mladé: kolik to dělá a u koho se to počítá. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { loadVeteranTeachers } from "./youth-training";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const cup = (id: string, season: number) => t.db.batch([
  t.db.prepare("INSERT INTO veteran_cups (id, season_number, status, voting_ends_at, nomination_ends_at, rounds) VALUES (?, ?, 'playing', '', '', 6)").bind(id, season),
  t.db.prepare("INSERT INTO veteran_squads (id, cup_id, league_id, name, group_no, strength) VALUES (?, ?, 'la', 'Liga la', 1, 50)").bind(`${id}-la`, id),
]);
const starts = (cupId: string, playerId: string, apps: number) => t.db.prepare(
  "INSERT INTO veteran_players (squad_id, player_id, team_id, position, place, apps) VALUES (?, ?, 'la-c1', 'DEF', 1, ?)",
).bind(`${cupId}-la`, playerId, apps).run();

beforeEach(async () => { await seedVeteranLeague(t.db, { id: "la" }); });

describe("veteráni učí mladé", () => {
  it("za každý start dvě procenta, dohromady nejvýš dvacet, a řekne, kdo učí", async () => {
    await cup("vet-s91", 91);
    expect(await loadVeteranTeachers(t.db, "la-c1")).toEqual({ pct: 0, names: [] });
    await starts("vet-s91", "la-c1-v2", 1);
    await starts("vet-s91", "la-c1-v3", 3);
    expect(await loadVeteranTeachers(t.db, "la-c1")).toEqual({ pct: 8, names: ["Karel Veteránla-c13", "Karel Veteránla-c12"] });
    await t.db.prepare("UPDATE veteran_players SET apps = 6").run();
    expect((await loadVeteranTeachers(t.db, "la-c1")).pct).toBe(20);
  });

  it("po přestupu učí v novém klubu a s novou sezónou to končí", async () => {
    await cup("vet-s90", 90);
    await starts("vet-s90", "la-c1-v3", 6);
    expect((await loadVeteranTeachers(t.db, "la-c1")).pct).toBe(0);
    await cup("vet-s91", 91);
    await starts("vet-s91", "la-c1-v2", 4);
    await t.db.prepare("UPDATE players SET team_id = 'la-c5' WHERE id = 'la-c1-v2'").run();
    expect((await loadVeteranTeachers(t.db, "la-c1")).pct).toBe(0);
    expect((await loadVeteranTeachers(t.db, "la-c5")).pct).toBe(8);
  });

  it("po zrušení a novém založení soutěže se starty hráče sečtou a jméno je tam jednou", async () => {
    await cup("vet-s91", 91);
    await starts("vet-s91", "la-c1-v2", 2);
    await t.db.prepare("UPDATE veteran_cups SET status = 'cancelled'").run();
    await cup("vet-s91-2", 91);
    await starts("vet-s91-2", "la-c1-v2", 1);
    expect(await loadVeteranTeachers(t.db, "la-c1")).toEqual({ pct: 6, names: ["Karel Veteránla-c12"] });
  });

  it("kdo byl jen nominovaný, neučí", async () => {
    await cup("vet-s91", 91);
    await starts("vet-s91", "la-c1-v2", 0);
    expect(await loadVeteranTeachers(t.db, "la-c1")).toEqual({ pct: 0, names: [] });
  });
});
