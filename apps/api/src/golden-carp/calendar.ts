/**
 * O zlatého kapra: kdy se co děje. Časy platí v Praze, ukládají se v UTC.
 *
 *   23. 12. 9:00   pozvánky            27. až 29. 12.   skupiny
 *   26. 12. 20:00  uzávěrka a los      30. 12.          osmifinále, pak čtvrtfinále a o kapří šupinu
 *   31. 12.        volno               1. 1.            semifinále, pak o 3. místo a finále
 *
 * Každý tým hraje v hrací den dvakrát, v poledne a v 18:00. Oba zápasy se odehrají samy podle
 * toho, co trenér nastavil předem; na záznam se podívá, kdy chce. Co má trenér rozhodnout před
 * poledním zápasem, dostane už večer předem, ať na to má víc než jedno dopoledne.
 */

import { pragueKickoffIso } from "../lib/match-tick-schedule";
import type { CarpBracket, CarpStage } from "./format";
import type { VenueKey } from "./engine";

export const ENTRY_FEE = 1000;
/** Do kolika se dá v hrací den odpovědět na příhodu z předchozího večera; pak rozhodne kapitán. */
export const ANSWER_UNTIL = { hour: 11, minute: 30 };
/** Večer před hracím dnem: příhoda, taktika AI klubů a zpráva skautů o poledním soupeři. */
export const EVENING_HOUR = 19;

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Pražský čas daného dne jako ISO v UTC. */
export function pragueIso(day: string, hour: number, minute = 0): string {
  return new Date(Date.parse(pragueKickoffIso(day, hour)) + minute * 60_000).toISOString();
}

export function pragueDay(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** „v pondělí“, „ve středu“: den v týdnu do věty. */
export function onWeekday(day: string): string {
  return ["v neděli", "v pondělí", "v úterý", "ve středu", "ve čtvrtek", "v pátek", "v sobotu"][new Date(`${day}T12:00:00Z`).getUTCDay()];
}

/** „ve 12:00“, „v 18:00“: pražský čas do věty. */
export function atTime(iso: string): string {
  const time = new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  return `${time.startsWith("12") ? "ve" : "v"} ${time}`;
}

/** Pozvánky chodí jen přes den, i kdyby se turnaj zakládal opožděně v noci. */
const INVITE_HOURS = { from: 9, to: 21 } as const;
export function canInvite(now: Date): boolean {
  const day = pragueDay(now), iso = now.toISOString();
  return iso >= pragueIso(day, INVITE_HOURS.from) && iso < pragueIso(day, INVITE_HOURS.to);
}

export interface CarpDates {
  inviteAt: string;
  deadlineAt: string;
  /** První hrací den; ostatní jsou `groupDay`, `knockoutDay`, `finalDay`. */
  firstDay: string;
}

export function carpDates(year: number): CarpDates {
  return { inviteAt: pragueIso(`${year}-12-23`, INVITE_HOURS.from), deadlineAt: pragueIso(`${year}-12-26`, 20), firstDay: `${year}-12-27` };
}

/** Kolik zápasů má tým za hrací den. */
export const MATCHES_PER_DAY = 2;
/** Výkop prvního a druhého zápasu dne. */
export const KICKOFF_HOURS = [12, 18] as const;
/** Kolikátý zápas dne tým hraje. */
export type Turn = 1 | 2;
export const turnOf = (m: { play_day: string; kickoff_at: string }): Turn => (m.kickoff_at === pragueIso(m.play_day, KICKOFF_HOURS[0]) ? 1 : 2);
export const knockoutDay = (firstDay: string) => addDays(firstDay, 3);
/** Volný den mezi čtvrtfinále a finálovým dnem (Silvestr). */
export const restDay = (firstDay: string) => addDays(firstDay, 4);
export const finalDay = (firstDay: string) => addDays(firstDay, 5);
export const playDays = (firstDay: string) => [0, 1, 2, 3, 5].map((n) => addDays(firstDay, n));

/** Výkop kola. `round` je pořadí kola skupiny (0 až 5), ve vyřazovací části se nepoužije. */
export function kickoffFor(firstDay: string, stage: CarpStage, round = 0): { day: string; at: string } {
  const slot: Record<Exclude<CarpStage, "group">, [string, number]> = {
    r16: [knockoutDay(firstDay), 0],
    qf: [knockoutDay(firstDay), 1],
    scale: [knockoutDay(firstDay), 1],
    sf: [finalDay(firstDay), 0],
    third: [finalDay(firstDay), 1],
    final: [finalDay(firstDay), 1],
  };
  const [day, index] = stage === "group" ? [addDays(firstDay, Math.floor(round / MATCHES_PER_DAY)), round % MATCHES_PER_DAY] : slot[stage];
  return { day, at: pragueIso(day, KICKOFF_HOURS[index]) };
}

export const GROUP_NAMES = ["Pstruh", "Candát", "Štika", "Okoun", "Lín", "Cejn", "Úhoř", "Sumec"] as const;

export const VENUES: Record<VenueKey, { name: string; quirk: string }> = {
  sokol_hall: { name: "Sokolovna", quirk: "Nízký strop. Vysoké míče nemají cenu, klepaná je tu doma." },
  school_gym: { name: "Školní tělocvična", quirk: "Úzká, žebřiny hned za čárou. Pomáhá síla v soubojích a snáz si tu někdo ublíží." },
  bubble: { name: "Nafukovačka", quirk: "Uvnitř je 8 °C. Nohy docházejí o třetinu rychleji." },
  culture_house: { name: "Kulturák", quirk: "Navoskované parkety. Část šancí skončí kiksem." },
  riding_hall: { name: "Jízdárna", quirk: "Měkký povrch. Rychlost tu nepomůže a brejky jdou hůř." },
  main_hall: { name: "Velká hala Prachatice", quirk: "Bez záludností a plné hlediště." },
};
const GROUP_VENUES: readonly VenueKey[] = ["sokol_hall", "school_gym", "bubble", "culture_house", "riding_hall"];

/** Hala skupiny; vyřazovací část se hraje ve velké hale. */
export function venueFor(bracket: CarpBracket | "group", groupIndex: number): VenueKey {
  return bracket === "group" ? GROUP_VENUES[groupIndex % GROUP_VENUES.length] : "main_hall";
}
