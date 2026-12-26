import { describe, expect, it } from "vitest";
import { classifyTrainingAbsence, type TrainingAbsenceCategory } from "../fines/classify";
import {
  BOOTS_REASONS, CELEBRITY_REASONS, COMMON_REASONS, COMMUTE_REASONS, FAMILY_REASONS, HEALTH_REASONS, HOBBY_REASONS,
  PUB_REASONS, SLACKING_REASONS, WORK_REASONS, reasonFits, type TrainingReason,
} from "./training-texts";

const category = (r: TrainingReason) => classifyTrainingAbsence({ reason: r.text });
const all = [...COMMON_REASONS, ...COMMUTE_REASONS, ...CELEBRITY_REASONS];

describe("důvody absence na tréninku", () => {
  it("sazebník pokut pozná hospodu, flákání i kopačky a práci s rodinou nepokutuje", () => {
    const expected: Array<[readonly TrainingReason[], TrainingAbsenceCategory]> = [
      [PUB_REASONS, "pub"], [SLACKING_REASONS, "slacking"], [BOOTS_REASONS, "boots"],
      [WORK_REASONS, "excused"], [FAMILY_REASONS, "excused"], [HEALTH_REASONS, "excused"],
      [HOBBY_REASONS, "excused"], [COMMUTE_REASONS, "excused"],
    ];
    for (const [pool, cat] of expected) for (const r of pool) expect(category(r), r.text).toBe(cat);
  });

  it("hospoda a flákání zůstávají menšinou, ať pokuty nesypou víc než dřív", () => {
    for (const temperature of [-3, 10, 25]) {
      const fits = COMMON_REASONS.filter((r) => reasonFits(r, { temperature }, { adult: true, hasJob: true }));
      for (const cat of ["pub", "slacking"] as const) {
        const share = fits.filter((r) => category(r) === cat).length / fits.length;
        expect(share, `${cat} při ${temperature} °C`).toBeGreaterThan(0.08);
        expect(share, `${cat} při ${temperature} °C`).toBeLessThan(0.14);
      }
    }
  });

  it("každý má z čeho vybírat za každého počasí", () => {
    for (const adult of [true, false]) for (const hasJob of [true, false]) for (const district of ["Praha", "Strakonice"]) {
      const count = (pool: readonly TrainingReason[]) =>
        pool.filter((r) => reasonFits(r, { weather: "cloudy", temperature: 10, district }, { adult, hasJob })).length;
      expect(count(COMMON_REASONS)).toBeGreaterThan(60);
      expect(count(COMMUTE_REASONS)).toBeGreaterThan(15);
      expect(count(CELEBRITY_REASONS)).toBeGreaterThan(20);
    }
  });

  it("v létě nesněží a v zimě se neseče tráva", () => {
    const who = { adult: true, hasJob: true };
    const texts = (weather: "snow" | "sunny", temperature: number) =>
      all.filter((r) => reasonFits(r, { weather, temperature }, who)).map((r) => r.text);
    expect(texts("sunny", 26).filter((t) => /sníh|sněh|závěj|namrz|zabija/i.test(t))).toEqual([]);
    expect(texts("snow", -4).filter((t) => /trávu|kombajn|bazén|seno|úpal/i.test(t))).toEqual([]);
  });

  it("bez duplicit, pomlček a tečky na konci", () => {
    const texts = all.map((r) => r.text);
    expect(texts.filter((t, i) => texts.indexOf(t) !== i)).toEqual([]);
    for (const t of texts) expect(t).not.toMatch(/[—–]|\.$/);
  });
});
