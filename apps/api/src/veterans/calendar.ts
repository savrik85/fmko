/**
 * Liga veteránů: termíny. Časy platí v Praze, ukládají se v UTC.
 *
 * Od začátku sezóny běží týden volba vedoucího a týden nominace, potom se hraje v sobotu v 15:30.
 * V sobotu nemá kolo žádná spuštěná liga ani U21, jen pohár ve 12:00: soboty s velkými koly poháru
 * proto zakládání soutěže vynechá (create.ts) a v pozdějších má klub přednost.
 */

import { addDays, pragueDay, pragueIso } from "../golden-carp/calendar";
import { isHolidayBreak } from "../season/calendar";

const DEADLINE_HOUR = 20;
/** V 15:30 ho odehraje hodinový cron na čas. */
const KICKOFF = { hour: 15, minute: 30 };
const SATURDAY = 6;
/** Tolik dnů mají kluby aspoň na odpověď, jestli hráče pustí. */
const ANSWER_DAYS = 4;

export interface VeteranDates { votingEndsAt: string; nominationEndsAt: string; firstDay: string }

export function veteranDates(start: Date, opts: { votingDays?: number; nominationDays?: number } = {}): VeteranDates {
  const votingEnd = addDays(pragueDay(start), opts.votingDays ?? 7);
  const nominationEnd = addDays(votingEnd, opts.nominationDays ?? 7);
  let firstDay = addDays(nominationEnd, ANSWER_DAYS);
  while (new Date(`${firstDay}T12:00:00Z`).getUTCDay() !== SATURDAY) firstDay = addDays(firstDay, 1);
  return {
    votingEndsAt: pragueIso(votingEnd, DEADLINE_HOUR),
    nominationEndsAt: pragueIso(nominationEnd, DEADLINE_HOUR),
    firstDay,
  };
}

/** Hrací dny: volné soboty od `firstDay`, mimo vánoční přestávku a dny z `blocked`. */
export function playDays(firstDay: string, count: number, blocked: ReadonlySet<string>): string[] {
  const days: string[] = [];
  for (let day = firstDay; days.length < count; day = addDays(day, 7)) {
    if (!blocked.has(day) && !isHolidayBreak(new Date(`${day}T12:00:00Z`))) days.push(day);
  }
  return days;
}

/** Výkop v daný den jako ISO v UTC. */
export function kickoffAt(day: string): string {
  return pragueIso(day, KICKOFF.hour, KICKOFF.minute);
}
