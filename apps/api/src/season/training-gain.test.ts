import { describe, expect, it } from "vitest";
import { ratingWeightsFor } from "@okresni-masina/shared";
import { createRng } from "../generators/rng";
import { TRAINING_EFFECTS, simulateTraining, type TrainingPlayer, type TrainingType } from "./training";
import { trainingGains } from "./training-gain";

const TYPES = Object.keys(TRAINING_EFFECTS) as TrainingType[];
const RUNS = 4000;

const boy = (position: TrainingPlayer["position"], overrides: Partial<TrainingPlayer> = {}): TrainingPlayer => ({
  firstName: "Jan", lastName: "Mladý", age: 18, position, occupation: "Student", bodyType: "normal", avatarConfig: {},
  speed: 41, technique: 38, shooting: 33, passing: 44, heading: 47, defense: 52, goalkeeping: position === "GK" ? 46 : 5,
  stamina: 48, strength: 43, vision: 36, creativity: 30, setPieces: 28,
  injuryProneness: 20, discipline: 100, patriotism: 50, alcohol: 0, temper: 40, condition: 100, morale: 60,
  preferredFoot: "right", preferredSide: "center", leadership: 30, workRate: 50, aggression: 40, consistency: 50, clutch: 50,
  hiddenTalent: 20, skillCaps: {}, ...overrides,
} as unknown as TrainingPlayer);

/** O kolik hodnocení povyrostl v průměru za trénink, na který dorazil. */
function simulatedGain(player: TrainingPlayer, type: TrainingType): number {
  const weights = ratingWeightsFor(player.position);
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const rng = createRng(11);
  let [attended, points] = [0, 0];
  for (let i = 0; i < RUNS; i++) {
    const result = simulateTraining(rng, [{ ...player }], { sessionsPerWeek: 2, type, approach: "strict" });
    if (!result.attendance[0].attended) continue;
    attended++;
    for (const { attribute, change } of result.improvements) points += change * (weights[attribute] ?? 0) / total;
  }
  return points / attended;
}

describe("co dá kádru jeden trénink", () => {
  it.each([
    ["obránce", boy("DEF")],
    ["brankář", boy("GK", { age: 17, hiddenTalent: 40 })],
    ["útočník nad 50 body", boy("FWD", { age: 20, speed: 66, shooting: 71, technique: 63, hiddenTalent: 70 })],
    ["dospělý záložník", boy("MID", { age: 26 })],
  ])("%s: odhad sedí na skutečný trénink", (_name, player) => {
    const gains = trainingGains([player]);
    for (const type of TYPES) {
      const real = simulatedGain(player, type);
      expect(real, type).toBeGreaterThan(0.05);
      expect(Math.abs(gains[type] / real - 1), `${type}: odhad ${gains[type]}, skutečnost ${real}`).toBeLessThan(0.05);
    }
  });

  it("kdo je na stropu, tomu trénink nic nedá, a do průměru kádru se počítá", () => {
    const done = boy("DEF");
    done.skillCaps = Object.fromEntries(Object.values(TRAINING_EFFECTS).flat().map((a) => [a, (done as unknown as Record<string, number>)[a]]));
    expect(trainingGains([done])).toEqual({ conditioning: 0, technique: 0, tactics: 0, match_practice: 0 });
    const alone = trainingGains([boy("DEF")]);
    const half = trainingGains([boy("DEF"), done]);
    for (const type of TYPES) expect(half[type]).toBeCloseTo(alone[type] / 2, 10);
  });

  it("prázdný kádr má samé nuly", () => {
    expect(trainingGains([])).toEqual({ conditioning: 0, technique: 0, tactics: 0, match_practice: 0 });
  });
});
