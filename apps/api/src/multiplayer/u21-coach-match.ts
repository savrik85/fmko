/** Trenér U21 v zápase: vybere taktiku podle soupeře a kádru a určí kapitána. Formaci a sestavu má trenér klubu. */
import { TACTIC_MODS, calcTacticEffectiveness } from "../engine/tactics";
import type { MatchPlayer, Tactic } from "../engine/types";
import { createRng, type Rng } from "../generators/rng";
import { seedFromString } from "../lib/seed";
import { MAX_STAFF_STRENGTH } from "../staff/staff-effects";
import { loadU21Coach } from "../staff/u21-coach";

/** Rozdíl průměrného hodnocení jedenáctek (naše minus soupeř), pro který jsou body v tabulce. */
const MEASURED_DIFFS = [-12, -5.5, 0, 5.5, 12] as const;

/**
 * Kolik bodů na zápas přidá taktika proti vyrovnané. Změřeno 28. 12. 2026 na kádrech U21,
 * 74 240 zápasů na taktiku. `fit` je, o kolik se body změní, když taktika kádru sedí o celou jedničku líp.
 */
const TACTIC_POINTS: Record<Tactic, { points: readonly number[]; fit: number }> = {
  balanced: { points: [0, 0, 0, 0, 0], fit: 0 },
  offensive: { points: [-0.04, -0.01, 0.04, 0.09, 0.09], fit: 0.02 },
  defensive: { points: [0.05, 0.02, -0.12, -0.25, -0.29], fit: -0.05 },
  long_ball: { points: [-0.02, -0.03, -0.02, -0.01, 0], fit: -0.04 },
  possession: { points: [0.04, 0.1, 0.14, 0.15, 0.12], fit: 0.14 },
  pressing: { points: [0.03, 0.03, 0.05, 0.06, 0.04], fit: 0.2 },
};

/** Jak taktiky kádrům v měření v průměru seděly (calcTacticEffectiveness). */
const MEASURED_FIT = 1.05;

/** Jak často trefí nejlepší taktiku trenér, který neumí nic. Nejsilnější ji trefí vždycky. */
const WORST_COACH_HIT_RATE = 0.4;

const TACTICS = Object.keys(TACTIC_MODS) as Tactic[];

/** Co taktika přinese v bodech na zápas proti vyrovnané. Mezi změřenými rozdíly přímkou, za krajními platí krajní. */
export function tacticValue(tactic: Tactic, diff: number, effectiveness: number): number {
  const { points, fit } = TACTIC_POINTS[tactic];
  const clamped = Math.max(MEASURED_DIFFS[0], Math.min(MEASURED_DIFFS[MEASURED_DIFFS.length - 1], diff));
  const from = Math.max(0, MEASURED_DIFFS.findIndex((d) => clamped <= d) - 1);
  const share = (clamped - MEASURED_DIFFS[from]) / (MEASURED_DIFFS[from + 1] - MEASURED_DIFFS[from]);
  return points[from] + (points[from + 1] - points[from]) * share + fit * (effectiveness - MEASURED_FIT);
}

export interface TacticChoiceInput {
  lineup: MatchPlayer[];
  formation: string;
  /** O kolik je naše jedenáctka v průměru lepší než soupeřova. */
  diff: number;
  /** Síla trenéra 0 až 20. */
  strength: number;
  rng: Rng;
}

export function chooseU21Tactic({ lineup, formation, diff, strength, rng }: TacticChoiceInput): Tactic {
  if (lineup.length === 0) return "balanced";
  const value = new Map(TACTICS.map((t) => [t, tacticValue(t, diff, calcTacticEffectiveness(lineup, t, formation))]));
  const best = TACTICS.reduce((a, b) => (value.get(b)! > value.get(a)! ? b : a));
  const hitRate = WORST_COACH_HIT_RATE + (1 - WORST_COACH_HIT_RATE) * (strength / MAX_STAFF_STRENGTH);
  return rng.random() < hitRate ? best : rng.pick(TACTICS.filter((t) => t !== best));
}

/** Kapitán je z jedenáctky ten s největší autoritou, při shodě starší. */
export function chooseU21Captain(lineup: readonly MatchPlayer[]): number | undefined {
  return [...lineup].sort((a, b) => b.leadership - a.leadership || (b.age ?? 0) - (a.age ?? 0))[0]?.id;
}

export interface U21CoachSide extends Pick<TacticChoiceInput, "lineup" | "formation" | "diff"> {
  teamId: string;
  calendarId: string;
  /** ID hráče v zápase → ID v databázi. */
  idMap: ReadonlyMap<number, string>;
}

/**
 * Co trenér U21 pro zápas vybral, rovnou zapsané do sestavy. Null = tým trenéra U21 nemá.
 * Stejný zápas dopadne stejně, i kdyby se po přerušení hrál znovu.
 */
export async function applyU21Coach(db: D1Database, side: U21CoachSide): Promise<{ tactic: Tactic; captainId?: number } | null> {
  const coach = await loadU21Coach(db, side.teamId);
  if (!coach) return null;
  const rng = createRng(seedFromString(`${side.calendarId}|${side.teamId}|${coach.staffId}`));
  const tactic = chooseU21Tactic({ ...side, strength: coach.strength, rng });
  const captainId = chooseU21Captain(side.lineup);
  await db.prepare("UPDATE lineups SET tactic = ?, captain_id = ? WHERE team_id = ? AND calendar_id = ?")
    .bind(tactic, captainId === undefined ? null : side.idMap.get(captainId) ?? null, side.teamId, side.calendarId).run();
  return { tactic, captainId };
}
