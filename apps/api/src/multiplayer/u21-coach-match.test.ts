import { describe, expect, it } from "vitest";
import { TACTIC_MODS, calcTacticEffectiveness } from "../engine/tactics";
import { createPlayer, createTeam } from "../engine/test-helpers/lineup";
import type { Tactic } from "../engine/types";
import { createRng } from "../generators/rng";
import { chooseU21Captain, chooseU21Tactic, tacticValue } from "./u21-coach-match";

const TACTICS = Object.keys(TACTIC_MODS) as Tactic[];
const FORMATION = "4-4-2";
const { lineup } = createTeam(1, "Doma U21", 35);

/** Co opravdu přinese nejvíc bodů, spočítané z tabulky, ne z volby trenéra. */
const bestFor = (diff: number): Tactic =>
  TACTICS.reduce((a, b) => (value(b, diff) > value(a, diff) ? b : a));
const value = (tactic: Tactic, diff: number) => tacticValue(tactic, diff, calcTacticEffectiveness(lineup, tactic, FORMATION));

const choices = (strength: number, diff: number) =>
  Array.from({ length: 400 }, (_, seed) => chooseU21Tactic({ lineup, formation: FORMATION, diff, strength, rng: createRng(seed) }));
const hitRate = (strength: number, diff: number) => choices(strength, diff).filter((t) => t === bestFor(diff)).length / 400;

describe("co která taktika přinese", () => {
  it("bránit se vyplatí jen proti o hodně silnějšímu soupeři", () => {
    expect(tacticValue("defensive", -12, 1.05)).toBeGreaterThan(tacticValue("balanced", -12, 1.05));
    for (const diff of [0, 5.5, 12, 40]) {
      expect(tacticValue("defensive", diff, 1.05)).toBeLessThan(tacticValue("balanced", diff, 1.05));
    }
  });

  it("mezi změřenými rozdíly se počítá přímkou, za krajními platí krajní", () => {
    expect(tacticValue("offensive", 0, 1.05)).toBeCloseTo(0.04);
    expect(tacticValue("offensive", 2.75, 1.05)).toBeCloseTo(0.065);
    expect(tacticValue("possession", -8.75, 1.05)).toBeCloseTo(0.07);
    expect(tacticValue("defensive", 60, 1.05)).toBeCloseTo(-0.29);
    expect(tacticValue("defensive", -60, 1.05)).toBeCloseTo(0.05);
  });

  it("taktika, která kádru sedí, má větší cenu než ta, na kterou nemá hráče", () => {
    expect(tacticValue("pressing", 0, 1.15) - tacticValue("pressing", 0, 0.85)).toBeCloseTo(0.06);
    expect(tacticValue("balanced", 0, 1.15)).toBe(0);
  });
});

describe("volba taktiky", () => {
  it.each([-12, 0, 12])("nejsilnější trenér trefí nejlepší skoro vždycky, nejslabší zhruba dvakrát z pěti (rozdíl %i)", (diff) => {
    expect(hitRate(20, diff)).toBeGreaterThanOrEqual(0.95);
    expect(hitRate(0, diff)).toBeGreaterThanOrEqual(0.35);
    expect(hitRate(0, diff)).toBeLessThanOrEqual(0.5);
    expect(hitRate(10, diff)).toBeGreaterThan(hitRate(0, diff));
    expect(hitRate(10, diff)).toBeLessThan(hitRate(20, diff));
  });

  it("i nejslabší trenér je v průměru lepší než pořád vyrovnaná hra", () => {
    for (const diff of [-12, -5.5, 0, 5.5, 12]) {
      const average = choices(0, diff).reduce((sum, t) => sum + value(t, diff), 0) / 400;
      expect(average).toBeGreaterThan(0);
    }
  });

  it("bez hráčů zůstane vyrovnaná", () => {
    expect(chooseU21Tactic({ lineup: [], formation: FORMATION, diff: 0, strength: 20, rng: createRng(1) })).toBe("balanced");
  });
});

describe("kapitán", () => {
  const boy = (id: number, leadership: number, age: number) => ({ ...createPlayer(id, "MID"), leadership, age });

  it("je ten s největší autoritou, při shodě starší", () => {
    expect(chooseU21Captain([boy(1, 40, 20), boy(2, 70, 17), boy(3, 60, 21)])).toBe(2);
    expect(chooseU21Captain([boy(1, 70, 17), boy(2, 70, 19), boy(3, 60, 21)])).toBe(2);
  });

  it("bez hráčů není", () => {
    expect(chooseU21Captain([])).toBeUndefined();
  });
});
