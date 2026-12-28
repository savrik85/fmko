/**
 * Texty tréninků U21 a růstu podle minut v záložce Rozvoj. Rozpis i čísla počítá server
 * (api season/u21-training.ts a season/playing-time.ts), tady se jen skládají do vět.
 */
import { plural } from "./plural";
import { FROM_WEEKDAY } from "./weekday-text";

export interface U21WeekSession {
  /** Herní den (YYYY-MM-DD). */
  date: string;
  typeLabel: string;
  intensity: "light" | "normal" | "hard";
  /** Den v týdnu, ze kterého se trénink kvůli zápasu přesunul (0 = neděle). */
  movedFrom: number | null;
}

export interface U21Week {
  sessions: U21WeekSession[];
  /** Herní dny zápasů U21 v tomhle týdnu. */
  matches: string[];
  coach: { id: string; name: string; roleLabel: string } | null;
}

/** Minuty za poslední čtyři týdny. `factor` = násobek růstu na tréninku, null po méně než třech zápasech. */
export interface PlayerPlayingTime { minutes: number; matches: number; factor: number | null }

export interface WeekDay {
  date: string;
  label: string;
  match: boolean;
  training: string | null;
  note: string;
}

const INTENSITY_NOTE: Record<U21WeekSession["intensity"], string> = { light: "lehký", normal: "", hard: "tvrdý" };

function dayLabel(date: string): string {
  const text = new Date(`${date}T12:00:00Z`).toLocaleDateString("cs", { weekday: "long", day: "numeric", month: "numeric", timeZone: "UTC" });
  return text[0].toUpperCase() + text.slice(1);
}

/** Dny, kdy se trénuje nebo hraje, od pondělí. Volné dny se vynechají. */
export function trainingWeekDays({ sessions, matches }: U21Week): WeekDay[] {
  return [
    ...sessions.map((s) => ({
      date: s.date, label: dayLabel(s.date), match: false, training: s.typeLabel,
      note: [INTENSITY_NOTE[s.intensity], s.movedFrom !== null && `přesunuto ${FROM_WEEKDAY[s.movedFrom]}`].filter(Boolean).join(", "),
    })),
    ...matches.map((date) => ({ date, label: dayLabel(date), match: true, training: null, note: "" })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

export function weekSummary({ sessions, coach }: U21Week): string {
  const count = sessions.length;
  if (count === 0) return "Tento týden se netrénuje.";
  const trainings = `${count} ${plural(count, "trénink", "tréninky", "tréninků")}`;
  return coach ? `${trainings}, vede ${count === 1 ? "ho" : "je"} ${coach.name}.` : `${trainings} podle tvého plánu.`;
}

/** „Hrál 312 z 540 minut“ a co to dělá s jeho růstem na tréninku. */
export function playingTimeText({ minutes, matches, factor }: PlayerPlayingTime): { played: string; growth: string | null; tone: "plus" | "minus" | null } {
  if (factor === null) return { played: "Zatím málo zápasů", growth: null, tone: null };
  // Minuty za áčko a z hostování se sčítají se zápasy U21, takže jich může být víc než „z kolika“.
  const possible = matches * 90;
  const played = minutes > possible ? `Hrál ${minutes} minut` : `Hrál ${minutes} z ${possible} minut`;
  // Přes tisíciny: 1,035 je v počítači o chlup míň a vyšla by 3 místo 4.
  const percent = Math.round(Math.round(factor * 1000) / 10) - 100;
  if (percent === 0) return { played, growth: "roste běžně", tone: null };
  return { played, growth: `roste o ${Math.abs(percent)} % ${percent > 0 ? "rychleji" : "pomaleji"}`, tone: percent > 0 ? "plus" : "minus" };
}
