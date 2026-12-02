/**
 * Zimní výzdoba rozhraní: kdy se kreslí a co ukazuje.
 *
 * Řídí se skutečným kalendářem v Praze, ne herním dnem. Zimní vesnice na Domů drží od první
 * adventní neděle do konce února, adventní popisek a přání jen do Tří králů (6. 1.).
 * Vypnutí je předvolba prohlížeče (localStorage), výzdoba je čistě věc vzhledu.
 */
import { useEffect, useState } from "react";

export type WinterGreeting = "advent" | "christmas" | "newYear";

export interface AdventState {
  /** Kolikátý adventní týden běží (1–4). Po Štědrém dni zůstává 4. */
  candlesLit: number;
  greeting: WinterGreeting;
  /** Rok do přání „PF“. */
  newYear: number;
}

export interface WinterDecorState {
  /** Popisek k adventu a svátkům; null po Třech králích, kdy zůstává jen kresba. */
  advent: AdventState | null;
}

const DAY_MS = 86_400_000;
const PREF_KEY = "winterDecor";
const PREF_EVENT = "winter-decor-change";

/** Čtvrtá adventní neděle: poslední neděle před Božím hodem (i Štědrý den, padne-li na neděli). */
function fourthAdventSunday(year: number): number {
  const christmasEve = Date.UTC(year, 11, 24);
  return christmasEve - new Date(christmasEve).getUTCDay() * DAY_MS;
}

/** Dnešní datum v Praze jako půlnoc UTC, ať se dá počítat po dnech bez posunů času. */
function pragueDay(now: Date): { year: number; month: number; day: number; time: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now);
  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const year = read("year");
  const month = read("month");
  const day = read("day");
  return { year, month, day, time: Date.UTC(year, month - 1, day) };
}

/** Stav výzdoby pro daný okamžik; null mimo zimní období. */
export function winterDecorFor(now: Date): WinterDecorState | null {
  const { year, month, day, time } = pragueDay(now);

  if (month === 1) {
    return { advent: day <= 6 ? { candlesLit: 4, greeting: "newYear", newYear: year } : null };
  }
  if (month === 2) return { advent: null };

  const firstAdvent = fourthAdventSunday(year) - 21 * DAY_MS;
  if (time < firstAdvent) return null;

  if (month === 12 && day >= 27) return { advent: { candlesLit: 4, greeting: "newYear", newYear: year + 1 } };
  if (month === 12 && day >= 24) return { advent: { candlesLit: 4, greeting: "christmas", newYear: year + 1 } };

  const candlesLit = Math.min(4, Math.floor((time - firstAdvent) / (7 * DAY_MS)) + 1);
  return { advent: { candlesLit, greeting: "advent", newYear: year + 1 } };
}

/** Popisek v rohu kresby. */
export function winterGreetingText(advent: AdventState): string {
  if (advent.greeting === "christmas") return "Veselé Vánoce";
  if (advent.greeting === "newYear") return `PF ${advent.newYear}`;
  return `${advent.candlesLit}. adventní týden`;
}

/** Má hráč výzdobu v tomhle prohlížeči zapnutou? Výchozí je zapnuto. */
export function winterDecorEnabled(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== "off";
  } catch (e) {
    console.warn("Předvolbu zimní výzdoby se nepodařilo přečíst z prohlížeče:", e);
    return true;
  }
}

export function setWinterDecorEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(PREF_KEY);
    else localStorage.setItem(PREF_KEY, "off");
  } catch (e) {
    console.warn("Předvolbu zimní výzdoby se nepodařilo uložit do prohlížeče:", e);
  }
  window.dispatchEvent(new Event(PREF_EVENT));
}

/**
 * Stav výzdoby pro komponenty; null mimo období nebo když ji hráč vypnul.
 * Při prvním vykreslení je vždy null (server datum ani předvolbu nezná), hodnota
 * se doplní až v prohlížeči.
 */
export function useWinterDecor(): WinterDecorState | null {
  const [state, setState] = useState<WinterDecorState | null>(null);
  useEffect(() => {
    const refresh = () => setState(winterDecorEnabled() ? winterDecorFor(new Date()) : null);
    refresh();
    window.addEventListener(PREF_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(PREF_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return state;
}
