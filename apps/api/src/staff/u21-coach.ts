/** Trenér U21: kdo to je a co se bude v týdnu trénovat. Kolikrát a jak tvrdě, určuje dál klub. */
import { createRng } from "../generators/rng";
import { weekdayOf } from "../lib/game-time";
import { seedFromString } from "../lib/seed";
import { TRAINING_CONDITION_DRAIN, isTrainingType, type TrainingType } from "../season/training";
import { trainingGains } from "../season/training-gain";
import { weekOrder } from "../season/training-plan";
import { TRAINED_SKILLS_COLUMNS, trainedSkills } from "../season/training-skills";
import type { U21Session, U21TrainingWeek } from "../season/u21-training";
import { rowEffectiveness, type StaffEffectRow } from "./staff-effects";
import { STAFF_ROLE_SQL } from "./staff-role";

/** O kolik se v užitku tréninku splete nejslabší trenér (0,6 = až o 60 % na obě strany). Nejsilnější vůbec. */
const MAX_ESTIMATE_ERROR = 0.6;
const MAX_STRENGTH = 20;
/** Jak ostře se dává přednost užitečnějšímu druhu: na čtvrtou vyjde u čtyř tréninků 2 a 2, ne všechno na jeden. */
const PREFERENCE = 4;

const TYPES = Object.keys(TRAINING_CONDITION_DRAIN) as TrainingType[];
const LOWEST_DRAIN = Math.min(...Object.values(TRAINING_CONDITION_DRAIN));
/** Na den před zápasem jen to, co nejmíň unaví. */
const EASY_TYPES = TYPES.filter((type) => TRAINING_CONDITION_DRAIN[type] === LOWEST_DRAIN);

export interface CoachTypesInput {
  sessions: readonly U21Session[];
  /** Dny v týdnu, kdy U21 hraje (0 = neděle). Liga hraje každý týden stejně, neděle je tak den před pondělím. */
  matchWeekdays: ReadonlySet<number>;
  /** Co kterému kádru dá jeden trénink (season/training-gain.ts). */
  gains: Record<TrainingType, number>;
  /** Síla trenéra 0 až 20. */
  strength: number;
  seed: string;
}

/**
 * Druh tréninku pro každý tréninkový den. Tréninky se dělí poměrně podle užitku (D'Hondt): nejvíc jich
 * dostane nejužitečnější druh, ale ne všechny. Slabý trenér se v užitku plete.
 */
export function coachTypes({ sessions, matchWeekdays, gains, strength, seed }: CoachTypesInput): Record<number, TrainingType> {
  const rng = createRng(seedFromString(seed));
  const error = MAX_ESTIMATE_ERROR * (1 - Math.max(0, Math.min(MAX_STRENGTH, strength)) / MAX_STRENGTH);
  const votes = new Map(TYPES.map((type) => [type, (gains[type] * (1 + error * (rng.random() * 2 - 1))) ** PREFERENCE]));
  const given = new Map(TYPES.map((type) => [type, 0]));
  const pick = (choices: readonly TrainingType[]): TrainingType => {
    const claim = (type: TrainingType) => votes.get(type)! / (given.get(type)! + 1);
    const best = choices.reduce((a, b) => (claim(b) > claim(a) || (claim(b) === claim(a) && given.get(b)! < given.get(a)!) ? b : a));
    given.set(best, given.get(best)! + 1);
    return best;
  };
  const beforeMatch = (s: U21Session) => matchWeekdays.has((s.weekday + 1) % 7);
  // Dny před zápasem mají z čeho vybírat míň, proto jdou první a ostatní se srovnají podle nich.
  return Object.fromEntries([
    ...sessions.filter(beforeMatch).map((s) => [s.weekday, pick(EASY_TYPES)] as const),
    ...sessions.filter((s) => !beforeMatch(s)).map((s) => [s.weekday, pick(TYPES)] as const),
  ]);
}

export interface U21Coach {
  staffId: string;
  clubId: string;
  /** Klub vede člověk. Trenér AI klubu pracuje stejně, jen nikomu nepíše. */
  human: boolean;
  /** Síla v roli 0 až 20. */
  strength: number;
}

/** Trenér tohohle týmu U21, nebo null. */
export async function loadU21Coach(db: D1Database, u21TeamId: string): Promise<U21Coach | null> {
  const row = await db.prepare(
    `SELECT s.*, club.user_id FROM teams t JOIN teams club ON club.id = t.parent_team_id
       JOIN staff_members s ON s.team_id = club.id AND ${STAFF_ROLE_SQL} = 'u21_coach'
      WHERE t.id = ? ORDER BY s.hired_at, s.id LIMIT 1`,
  ).bind(u21TeamId).first<StaffEffectRow & { id: string; team_id: string; user_id: string }>();
  return row && { staffId: row.id, clubId: row.team_id, human: row.user_id !== "ai", strength: rowEffectiveness(row, "u21_coach") };
}

/** Týmy U21, které trenéra mají. */
export async function loadCoachedU21Teams(db: D1Database): Promise<Set<string>> {
  const rows = await db.prepare(
    `SELECT t.id FROM staff_members s JOIN teams t ON t.parent_team_id = s.team_id AND t.team_type = 'u21' WHERE ${STAFF_ROLE_SQL} = 'u21_coach'`,
  ).all<{ id: string }>();
  return new Set(rows.results.map((r) => r.id));
}

/** Co si tenhle trenér na týden uložil. Rozvrh předchůdce pro něj neplatí. */
async function loadFocus(db: D1Database, u21TeamId: string, monday: string, staffId: string): Promise<Record<string, TrainingType>> {
  const row = await db.prepare("SELECT focus FROM u21_coach_weeks WHERE team_id = ? AND week_start = ? AND staff_id = ?")
    .bind(u21TeamId, monday, staffId).first<{ focus: string }>();
  return row ? Object.fromEntries(Object.entries(JSON.parse(row.focus) as Record<string, unknown>).filter((e): e is [string, TrainingType] => isTrainingType(e[1]))) : {};
}

/**
 * Tréninky týdne s druhy od trenéra, `day` je den z toho týdne. Co jednou vybral, platí do neděle, a co
 * během týdne přibude, vybere hned. Dny před `day`, které v rozvrhu nemá, proběhly ještě podle klubu.
 */
export async function coachedSessions(db: D1Database, u21TeamId: string, coach: U21Coach, week: U21TrainingWeek, day: string): Promise<U21Session[]> {
  const focus = await loadFocus(db, u21TeamId, week.monday, coach.staffId);
  const open = week.sessions.filter((s) => !focus[s.weekday] && weekOrder(s.weekday) >= weekOrder(weekdayOf(day)));
  if (open.length > 0) {
    const squad = await db.prepare(`SELECT ${TRAINED_SKILLS_COLUMNS} FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')`)
      .bind(u21TeamId).all<Record<string, unknown>>();
    const types = coachTypes({
      sessions: week.sessions, matchWeekdays: week.matchWeekdays, gains: trainingGains(squad.results.map(trainedSkills)),
      strength: coach.strength, seed: `${u21TeamId}|${week.monday}|${coach.staffId}`,
    });
    for (const s of open) focus[s.weekday] = types[s.weekday];
  }
  return week.sessions.map((s) => ({ ...s, type: focus[s.weekday] ?? s.type }));
}
