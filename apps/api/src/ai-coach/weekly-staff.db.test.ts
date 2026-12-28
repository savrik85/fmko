/** Zaměstnanci v pondělní správě AI klubu: která místa má obsazená a koho na ta volná dostane nabídnutého. */
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { clearDistrictDb, createDistrictDb, seedCandidate, seedClub, seedU21Coach, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { loadWeeklyContext } from "./weekly";

let testDb: DistrictTestDb;
let db: D1Database;

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
}, 60_000);
afterAll(async () => { await testDb.dispose(); });
beforeEach(async () => {
  await clearDistrictDb(db);
  await seedClub(db, { id: "club", userId: "ai" });
});

/** Lidi na trhu od nejlepšího; pod trenéra bez licence jdou všichni. */
async function seedMarket(count: number): Promise<void> {
  for (let i = 0; i < count; i++) await seedCandidate(db, `free${i}`, { skill: Math.max(1, 9 - i) });
}

async function staffOffer() {
  const weekly = await loadWeeklyContext(db, "club");
  if (!weekly) throw new Error("klub se nenačetl");
  return { hired: weekly.staff.hiredRoles, roles: weekly.staff.candidates.map((c) => c.role), people: weekly.staff.candidates.map((c) => c.ref) };
}

it("klub s U21 dostane nabídnutého trenéra U21 a na každé místo někoho jiného", async () => {
  await seedU21Team(db, "club");
  await seedMarket(4);
  const offer = await staffOffer();
  expect(offer.roles).toEqual(expect.arrayContaining(["asistent", "trener_mladeze", "u21_coach", "trener_brankaru"]));
  expect(new Set(offer.people).size).toBe(offer.people.length);
});

it("trenér U21 se do nabídky vejde i klubu, který nemá vůbec nikoho", async () => {
  await seedU21Team(db, "club");
  await seedMarket(14);
  const offer = await staffOffer();
  expect(offer.roles).toHaveLength(10);
  expect(offer.roles).toContain("u21_coach");
});

it("klub, který trenéra U21 má, dalšího nehledá", async () => {
  await seedU21Team(db, "club");
  await seedU21Coach(db, "club", { skill: 9 });
  await seedMarket(14);
  const offer = await staffOffer();
  expect(offer.hired).toEqual(["u21_coach"]);
  expect(offer.roles).not.toContain("u21_coach");
});

it("klub bez U21 trenéra U21 v nabídce nemá a vedoucího mužstva nemá žádný AI klub", async () => {
  await seedMarket(14);
  const without = await staffOffer();
  expect(without.roles.length).toBeGreaterThan(5);
  expect(without.roles).not.toContain("u21_coach");
  await seedU21Team(db, "club");
  expect([...without.roles, ...(await staffOffer()).roles]).not.toContain("team_manager");
});
