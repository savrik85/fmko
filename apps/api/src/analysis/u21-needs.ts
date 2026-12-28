/**
 * Rozbor U21: nejsilnější jedenáctka a koho je potřeba doplnit.
 *
 * Jedenáctku skládá stejná funkce jako sestavu na zápas (packages/shared/src/auto-lineup.ts),
 * jen bez „Musí hrát“ a bez ohledu na stopky a omluvenky: rozbor je o kádru, ne o příštím
 * zápase. Zranění v ní nejsou, stejně jako v rozboru áčka.
 *
 * Koho doplnit: nejdřív řady, kde lidi chybí, potom řady bez náhradníka a nakonec řady, kde by
 * podle asistenta trenéra nejvíc přidal lepší hráč.
 */

import { pickAutoEleven, type LineupSlot } from "@okresni-masina/shared";
import { playerParts, txt, type Reinforcement, type TextPart } from "./squad-analysis";
import { LINE_FORMS } from "./squad-analysis-text";

export interface U21Player {
  id: string;
  firstName: string;
  lastName: string;
  position: string;
  rating: number;
  injured: boolean;
}

export interface StrongestEleven {
  formation: string;
  /** Jedenáct míst po řadách odzadu. Na které není hráč, to má `player: null`. */
  spots: Array<{ slot: LineupSlot; player: U21Player | null }>;
  average: number | null;
}

export interface SquadNeed {
  line: LineupSlot;
  /** `missing` = na místo není hráč s tímhle postem, `thin` = chybí náhradník, `weak` = pomohl by lepší. */
  kind: "missing" | "thin" | "weak";
  label: string;
  text: TextPart[];
  /** Kdo z áčka by mohl pomoct. Prázdné = nikdo. */
  seniors: TextPart[];
}

const LINES: readonly LineupSlot[] = ["GK", "DEF", "MID", "FWD"];
const KIND_ORDER: readonly SquadNeed["kind"][] = ["missing", "thin", "weak"];
/** Kolik hráčů áčka k jedné řadě jmenovat. */
const MAX_SENIORS = 3;

const COUNTED: Record<LineupSlot, { nom: [string, string, string]; acc: [string, string, string] }> = {
  GK: { nom: ["brankář", "brankáři", "brankářů"], acc: ["brankáře", "brankáře", "brankářů"] },
  DEF: { nom: ["obránce", "obránci", "obránců"], acc: ["obránce", "obránce", "obránců"] },
  MID: { nom: ["záložník", "záložníci", "záložníků"], acc: ["záložníka", "záložníky", "záložníků"] },
  FWD: { nom: ["útočník", "útočníci", "útočníků"], acc: ["útočníka", "útočníky", "útočníků"] },
};

