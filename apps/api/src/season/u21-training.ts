/**
 * Kdy trénuje U21. Plán má společný s áčkem, jenže hraje v jiné dny: co padne na její zápas, přesune
 * se na nejbližší volný všední den. Jediná odpověď pro noční trénink, placení, sliby v SMS, rozpočet i web.
 */
import { staffRoleLabel } from "@okresni-masina/shared";
import { mondayOf, shiftGameDay, weekdayOf } from "../lib/game-time";
import { coachedSessions, loadU21Coach, type U21Coach } from "../staff/u21-coach";
import { loadTeamMatchDays } from "./match-days";
import { trainingTypeLabel } from "./training";
import { plannedSessions, u21Settings, weekOrder, type TrainingSession, type TrainingSettings } from "./training-plan";

export interface U21Session extends TrainingSession {
  /** Den, ze kterého se trénink kvůli zápasu přesunul, jinak null. */
  movedFrom: number | null;
}

/** Pondělí až pátek. O víkendu se trénuje, jen když to tak klub sám naplánoval. */
const WORKDAYS = [1, 2, 3, 4, 5];

/**
 * Přesunutý trénink se mezi zápasy vejde jen zkrácený. Změřeno 28. 12. 2026 na simulovaném měsíci lidských
 * klubů: s celým rostla U21 bez trenéra o 30 % rychleji než předtím, se zkráceným o 20 %, s dobrým trenérem o 36 %.
 */
const MOVED_SESSION_LENGTH = 0.6;

/**
 * Tréninky U21 v jednom týdnu, od pondělí. Nejdřív se obsadí dny, které zůstávají, potom se
 * od pondělí hledá místo pro ty v den zápasu: nejbližší volný všední den, při shodě ten pozdější.
 * Bez volného dne trénink odpadne. Přesunutý je blízko zápasu, proto je lehký a zkrácený.
 */
export function u21TrainingWeek(planned: readonly TrainingSession[], matchWeekdays: ReadonlySet<number>): U21Session[] {
  const sessions: U21Session[] = planned.filter((s) => !matchWeekdays.has(s.weekday)).map((s) => ({ ...s, movedFrom: null }));
  const taken = new Set([...matchWeekdays, ...sessions.map((s) => s.weekday)]);
  const byWeek = (a: { weekday: number }, b: { weekday: number }) => weekOrder(a.weekday) - weekOrder(b.weekday);
  for (const session of planned.filter((s) => matchWeekdays.has(s.weekday)).sort(byWeek)) {
    const distance = (day: number) => Math.abs(weekOrder(day) - weekOrder(session.weekday));
    const [target] = WORKDAYS.filter((day) => !taken.has(day)).sort((a, b) => distance(a) - distance(b) || b - a);
    if (target === undefined) continue;
    taken.add(target);
    sessions.push({ ...session, weekday: target, intensity: "light", length: MOVED_SESSION_LENGTH, movedFrom: session.weekday });
  }
  return sessions.sort(byWeek);
}

export interface U21TrainingWeek {
  monday: string;
  /** Dny v týdnu, kdy U21 hraje. */
  matchWeekdays: ReadonlySet<number>;
  sessions: U21Session[];
}

/** Týden, do kterého patří `day`, z nastavení áčka a U21 a ze zápasů U21 (herní dny). */
export function composeU21Week(
  club: TrainingSettings, own: TrainingSettings, matchDays: Iterable<string>, day: string, teamId?: string,
): U21TrainingWeek {
  const monday = mondayOf(day);
  const matchWeekdays = new Set([...matchDays].filter((d) => mondayOf(d) === monday).map(weekdayOf));
  return { monday, matchWeekdays, sessions: u21TrainingWeek(plannedSessions(u21Settings(club, own), teamId), matchWeekdays) };
}

