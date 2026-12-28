/** Den v týdnu uvnitř věty. Pořadí jako `Date.getUTCDay()`, neděle je první. */
export const ON_WEEKDAY = ["v neděli", "v pondělí", "v úterý", "ve středu", "ve čtvrtek", "v pátek", "v sobotu"];
export const FROM_WEEKDAY = ["z neděle", "z pondělí", "z úterý", "ze středy", "ze čtvrtka", "z pátku", "ze soboty"];
export const UNTIL_WEEKDAY = ["do neděle", "do pondělí", "do úterý", "do středy", "do čtvrtka", "do pátku", "do soboty"];

/**
 * Lhůta ve větě „rozhodni …“: „do pátku“, v poslední den „dnes“.
 * `day` je poslední den lhůty (YYYY-MM-DD), `gameDate` dnešní herní datum. Jen pro lhůty kratší než týden.
 */
export function untilDay(day: string, gameDate: string | null): string {
  if (gameDate && gameDate.slice(0, 10) >= day) return "dnes";
  return UNTIL_WEEKDAY[new Date(`${day}T12:00:00Z`).getUTCDay()];
}
