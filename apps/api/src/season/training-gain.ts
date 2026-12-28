/**
 * Co dá kádru jeden trénink. Pravidla jsou stejná jako v simulateTraining, jen se místo losů počítá
 * očekávaná hodnota. Trenér U21 podle toho vybírá, co se bude trénovat (staff/u21-coach.ts).
 */
import { coachingTrainingMul, ratingWeightsFor, youthTrainingMul } from "@okresni-masina/shared";
import { YOUTH_TALENT_AGE } from "../skills/talent";
import {
  BASE_IMPROVE_CHANCE, KEEPER_GOALKEEPING_CHANCE, TRAINING_EFFECTS, ageGrowthMod, diminishingMod, trainedAttributes, trainingAttempts,
  type TrainingType,
} from "./training";
import type { TrainedSkills } from "./training-skills";

const TRAINING_TYPES = Object.keys(TRAINING_EFFECTS) as TrainingType[];
/** Běžný trenér. Na pořadí druhů skoro nezáleží, jestli je lepší nebo horší. */
const COACH_SKILL = 40;

/** Jak často na dovednost padne jeden pokus. */
function attributeShare(attribute: string, player: TrainedSkills, type: TrainingType, choices: number): number {
  if (player.position !== "GK" || type !== "match_practice") return 1 / choices;
  const elsewhere = (1 - KEEPER_GOALKEEPING_CHANCE) / choices;
  return attribute === "goalkeeping" ? KEEPER_GOALKEEPING_CHANCE + elsewhere : elsewhere;
}

function playerGain(player: TrainedSkills, type: TrainingType): number {
  const weights = ratingWeightsFor(player.position);
  const totalWeight = Object.values(weights).reduce((sum, w) => sum + w, 0);
  const attributes = trainedAttributes(type, player.position);
  const chance = BASE_IMPROVE_CHANCE * ageGrowthMod(player.age) * coachingTrainingMul(COACH_SKILL)
    * (player.age < YOUTH_TALENT_AGE ? youthTrainingMul(COACH_SKILL) : 1);
  return attributes.reduce((gain, attribute) => {
    const current = (player as unknown as Record<string, number>)[attribute] ?? 0;
    const room = Math.min(100, player.skillCaps?.[attribute] ?? 100) - current;
    if (room <= 0) return gain;
    const points = trainingAttempts(player) * attributeShare(attribute, player, type, attributes.length) * Math.min(1, chance * diminishingMod(current));
    return gain + Math.min(room, points) * (weights[attribute] ?? 0) / totalWeight;
  }, 0);
}

/** O kolik bodů hodnocení povyroste průměrný hráč kádru z jednoho normálního tréninku, podle druhu. */
export function trainingGains(squad: readonly TrainedSkills[]): Record<TrainingType, number> {
  return Object.fromEntries(TRAINING_TYPES.map((type) =>
    [type, squad.reduce((sum, player) => sum + playerGain(player, type), 0) / Math.max(1, squad.length)])) as Record<TrainingType, number>;
}
