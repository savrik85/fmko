/** Co trenér U21 píše trenérovi áčka. */
import type { TrainingType } from "../season/training";
import type { U21Session } from "../season/u21-training";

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

/** „ve středu taktiku (lehčí, přesunuto z úterý) a ve čtvrtek kondici“ */
function trainings(sessions: readonly U21Session[]): string {
  const parts = sessions.map((s) =>
    `${ON_DAY[s.weekday]} ${TRAINED[s.type]}${s.movedFrom === null ? "" : ` (lehčí, přesunuto ${FROM_DAY[s.movedFrom]})`}`);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} a ${parts[parts.length - 1]}`;
}

export function helloText(line: string, upcoming: readonly U21Session[]): string {
  const plan = upcoming.length > 0
    ? `Trénovat budeme ${trainings(upcoming)}.`
    : "Trénink zatím nastavený nemáme. Až ho na stránce Trénink naplánujete, vyberu, co se bude trénovat.";
  return `${line}\n${plan} Na zápasy vyberu taktiku a kapitána. Formace a hráči, kteří musí hrát, zůstávají na vás.\n`
    + "Když bude někdo zralý na áčko, nebo bude jen sedět, v pondělí vám napíšu.";
}

/** Odpověď na „Co tento týden trénujete?“ */
export function weekText(sessions: readonly U21Session[]): string {
  return sessions.length > 0
    ? `Tento týden trénujeme ${trainings(sessions)}.`
    : "Tento týden žádný trénink nemáme. Dny a intenzitu nastavíte na stránce Trénink.";
}