/** Tvar podle počtu: 1, 2 až 4, ostatní. */
const form = (n: number, [one, few, many]: readonly [string, string, string]) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
const named = (players: readonly U21Player[]) => playerParts(players.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` })));

export function strongestEleven(squad: readonly U21Player[], choice: { formation: string | null; usual: string | null }): StrongestEleven {
  const healthy = squad.filter((p) => !p.injured);
  const { formation, picks } = pickAutoEleven(healthy, choice.usual, { formation: choice.formation });
  const byId = new Map(healthy.map((p) => [p.id, p]));
  const places = [1, ...formation.split("-").map(Number)];
  const spots = LINES.flatMap((slot, i) => {
    const inLine = picks.filter((p) => p.matchPosition === slot);
    return Array.from({ length: places[i] }, (_, n) => ({ slot, player: byId.get(inLine[n]?.playerId) ?? null }));
  });
  const ratings = spots.flatMap((s) => (s.player ? [s.player.rating] : []));
  return { formation, spots, average: ratings.length > 0 ? Math.round(ratings.reduce((sum, r) => sum + r, 0) / ratings.length) : null };
}

/** `seniors` = hráči áčka, které jde do U21 poslat. `reinforcements` = rady asistenta, bez něj prázdné. */
export function squadNeeds(
  squad: readonly U21Player[], eleven: StrongestEleven, seniors: readonly U21Player[], reinforcements: readonly Reinforcement[],
): SquadNeed[] {
  const needs = LINES.flatMap((line): SquadNeed[] => {
    const inLine = eleven.spots.filter((s) => s.slot === line);
    const fit = squad.filter((p) => p.position === line && !p.injured).length;
    const signing = reinforcements.find((r) => r.line === line && r.priority !== "low");
    const advice = signing ? [txt(" "), ...signing.text] : [];
    if (fit < inLine.length) {
      const missing = inLine.length - fit;
      return [{
        line, kind: "missing",
        label: line === "GK" ? "Chybí brankář" : `Chybí ${missing} ${form(missing, COUNTED[line].nom)}`,
        text: missingText(line, inLine, fit, squad.filter((p) => p.position === line && p.injured)),
        seniors: seniorsText(line, seniors, -1),
      }];
    }
    if (fit === inLine.length) {
      const state = line === "GK" ? "Máš jediného brankáře. Když vypadne, chytat bude hráč z pole."
        : fit === 1 ? `Máš jediného ${COUNTED[line].acc[0]}.`
          : `Na ${fit} ${form(fit, ["místo", "místa", "míst"])} máš přesně ${fit} ${form(fit, COUNTED[line].acc)}.`;
      return [{ line, kind: "thin", label: "Bez náhradníka", text: [txt(state), ...advice], seniors: seniorsText(line, seniors, -1) }];
    }
    if (!signing) return [];
    const weakest = Math.min(...inLine.flatMap((s) => (s.player ? [s.player.rating] : [])));
    return [{
      line, kind: "weak", label: "Posílit",
      text: signing.text,
      seniors: seniorsText(line, seniors, weakest),
    }];
  });
  // Rady asistenta jdou od té, která přidá nejvíc. Ostatní řady zůstanou odzadu, jak stojí na hřišti.
  const gainOrder = (n: SquadNeed) => (n.kind === "weak" ? reinforcements.findIndex((r) => r.line === n.line) : 0);
  return needs.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || gainOrder(a) - gainOrder(b));
}

function missingText(line: LineupSlot, inLine: StrongestEleven["spots"], fit: number, injured: readonly U21Player[]): TextPart[] {
  const standIns = inLine.flatMap((s) => (s.player && s.player.position !== line ? [s.player] : []));
  const empty = inLine.filter((s) => !s.player).length;
  const text: TextPart[] = [];
  if (line === "GK") {
    text.push(txt(injured.length > 0 ? "Zdravý brankář v kádru není. " : "Žádný brankář v kádru není. "));
    if (standIns.length > 0) text.push(txt("V bráně stojí "), ...named(standIns), txt("."));
    else text.push(txt("Chytat bude hráč z pole."));
  } else {
    text.push(txt(fit === 0
      ? "Nikdo tu nehraje na svém místě."
      : `Na svém místě tu ${form(fit, ["hraje", "hrají", "hraje"])} ${fit} ${inLine.length > 4 ? "z" : "ze"} ${inLine.length}.`));
    if (standIns.length > 0) text.push(txt(standIns.length === 1 ? " Zaskakuje " : " Zaskakují "), ...named(standIns), txt("."));
    if (empty === 1) text.push(txt(" Jedno místo zůstane prázdné."));
    else if (empty > 1) text.push(txt(` ${empty} ${form(empty, ["místo", "místa", "míst"])} ${form(empty, ["zůstane prázdné", "zůstanou prázdná", "zůstane prázdných"])}.`));
  }
  if (injured.length > 0) text.push(txt(injured.length === 1 ? " Zraněný je " : " Zranění jsou "), ...named(injured), txt("."));
  return text;
}

/** Hráči áčka na daný post, od nejlepšího. `above` = jen lepší než tohle hodnocení. */
function seniorsText(line: LineupSlot, seniors: readonly U21Player[], above: number): TextPart[] {
  const best = seniors.filter((p) => p.position === line && p.rating > above).sort((a, b) => b.rating - a.rating).slice(0, MAX_SENIORS);
  if (best.length === 0) return [];
  return [
    txt("Z áčka jde poslat: "),
    ...best.flatMap((p, i) => [
      ...(i === 0 ? [] : [txt(i === best.length - 1 ? " nebo " : ", ")]), ...named([p]), txt(` (${p.rating})`),
    ]),
    txt("."),
  ];
}
