import { describe, expect, it } from "vitest";
import { createRng } from "../generators/rng";
import { youthAttempts } from "../skills/talent";
import { loadPlayingTime, playingTimeFactor } from "./playing-time";
import { simulateTraining, type TrainingPlayer } from "./training";

describe("číslo růstu podle odehraných minut", () => {
  it.each([
    [720, 8, 1.2],
    [504, 8, 1.035],
    [0, 8, 0.65],
    [900, 8, 1.2],
    [0, 3, 0.65],
    [0, 2, 1],
    [180, 2, 1],
    [0, 0, 1],
  ])("%i vážených minut z %i zápasů dá %f", (minutes, matches, factor) => {
    expect(playingTimeFactor(minutes, matches)).toBeCloseTo(factor, 6);
  });

  it("když databáze selže, trénuje se jako bez čísla", async () => {
    const broken = {
      prepare: () => ({ bind: () => ({}) }),
      batch: async () => { throw new Error("D1_ERROR"); },
    } as unknown as D1Database;
    expect(await loadPlayingTime(broken, "club", "2027-01-14")).toEqual(new Map());
  });
});

/** Šikovný kluk u dobrého trenéra: šance zlepšit se mu vychází přes 100 %. */
const youngster = () => ({
  firstName: "Jan", lastName: "Novák", age: 17, position: "MID",
  speed: 20, technique: 20, shooting: 20, passing: 20, heading: 20, defense: 20,
  goalkeeping: 1, vision: 20, creativity: 20, setPieces: 20, stamina: 20, strength: 20,
  injuryProneness: 20, discipline: 95, patriotism: 80, alcohol: 0, temper: 20,
  occupation: "Student", bodyType: "normal", avatarConfig: {}, condition: 100, morale: 80,
  preferredFoot: "right", preferredSide: "center", leadership: 20, workRate: 60, aggression: 40,
  consistency: 50, clutch: 50, hiddenTalent: 0,
}) as unknown as TrainingPlayer;
const PLAN = { type: "technique", approach: "balanced", sessionsPerWeek: 3 } as const;
const GOOD_COACH = { coaching: 90, discipline: 90, youthDev: 90 };

/** Kolik bodů dovedností dá jeden odchozený trénink hráčům s těmihle čísly podle minut. */
const pointsPerTraining = (factors: Array<number | undefined>, plan: Parameters<typeof simulateTraining>[2]) => {
  const rng = createRng(2027);
  const trained = factors.map(() => 0), improved = factors.map(() => 0);
  for (let n = 0; n < 800; n++) {
    const result = simulateTraining(rng, factors.map(youngster), plan, undefined, 1.5, GOOD_COACH, { playingTimeMul: factors });
    for (const a of result.attendance) if (a.attended) trained[a.playerIndex]!++;
    for (const i of result.improvements) if (i.attribute !== "stamina" || i.change > 0) improved[i.playerIndex]! += i.change;
  }
  return improved.map((n, i) => n / trained[i]!);
};

describe("minuty v tréninku", () => {
  it("kdo hraje, má víc pokusů o zlepšení, i když je jeho šance přes 100 %", () => {
    const [plays, sits, unknown] = pointsPerTraining([1.2, 0.65, undefined], PLAN);
    expect(unknown).toBe(youthAttempts(0));
    expect(plays).toBeCloseTo(youthAttempts(0) * 1.2, 1);
    expect(sits).toBeCloseTo(youthAttempts(0) * 0.65, 1);
  });

  it("zkrácený trénink dá míň pokusů a minuty platí dál", () => {
    const [plays, unknown] = pointsPerTraining([1.2, undefined], { ...PLAN, length: 0.6 });
    expect(unknown).toBeCloseTo(youthAttempts(0) * 0.6, 1);
    expect(plays).toBeCloseTo(youthAttempts(0) * 1.2 * 0.6, 1);
  });

  it("bez čísla a s číslem 1 vyjde trénink úplně stejně jako dřív", () => {
    const run = (extras?: Parameters<typeof simulateTraining>[6]) =>
      simulateTraining(createRng(5), [youngster(), youngster()], PLAN, undefined, 1, GOOD_COACH, extras);
    expect(run({ playingTimeMul: [1, undefined] })).toEqual(run());
  });
});
