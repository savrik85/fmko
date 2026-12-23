/**
 * O zlatého kapra: rozpis turnaje. Čisté funkce bez databáze.
 *
 * Hraje vždy 32 týmů ve čtyřech skupinách po osmi, dva zápasy denně a pokaždé s jiným soupeřem.
 * První čtyři jdou na Zlatého kapra, zbytek na Bramborový salát; po skupině nikdo nekončí.
 * I ve vyřazovací části má každý tým za hrací den dva zápasy: kdo prohraje osmifinále, hraje
 * ještě o kapří šupinu, kdo semifinále, hraje o třetí místo.
 */

import { buildGroupSchedule, drawGroups, type DrawPair, type DrawTeam, type StandingRow } from "../tournament/draw";

const GROUP_SIZE = 8;
const GROUPS = 4;
export const TEAMS = GROUPS * GROUP_SIZE;
/** Kolik zápasů má tým ve skupině: tři dny po dvou. */
const GROUP_ROUNDS = 6;
/** Kolik týmů ze skupiny jde na kapra. */
const TO_CARP = 4;

export type CarpBracket = "carp" | "salad";
export type CarpStage = "group" | "r16" | "qf" | "scale" | "sf" | "third" | "final";
export type KnockoutStage = Exclude<CarpStage, "group">;

export function drawCarpGroups(teams: DrawTeam[], seed: number): string[][] {
  if (teams.length !== TEAMS) throw new Error(`Los je pro ${TEAMS} týmů, ne ${teams.length}`);
  return drawGroups(teams, seed, GROUPS, 1500);
}

/** Šest kol skupiny, dvě sousední tvoří hrací den. Osm týmů má sedm možných soupeřů, na jednoho se nedostane. */
export function carpGroupSchedule(groups: string[][], seed: number): DrawPair[][] {
  return buildGroupSchedule(groups, seed).slice(0, GROUP_ROUNDS);
}

/** Týmy po skupinách v pořadí tabulky: první čtyři na kapra, ostatní na salát. */
export function splitAfterGroups(tables: StandingRow[][]): Record<CarpBracket, string[][]> {
  const ids = tables.map((t) => t.map((r) => r.teamId));
  return { carp: ids.map((g) => g.slice(0, TO_CARP)), salad: ids.map((g) => g.slice(TO_CARP)) };
}

/** Jedna dvojice bez ohledu na to, kdo je psaný první. */
export const pairKey = (a: string, b: string): string => [a, b].sort().join("|");

/**
 * Osmifinále jako [skupina, pořadí] domácích a hostů. První hraje se čtvrtým, druhý se třetím a v každé
 * čtveřici zápasů vedoucí do semifinále je z každé skupiny jeden tým, takže se do čtvrtfinále nikdo nepotká
 * podruhé. První a druhý ze skupiny jsou v opačných půlkách.
 */
const FIRST_ROUND: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]> = [
  [[0, 0], [1, 3]], [[2, 1], [3, 2]],
  [[1, 0], [2, 3]], [[3, 1], [0, 2]],
  [[2, 0], [3, 3]], [[0, 1], [1, 2]],
  [[3, 0], [0, 3]], [[1, 1], [2, 2]],
];

export function firstRoundPairs(byGroup: string[][]): DrawPair[] {
  return FIRST_ROUND.map(([home, away]) => ({ home: byGroup[home[0]][home[1]], away: byGroup[away[0]][away[1]] }));
}

export interface DecidedTie { bracketPos: number; winner: string; loser: string }

/** Dvě semifinále ze čtyř vítězů. Základ jsou sousedé z pavouka; kdyby už spolu hráli, zkusí se jiné rozdělení. */
function semifinals([a, b, c, d]: string[], met: ReadonlySet<string>): DrawPair[] {
  const options = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
  const repeats = (pairs: string[][]) => pairs.filter(([x, y]) => met.has(pairKey(x, y))).length;
  const best = options.reduce((x, y) => (repeats(y) < repeats(x) ? y : x));
  return best.map(([home, away]) => ({ home, away }));
}

/**
 * Další kolo z dohraných zápasů. Hrají i poražení: z osmifinále o kapří šupinu, ze semifinále o 3. místo.
 * `met` jsou dvojice (`pairKey`), které spolu na turnaji už hrály.
 */
export function nextRound(stage: "r16" | "qf" | "sf", ties: DecidedTie[], met: ReadonlySet<string>): Array<{ stage: KnockoutStage; pairs: DrawPair[] }> {
  const by = [...ties].sort((a, b) => a.bracketPos - b.bracketPos);
  const neighbours = (who: "winner" | "loser"): DrawPair[] =>
    by.flatMap((tie, i) => (i % 2 === 0 ? [{ home: tie[who], away: by[i + 1][who] }] : []));
  if (stage === "r16") return [{ stage: "qf", pairs: neighbours("winner") }, { stage: "scale", pairs: neighbours("loser") }];
  if (stage === "qf") return [{ stage: "sf", pairs: semifinals(by.map((t) => t.winner), met) }];
  return [{ stage: "third", pairs: neighbours("loser") }, { stage: "final", pairs: neighbours("winner") }];
}