const SETTINGS = ["user_id", "training_type", "training_approach", "training_sessions", "training_days", "training_plan"] as const;
/** Sloupce tréninku týmu `alias` s předponou, aby se vešly dva týmy do jednoho řádku. */
export const settingsColumns = (alias: string, prefix: string): string => SETTINGS.map((c) => `${alias}.${c} AS ${prefix}${c}`).join(", ");
export const settingsFrom = (row: Record<string, unknown>, prefix: string): TrainingSettings =>
  Object.fromEntries(SETTINGS.map((c) => [c, row[`${prefix}${c}`] ?? null])) as unknown as TrainingSettings;

async function loadWeeks(db: D1Database, u21TeamId: string, from: string, to: string): Promise<U21TrainingWeek[]> {
  const first = mondayOf(from);
  const [row, matches] = await Promise.all([
    db.prepare(`SELECT ${settingsColumns("c", "club_")}, ${settingsColumns("t", "own_")} FROM teams t JOIN teams c ON c.id = t.parent_team_id WHERE t.id = ?`)
      .bind(u21TeamId).first<Record<string, unknown>>(),
    loadTeamMatchDays(db, { from: first, to: shiftGameDay(mondayOf(to), 6), teamId: u21TeamId }),
  ]);
  if (!row) return [];
  const weeks: U21TrainingWeek[] = [];
  for (let monday = first; monday <= to.slice(0, 10); monday = shiftGameDay(monday, 7)) {
    weeks.push(composeU21Week(settingsFrom(row, "club_"), settingsFrom(row, "own_"), matches.map((m) => m.day), monday, u21TeamId));
  }
  return weeks;
}

/** Druh tréninku určuje trenér U21, bez něj klub. */
export interface CoachedU21Week extends U21TrainingWeek { coach: U21Coach | null }

/** Rozpis týdne, do kterého patří `day`. Tým, který není U21, žádné tréninky nemá. */
export async function loadU21TrainingWeek(db: D1Database, u21TeamId: string, day: string): Promise<CoachedU21Week> {
  const [week] = await loadWeeks(db, u21TeamId, day, day);
  if (!week) return { monday: mondayOf(day), matchWeekdays: new Set(), sessions: [], coach: null };
  const coach = await loadU21Coach(db, u21TeamId);
  return { ...week, coach, sessions: coach ? await coachedSessions(db, u21TeamId, coach, week, day) : week.sessions };
}

/** Datum dne v týdnu, který začíná pondělím `monday`. */
export const dateOf = (monday: string, weekday: number): string => shiftGameDay(monday, weekOrder(weekday));

export interface U21WeekView {
  sessions: Array<{ date: string; typeLabel: string; intensity: string; movedFrom: number | null }>;
  /** Herní dny zápasů. */
  matches: string[];
  coach: { id: string; name: string; roleLabel: string } | null;
}

/** Týden, do kterého patří `day`, pro záložku Rozvoj. Nic nezapisuje. */
export async function loadU21WeekView(db: D1Database, u21TeamId: string, day: string): Promise<U21WeekView> {
  const { monday, matchWeekdays, sessions, coach } = await loadU21TrainingWeek(db, u21TeamId, day);
  const person = coach && await db.prepare("SELECT first_name || ' ' || last_name AS name, gender FROM staff_members WHERE id = ?")
    .bind(coach.staffId).first<{ name: string; gender: string }>();
  return {
    sessions: sessions.map((s) => ({ date: dateOf(monday, s.weekday), typeLabel: trainingTypeLabel(s.type), intensity: s.intensity, movedFrom: s.movedFrom })),
    matches: [...matchWeekdays].map((weekday) => dateOf(monday, weekday)).sort(),
    coach: coach && person ? { id: coach.staffId, name: person.name, roleLabel: staffRoleLabel("u21_coach", person.gender) } : null,
  };
}

/** Herní dny od `from` do `to` včetně, kdy U21 trénuje. */
export async function loadU21TrainingDates(db: D1Database, u21TeamId: string, from: string, to: string): Promise<Set<string>> {
  const weeks = await loadWeeks(db, u21TeamId, from, to);
  const dates = weeks.flatMap((week) => week.sessions.map((s) => dateOf(week.monday, s.weekday)));
  return new Set(dates.filter((day) => day >= from.slice(0, 10) && day <= to.slice(0, 10)));
}
