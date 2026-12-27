/** Licence rozhodčích: podmínky, kdo smí kam a že zápas nikdy nezůstane bez sudího. */
import { describe, expect, it } from "vitest";
import { createRng } from "../generators/rng";
import { pickRefereesForRound, type DelegationState } from "./delegation";
import { eligibleReferees, licenceFor, nextLicence, requiredLicence } from "./licences";
import { seedFromString } from "../lib/seed";
import { refereeBySeed } from "./load";
import type { RefereeRow } from "./referee-generator";

const referee = (id: string, licence: string | null, experience = 50) => ({ id, licence, experience }) as RefereeRow;
const state = (over: Partial<DelegationState> = {}): DelegationState => ({
  assignedCount: {}, lastWeekOf: {}, lastRefOfTeam: {}, busyToday: new Set(), currentWeek: 5, ...over,
});
const matches = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, homeTeamId: `h${i}`, awayTeamId: `a${i}` }));

describe("podmínky licencí", () => {
  it("hranice jsou 45 a 70", () => {
    expect([0, 44, 45, 69, 70, 100].map(licenceFor)).toEqual(["C", "C", "B", "B", "A", "A"]);
  });

  it("přebor chce A, III. a IV. třída B, U21 čehokoli C", () => {
    expect(requiredLicence({ level: "okresni_prebor", league_type: "senior" })).toBe("A");
    expect(requiredLicence({ level: "okresni_soutez", league_type: "senior" })).toBe("B");
    expect(requiredLicence({ level: "iv_trida", league_type: "senior" })).toBe("B");
    expect(requiredLicence({ level: "okresni_prebor", league_type: "u21" })).toBe("C");
  });

  it("vyšší licenci nabídne jen tomu, kdo na ni má", () => {
    expect(nextLicence({ licence: "C", experience: 72 })).toBe("A");
    expect(nextLicence({ licence: "B", experience: 69 })).toBeNull();
    expect(nextLicence({ licence: "A", experience: 20 })).toBeNull();
    expect(nextLicence({ licence: null, experience: 90 })).toBeNull();
  });
});

describe("kdo smí zápas pískat", () => {
  const pool = [referee("a", "A"), referee("b", "B"), referee("c", "C")];
  const ids = (rows: RefereeRow[]) => rows.map((r) => r.id);

  it("vyšší licence smí i níž, nižší výš ne", () => {
    expect(ids(eligibleReferees(pool, "A"))).toEqual(["a"]);
    expect(ids(eligibleReferees(pool, "B"))).toEqual(["a", "b"]);
    expect(ids(eligibleReferees(pool, "C"))).toEqual(["a", "b", "c"]);
  });

  it("když nikdo s licencí není, sáhne o stupeň níž", () => {
    expect(ids(eligibleReferees([pool[1], pool[2]], "A"))).toEqual(["b"]);
    expect(ids(eligibleReferees([pool[2]], "A"))).toEqual(["c"]);
    expect(eligibleReferees([], "A")).toEqual([]);
  });

  it("okres bez licencí nic nefiltruje", () => {
    const plain = [referee("x", null, 90), referee("y", null, 10)];
    expect(eligibleReferees(plain, "A")).toBe(plain);
  });

  it("nováček bez zapsané licence se v okrese s licencemi bere podle zkušenosti", () => {
    expect(ids(eligibleReferees([pool[0], referee("new", null, 20)], "B"))).toEqual(["a"]);
  });
});

describe("delegace podle licence", () => {
  const pool = [
    ...Array.from({ length: 8 }, (_, i) => referee(`a${i}`, "A", 80)),
    ...Array.from({ length: 8 }, (_, i) => referee(`b${i}`, "B", 55)),
    ...Array.from({ length: 4 }, (_, i) => referee(`c${i}`, "C", 30)),
  ];

  it("přebor dostane jen sudí s licencí A, i když jsou vytíženější", () => {
    const busy = Object.fromEntries(pool.slice(0, 8).map((r) => [r.id, 9]));
    const picks = pickRefereesForRound(createRng(1), pool, matches(7), state({ assignedCount: busy }), "A");
    expect(picks).toHaveLength(7);
    expect(picks.every((p) => p.refereeId.startsWith("a"))).toBe(true);
    expect(new Set(picks.map((p) => p.refereeId)).size).toBe(7);
  });

  it("když mají všichni s A zápas, jde odpočatý sudí s B, ne unavený s A", () => {
    const busyToday = new Set(pool.slice(0, 8).map((r) => r.id));
    const picks = pickRefereesForRound(createRng(1), pool, matches(3), state({ busyToday }), "A");
    expect(picks.every((p) => p.refereeId.startsWith("b"))).toBe(true);
  });

  it("víc zápasů než sudích: nikdo nezůstane bez rozhodčího", () => {
    const picks = pickRefereesForRound(createRng(1), pool, matches(25), state(), "A");
    expect(picks).toHaveLength(25);
    expect(picks.every((p) => p.refereeId)).toBe(true);
  });

  it("bez licencí v okrese je los do puntíku stejný jako bez požadavku", () => {
    const plain = pool.map((r) => ({ ...r, licence: null }));
    expect(pickRefereesForRound(createRng(7), plain, matches(7), state(), "A"))
      .toEqual(pickRefereesForRound(createRng(7), plain, matches(7), state()));
  });
});

describe("pohár a turnaj", () => {
  it("licenci C přeskočí a povýšení jednoho sudího ostatní zápasy nezamíchá", () => {
    const before = [referee("a", "A"), referee("c", "C"), referee("b", "B"), referee("a2", "A")];
    const after = before.map((r) => (r.id === "c" ? { ...r, licence: "B" } : r));
    const keys = Array.from({ length: 200 }, (_, i) => `cup-${i}`);
    const picks = keys.map((k) => refereeBySeed(before, k).id);
    expect(picks).not.toContain("c");
    keys.forEach((k, i) => {
      const now = refereeBySeed(after, k).id;
      if (now !== "c") expect(now).toBe(picks[i]);
    });
  });

  it("sudí s trestem na U21 nepíská ani pohár, ostatní zápasy zůstanou, jak byly", () => {
    const pool = [referee("a", "A"), referee("b", "B"), referee("a2", "A")];
    const keys = Array.from({ length: 200 }, (_, i) => `cup-${i}`);
    const before = keys.map((k) => refereeBySeed(pool, k).id);
    expect(before).toContain("b");
    keys.forEach((k, i) => {
      const now = refereeBySeed(pool, k, new Set(["b"])).id;
      expect(now).not.toBe("b");
      if (before[i] !== "b") expect(now).toBe(before[i]);
    });
  });

  it("bez licencí vybírá přesně jako dřív", () => {
    const plain = ["x", "y", "z"].map((id) => referee(id, null));
    for (const key of ["cup-1", "cup-2", "cup-3"]) expect(refereeBySeed(plain, key)).toBe(plain[seedFromString(key) % 3]);
  });
});
