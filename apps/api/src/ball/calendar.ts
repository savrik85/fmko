/**
 * Okresní ples: kdy se koná. Hraje se v pátek, ať mají všichni aspoň den na vyspání před ligou,
 * a jen v týdnu, kdy žádné lidské áčko nehraje v pátek ani v sobotu. Časy platí v Praze, ukládají se v UTC.
 */

import { addDays, pragueIso } from "../golden-carp/calendar";

/** Ples patří do druhé půlky sezóny: až po tomhle kole. */
export const BALL_AFTER_ROUND = 20;
/** Kolik dní předem odchází pozvánka. */
export const INVITE_DAYS_BEFORE = 7;
/** Později než tolik dní předem se už ples neohlásí, na odpověď by nebyl čas. */
export const LATEST_INVITE_DAYS_BEFORE = 3;

export interface LeagueRound {
  leagueId: string;
  gameWeek: number;
  day: string;
}

const FRIDAY = 5;

/** První volný pátek po 20. kole všech lig (kratší liga: po jejím posledním). null = v sezóně už není kdy. */
export function pickBallDay({ rounds, busyDays, afterRound = BALL_AFTER_ROUND }: { rounds: LeagueRound[]; busyDays: string[]; afterRound?: number }): string | null {
  if (!rounds.length) return null;
  const reached = new Map<string, LeagueRound>();
  for (const round of rounds) {
    if (round.gameWeek > afterRound) continue;
    const known = reached.get(round.leagueId);
    if (!known || round.gameWeek > known.gameWeek) reached.set(round.leagueId, round);
  }
  if (!reached.size) return null;
  const after = [...reached.values()].map((r) => r.day).sort().at(-1)!;
  const seasonEnd = rounds.map((r) => r.day).sort().at(-1)!;
  const busy = new Set(busyDays);
  for (let day = addDays(after, 1); day < seasonEnd; day = addDays(day, 1)) {
    if (new Date(`${day}T12:00:00Z`).getUTCDay() !== FRIDAY) continue;
    if (!busy.has(day) && !busy.has(addDays(day, 1))) return day;
  }
  return null;
}

export interface BallTimes {
  inviteAt: string;
  remindAt: string;
  deadlineAt: string;
  resolveAt: string;
  voteUntil: string;
  kingAt: string;
}

export function ballTimes(day: string): BallTimes {
  return {
    inviteAt: pragueIso(addDays(day, -INVITE_DAYS_BEFORE), 9, 30),
    remindAt: pragueIso(addDays(day, -1), 19),
    deadlineAt: pragueIso(day, 18),
    resolveAt: pragueIso(addDays(day, 1), 9, 30),
    voteUntil: pragueIso(addDays(day, 2), 20),
    kingAt: pragueIso(addDays(day, 3), 9, 30),
  };
}
