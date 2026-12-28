import { describe, expect, it } from "vitest";
import type { TrainingType } from "../season/training";
import type { U21Session } from "../season/u21-training";
import { coachTypes } from "./u21-coach";

const GAINS: Record<TrainingType, number> = { tactics: 0.21, match_practice: 0.19, technique: 0.14, conditioning: 0.13 };
const AVERAGE = 0.1675;
const NO_MATCH: ReadonlySet<number> = new Set();
const sessions = (...weekdays: number[]): U21Session[] => weekdays.map((weekday) => ({ weekday, type: "technique", intensity: "normal", movedFrom: null }));
const plan = (o: Partial<Parameters<typeof coachTypes>[0]> = {}) =>
  coachTypes({ sessions: sessions(1, 2, 3, 4), matchWeekdays: NO_MATCH, gains: GAINS, strength: 20, seed: "kluci", ...o });
const count = (types: Record<number, TrainingType>, type: TrainingType) => Object.values(types).filter((t) => t === type).length;
/** Průměrný zisk na trénink přes 500 různých týdnů. */
const averageGain = (strength: number) => {
  let total = 0;
  for (let i = 0; i < 500; i++) {
    const types = Object.values(plan({ strength, seed: `týden ${i}` }));
    total += types.reduce((sum, t) => sum + GAINS[t], 0) / types.length;
  }
  return total / 500;
};

describe("co trenér U21 vybere k tréninku", () => {
  it("nejužitečnější druh dostane nejvíc tréninků, ale ne všechny", () => {
    for (const days of [[1, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4, 5]]) {
      const types = plan({ sessions: sessions(...days) });
      expect(Object.keys(types).map(Number)).toEqual(days);
      for (const other of ["match_practice", "technique", "conditioning"] as const) {
        expect(count(types, "tactics"), `${days}: ${other}`).toBeGreaterThanOrEqual(count(types, other));
      }
      expect(new Set(Object.values(types)).size).toBeGreaterThanOrEqual(2);
    }
    expect(count(plan({ sessions: sessions(1, 3, 4) }), "tactics")).toBe(2);
    // U čtyř tréninků dva z nejužitečnějšího druhu a po jednom z dalších dvou.
    expect(Object.values(plan()).sort()).toEqual(["match_practice", "tactics", "tactics", "technique"]);
  });

  it("den před zápasem dá kondici nebo taktiku, i když by jiný druh dal víc", () => {
    const gains = { ...GAINS, tactics: 0.1, match_practice: 0.4 };
    for (const strength of [0, 10, 20]) {
      for (let i = 0; i < 100; i++) {
        const types = plan({ sessions: sessions(1, 3, 4), matchWeekdays: new Set([2, 5]), gains, strength, seed: `${i}` });
        expect(["conditioning", "tactics"]).toContain(types[1]);
        expect(["conditioning", "tactics"]).toContain(types[4]);
      }
    }
    expect(plan({ sessions: sessions(1, 3, 4), matchWeekdays: new Set([2, 5]), gains })[3]).toBe("match_practice");
  });

  it("neděle je den před pondělním zápasem", () => {
    const gains = { ...GAINS, match_practice: 0.9 };
    expect(["conditioning", "tactics"]).toContain(plan({ sessions: sessions(0), matchWeekdays: new Set([1, 4]), gains })[0]);
    expect(plan({ sessions: sessions(0), matchWeekdays: new Set([2, 5]), gains })[0]).toBe("match_practice");
  });

  it("slabý se plete, ale lepší než náhoda je; silný je vždycky lepší než slabší", () => {
    const [weak, middle, strong] = [0, 10, 20].map(averageGain);
    expect(weak).toBeGreaterThan(AVERAGE);
    expect(weak).toBeLessThan(0.21);
    expect(middle).toBeGreaterThan(weak);
    expect(strong).toBeGreaterThan(middle);
    expect(strong).toBeGreaterThan(AVERAGE * 1.1);
    // Nejslabší přidá proti náhodě nejvýš dvě třetiny toho, co nejsilnější.
    expect((weak - AVERAGE) / (strong - AVERAGE)).toBeLessThan(2 / 3);
  });

  it("stejný týden vybere vždycky stejně, slabý trenér v jiném týdnu jinak", () => {
    expect(plan({ strength: 3 })).toEqual(plan({ strength: 3 }));
    const weeks = new Set(Array.from({ length: 30 }, (_, i) => JSON.stringify(plan({ strength: 3, seed: `týden ${i}` }))));
    expect(weeks.size).toBeGreaterThan(3);
  });

  it("bez kluků, kterým by trénink něco dal, vybere taky a druhy střídá", () => {
    const nothing = { tactics: 0, match_practice: 0, technique: 0, conditioning: 0 };
    for (const strength of [0, 20]) {
      const types = plan({ gains: nothing, strength });
      expect(Object.keys(types).map(Number)).toEqual([1, 2, 3, 4]);
      expect(new Set(Object.values(types)).size).toBe(4);
    }
    expect(plan({ sessions: [] })).toEqual({});
  });
});
