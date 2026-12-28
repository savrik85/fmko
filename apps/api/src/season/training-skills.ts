/** Hráč z databáze očima tréninku: dovednosti, stropy růstu a talent. */
import { logger } from "../lib/logger";
import type { TrainingPlayer } from "./training";

export type TrainedSkills = Pick<TrainingPlayer,
  "age" | "position" | "hiddenTalent" | "skillCaps" | "speed" | "technique" | "shooting" | "passing" | "heading" | "defense"
  | "goalkeeping" | "stamina" | "strength"> & { vision?: number; creativity?: number; setPieces?: number };

/** Sloupce hráče, ze kterých se skládá. */
export const TRAINED_SKILLS_COLUMNS = "age, position, skills, physical, skills_max, hidden_talent";

/** Trénink nesmí dovednost přetáhnout přes potenciál hráče (skills_max = {dovednost: {current, maxPotential}}). */
function capsOf(row: Record<string, unknown>): Record<string, number> | undefined {
  if (!row.skills_max) return undefined;
  try {
    const potential = JSON.parse(row.skills_max as string) as Record<string, { maxPotential?: number } | null>;
    return Object.fromEntries(Object.entries(potential).flatMap(([attribute, v]) => (typeof v?.maxPotential === "number" ? [[attribute, v.maxPotential]] : [])));
  } catch (e) {
    logger.warn({ module: "training-skills" }, `nečitelný potenciál hráče ${String(row.id ?? "")}`, e);
    return undefined;
  }
}

export function trainedSkills(row: Record<string, unknown>): TrainedSkills {
  const skills = JSON.parse(row.skills as string);
  const physical = row.physical ? JSON.parse(row.physical as string) : {};
  return {
    age: row.age as number,
    position: row.position as TrainingPlayer["position"],
    hiddenTalent: (row.hidden_talent as number) ?? 0,
    skillCaps: capsOf(row),
    speed: skills.speed, technique: skills.technique, shooting: skills.shooting, passing: skills.passing,
    heading: skills.heading ?? 0, defense: skills.defense, goalkeeping: skills.goalkeeping ?? 0,
    vision: skills.vision ?? 30, creativity: skills.creativity ?? 30, setPieces: skills.setPieces ?? 30,
    stamina: physical.stamina ?? skills.stamina ?? skills.speed,
    strength: physical.strength ?? skills.strength ?? skills.defense,
  };
}
