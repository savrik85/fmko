/** Co trenér U21 píše trenérovi áčka. */
import type { TrainingType } from "../season/training";
import type { U21Session } from "../season/u21-training";
import { capped } from "./staff-text";
import type { ReportPlayer, U21Outlook, U21Report } from "./u21-coach-report";

/** Podle dne v týdnu, 0 = neděle. */
const ON_DAY = ["v neděli", "v pondělí", "v úterý", "ve středu", "ve čtvrtek", "v pátek", "v sobotu"];
const FROM_DAY = ["z neděle", "z pondělí", "z úterý", "ze středy", "ze čtvrtka", "z pátku", "ze soboty"];
/** „Trénujeme …“ */
const TRAINED: Record<TrainingType, string> = {
  conditioning: "kondici", technique: "techniku", tactics: "taktiku", match_practice: "zápasovou praxi",
};

/** První SMS po nástupu. */
export const HELLO_LINES: readonly string[] = [
  "Dobrý den, trenére, od dneška mám na starosti U21.",
  "Trenére, od dneška trénuju U21.",
  "Dobrý den, trenére, dneska začínám u U21.",
];

/** „ve středu taktiku (kratší, přesunuto z úterý) a ve čtvrtek kondici“ */
function trainings(sessions: readonly U21Session[]): string {
  const parts = sessions.map((s) =>
    `${ON_DAY[s.weekday]} ${TRAINED[s.type]}${s.movedFrom === null ? "" : ` (kratší, přesunuto ${FROM_DAY[s.movedFrom]})`}`);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} a ${parts[parts.length - 1]}`;
}

export function helloText(line: string, upcoming: readonly U21Session[]): string {
  const plan = upcoming.length > 0
    ? `Trénovat budeme ${trainings(upcoming)}.`
    : "Trénink zatím nastavený nemáme. Až ho na stránce Trénink naplánujete, vyberu, co se bude trénovat.";
  return `${line}\n${plan} Na zápasy vyberu taktiku a kapitána. Formace a hráči, kteří musí hrát, zůstávají na vás.\n`
    + "Když bude někdo zralý na áčko, nebo bude jen sedět, v pondělí vám napíšu.";
}

/** Začátek pondělní SMS. */
export const REPORT_OPENINGS: readonly string[] = [
  "Dobrý den, trenére.",
  "Trenére, k U21:",
  "Trenére, mám pro vás novinky z U21.",
];

/** Věty o jednom a o víc klucích. `{who}` jsou jména v 1. pádě. */
interface NamesLine { one: string; more: string }

export const READY_LINES: readonly NamesLine[] = [
  { one: "Na áčko už má {who}.", more: "Na áčko už mají {who}." },
  { one: "Do áčka bych už poslal{a} jednoho kluka: {who}.", more: "Do áčka bych už poslal{a} dva kluky: {who}." },
  { one: "Kdyby vám v áčku někdo chyběl, {who} už na to má.", more: "Kdyby vám v áčku někdo chyběl, {who} už na to mají." },
];

export const SITTING_LINES: readonly NamesLine[] = [
  { one: "Skoro nehraje {who}. Zkuste mu najít hostování, tam by hrál.", more: "Skoro nehrají {who}. Zkuste jim najít hostování, tam by hráli." },
  { one: "{who} u nás jen sedí. Na hostování by hrál víc.", more: "{who} u nás jen sedí. Na hostování by hráli víc." },
  { one: "Moc minut nemá {who}. Na hostování by jich měl víc.", more: "Moc minut nemají {who}. Na hostování by jich měli víc." },
];

const ratingText = (p: ReportPlayer): string => `${p.name} (${p.age} let, hodnocení ${p.rating})`;
const minutesText = (p: ReportPlayer): string => `${p.name} (${p.age} let, ${p.minutes} z ${90 * p.matches} minut)`;

/** Pondělní SMS. `pick` vybírá znění, každý týden jiné. */
export function reportText({ ready, sitting }: U21Report, pick: number): string {
  const line = (lines: readonly NamesLine[], names: string[]) =>
    lines[pick % lines.length][names.length > 1 ? "more" : "one"].replace("{who}", names.join(" a "));
  return [
    REPORT_OPENINGS[Math.floor(pick / 3) % REPORT_OPENINGS.length],
    ...(ready.length > 0 ? [line(READY_LINES, ready.map(ratingText))] : []),
    ...(sitting.length > 0 ? [line(SITTING_LINES, sitting.map(minutesText))] : []),
  ].join("\n");
}

const MAX_ANSWER_NAMES = 8;
const EMPTY_SQUAD = "V U21 teď nikoho nemáme, trenére.";

/** Odpověď na „Kdo je zralý na áčko?“ */
export function readyText({ squad, ready, bar }: U21Outlook): string {
  if (squad.length === 0) return EMPTY_SQUAD;
  if (ready.length === 0) return `Na áčko zatím nikdo nemá, trenére. Nejblíž je ${ratingText(squad[0])}, do sestavy áčka je potřeba ${bar}.`;
  return ready.length === 1 ? `Na áčko už má ${ratingText(ready[0])}.` : `Na áčko už mají: ${capped(ready.map(ratingText), MAX_ANSWER_NAMES)}.`;
}

/** Odpověď na „Kdo málo hraje?“ */
export function sittingText({ squad, sitting }: U21Outlook, minMatches: number): string {
  if (squad.length === 0) return EMPTY_SQUAD;
  if (squad.every((p) => p.matches < minMatches)) return "Za poslední čtyři týdny jsme odehráli málo zápasů, trenére. Zeptejte se za pár kol.";
  if (sitting.length === 0) return "Kdo je v pořádku, ten hraje, trenére. Pod čtvrtinou minut teď nikdo není.";
  return sitting.length === 1 ? `Málo hraje ${minutesText(sitting[0])}. Na hostování by hrál víc.`
    : `Málo hrají: ${capped(sitting.map(minutesText), MAX_ANSWER_NAMES)}. Na hostování by hráli víc.`;
}

/** Odpověď na „Co tento týden trénujete?“ */
export function weekText(sessions: readonly U21Session[]): string {
  return sessions.length > 0
    ? `Tento týden trénujeme ${trainings(sessions)}.`
    : "Tento týden žádný trénink nemáme. Dny a intenzitu nastavíte na stránce Trénink.";
}
