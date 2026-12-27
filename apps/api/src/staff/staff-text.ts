/** Drobnosti pro věty zaměstnanců v SMS. */
import { dayPhrase } from "../messaging/attendance-pledge";

export const kc = (n: number): string => `${n.toLocaleString("cs-CZ").replace(/\u00a0/g, " ")} Kč`;
export const days = (n: number): string => (n === 1 ? "den" : n < 5 ? `${n} dny` : `${n} dní`);
export const lowerFirst = (s: string): string => s.charAt(0).toLocaleLowerCase("cs") + s.slice(1);
export const upperFirst = (s: string): string => s.charAt(0).toLocaleUpperCase("cs") + s.slice(1);
export const capped = (names: readonly string[], max = 4): string =>
  (names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} a další (${names.length - max})`);

/** „Zítra hrajeme Čkyně : Volary.“ */
export function matchHead(day: string, today: string, pairing: string): string {
  const until = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  return `${until === 0 ? "Dnes" : until === 1 ? "Zítra" : upperFirst(dayPhrase(day))} hrajeme ${pairing}.`;
}
