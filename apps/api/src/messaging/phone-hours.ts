/** Kdy hráči trenérovi píšou sami od sebe: přes den v Praze, v noci telefon mlčí. */

import { pragueHour } from "../lib/match-tick-schedule";

export const PHONE_HOURS_FROM = 7;
export const PHONE_HOURS_TO = 22;

/** Bez známé pražské hodiny ano: radši zpráva v noci než žádná. */
export function isPhoneHour(now: Date): boolean {
  const hour = pragueHour(now);
  return hour === null || (hour >= PHONE_HOURS_FROM && hour < PHONE_HOURS_TO);
}
