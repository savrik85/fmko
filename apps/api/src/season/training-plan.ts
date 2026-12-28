/**
 * Tréninkový plán klubu z databáze: ve které dny se trénuje, co a jak tvrdě. Jediné místo, kde se
 * čtou sloupce `teams.training_*`; z něj vychází noční trénink, placení i rozpis U21 (u21-training.ts).
 */
import { logger } from "../lib/logger";
import { isTrainingType, storedTrainingType, teamTrainingType, trainingWeekdays, type TrainingIntensity, type TrainingType } from "./training";

const VALID_INTENSITIES = new Set(["light", "normal", "hard"]);

export interface TrainingDaySetting { type: string; intensity: TrainingIntensity }

/** Sloupce tréninku z tabulky `teams`. */
export interface TrainingSettings {
  user_id: string;
  training_type: string | null;
  training_approach: string | null;
  training_sessions: number | null;
  training_days: string | null;
  training_plan: string | null;
}

/** Jeden trénink v týdnu, 0 = neděle. `length` má jen zkrácený trénink U21: díl běžné délky. */
export interface TrainingSession { weekday: number; type: TrainingType; intensity: TrainingIntensity; length?: number }

/** Pořadí dne v kalendářním týdnu, 0 = pondělí. */
export const weekOrder = (weekday: number): number => (weekday + 6) % 7;

/**
 * Týdenní plán tréninku: den v týdnu (0 = neděle) → typ a intenzita.
 * Přijímá dva tvary:
 *   {"1":"conditioning"}                              — starší plány bez intenzity
 *   {"1":{"type":"conditioning","intensity":"hard"}}  — s intenzitou
 * Vrací null, když plán není nastavený nebo je poškozený — volající pak použije jednotný
 * training_type (původní chování).
 */
export function parseTrainingPlan(raw: string | null, teamId?: string): Record<number, TrainingDaySetting> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const plan: Record<number, TrainingDaySetting> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const day = Number(k);
      if (!Number.isInteger(day) || day < 0 || day > 6) continue;

      if (isTrainingType(v)) {
        plan[day] = { type: v, intensity: "normal" };
      } else if (v && typeof v === "object" && !Array.isArray(v)) {
        const t = (v as Record<string, unknown>).type;
        const i = (v as Record<string, unknown>).intensity;
        if (isTrainingType(t)) {
          plan[day] = { type: t, intensity: (typeof i === "string" && VALID_INTENSITIES.has(i) ? i : "normal") as TrainingIntensity };
        }
      }
    }
    return Object.keys(plan).length > 0 ? plan : null;
  } catch (e) {
    logger.warn({ module: "daily-tick", teamId }, "parse training_plan", e);
    return null;
  }
}

/** Tréninky klubu v týdnu, od pondělí. Lidský klub bez druhu a plánu netrénuje. */
export function plannedSessions(settings: TrainingSettings, teamId?: string): TrainingSession[] {
  const plan = parseTrainingPlan(settings.training_plan, teamId);
  const teamType = teamTrainingType(settings.training_type, settings.user_id);
  const known = storedTrainingType(teamType);
  if (teamType && teamType !== known) logger.warn({ module: "daily-tick", teamId }, `neznámý typ tréninku ${teamType}, trénuje se kondice`);
  return [...new Set(trainingWeekdays(settings, plan))]
    .sort((a, b) => weekOrder(a) - weekOrder(b))
    .flatMap((weekday) => {
      const type = storedTrainingType(plan?.[weekday]?.type) ?? known;
      return type ? [{ weekday, type, intensity: plan?.[weekday]?.intensity ?? "normal" }] : [];
    });
}

/**
 * Čím nastavením se řídí U21: celým nastavením áčka. Vlastní řádek U21 platí, jen když áčko nemá
 * druh, dny ani plán. Po sloupcích se to míchat nesmí, vyšel by druh od jednoho a dny od druhého.
 */
export function u21Settings(club: TrainingSettings, own: TrainingSettings): TrainingSettings {
  return club.training_type || club.training_days || club.training_plan ? club : own;
}
