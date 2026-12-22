import { describe, expect, it } from "vitest";
import { ENTRY_FEE } from "./calendar";
import { TEAMS } from "./format";
import { placeAfter, PLACES, PRIZES, prizeMoney } from "./prizes";

describe("odměny turnaje", () => {
  it("částky sedí s letákem golden-carp-flyer.webp; když se změní, musí se překreslit", () => {
    expect(prizeMoney(ENTRY_FEE).total).toBe(300_000);
    expect(PRIZES.winner.prize).toBe(70_000);
    expect(Math.min(...Object.values(PRIZES).map((p) => p.prize))).toBe(2_000);
  });

  it("odměnu má každý účastník a žádná není nižší než startovné", () => {
    expect(PLACES.reduce((sum, p) => sum + p.clubs, 0)).toBe(TEAMS);
    expect(PLACES.map((p) => p.place).sort()).toEqual(Object.keys(PRIZES).sort());
    for (const p of Object.values(PRIZES)) expect(p.prize).toBeGreaterThanOrEqual(ENTRY_FEE);
  });

  it("rozdá se mnohem víc, než se vybere, a vítěz neshrábne většinu", () => {
    const { total, sponsor } = prizeMoney(ENTRY_FEE);
    expect(total).toBe(sponsor + TEAMS * ENTRY_FEE);
    expect(total).toBeGreaterThan(3 * TEAMS * ENTRY_FEE);
    expect(PRIZES.winner.prize / total).toBeLessThan(0.35);
  });

  it("kdo skončí a kdo hraje dál", () => {
    expect(placeAfter({ bracket: "group", stage: "group" }, false)).toBeNull();
    expect(placeAfter({ bracket: "carp", stage: "sf" }, false)).toBeNull();
    expect(placeAfter({ bracket: "salad", stage: "sf" }, false)).toBeNull();
    expect([true, false].map((won) => placeAfter({ bracket: "carp", stage: "scale" }, won))).toEqual([null, null]);
    expect([true, false].map((won) => placeAfter({ bracket: "salad", stage: "third" }, won))).toEqual(["salad_third", "salad_fourth"]);
    expect(placeAfter({ bracket: "salad", stage: "qf" }, true)).toBeNull();
    expect(placeAfter({ bracket: "carp", stage: "r16" }, false)).toBe("r16");
    expect(placeAfter({ bracket: "salad", stage: "r16" }, false)).toBe("salad_r16");
    expect([true, false].map((won) => placeAfter({ bracket: "carp", stage: "third" }, won))).toEqual(["third", "fourth"]);
    expect([true, false].map((won) => placeAfter({ bracket: "salad", stage: "final" }, won))).toEqual(["salad_winner", "salad_final"]);
  });
});
