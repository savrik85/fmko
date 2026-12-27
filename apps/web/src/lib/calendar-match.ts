/**
 * Barva zápasu v kalendáři. Říká jen to, kde se hraje: soutěž pozná trenér podle ikony.
 * Odehraný zápas má světlejší odstín téže barvy.
 */

export type CalendarMatchTone = "home" | "away" | "homePlayed" | "awayPlayed" | "lineupNeeded";

export const CALENDAR_MATCH_CLASS: Record<CalendarMatchTone, string> = {
  home: "bg-pitch-500 text-white",
  away: "bg-gray-500 text-white",
  homePlayed: "bg-pitch-100 text-pitch-700",
  awayPlayed: "bg-line text-ink-light",
  lineupNeeded: "bg-amber-100 text-amber-700 ring-1 ring-amber-300",
};

export function calendarMatchTone({ isHome, status }: { isHome?: boolean; status?: string }): CalendarMatchTone {
  if (status === "Nastav sestavu!") return "lineupNeeded";
  const isPlayed = !!status && status !== "Naplánováno";
  if (isHome) return isPlayed ? "homePlayed" : "home";
  return isPlayed ? "awayPlayed" : "away";
}
