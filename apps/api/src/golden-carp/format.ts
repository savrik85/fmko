/**
 * O zlatého kapra: rozpis turnaje. Čisté funkce bez databáze.
 *
 * Hraje vždy 32 týmů v osmi skupinách po čtyřech, každý s každým dvakrát, dva zápasy denně.
 * První dva jdou na Zlatého kapra, zbytek na Bramborový salát; po skupině nikdo nekončí.
 * I ve vyřazovací části má každý tým za hrací den dva zápasy: kdo prohraje osmifinále, hraje
 * ještě o kapří šupinu, kdo semifinále, hraje o třetí místo.
 */

import { buildGroupSchedule, compareAcrossGroups, drawGroups, type DrawPair, type DrawTeam, type StandingRow } from "../tournament/draw";

export const GROUP_SIZE = 4;
export const GROUPS = 8;
export const TEAMS = GROUPS * GROUP_SIZE;
/** Kolik týmů ze skupiny jde na kapra. */
const TO_CARP = 2;

export type CarpBracket = "carp" | "salad";
export type CarpStage = "group" | "r16" | "qf" | "scale" | "sf" | "third" | "final";
export type KnockoutStage = Exclude<CarpStage, "group">;

export function drawCarpGroups(teams: DrawTeam[], seed: number): string[][] {
  if (teams.length !== TEAMS) throw new Error(`Los je pro ${TEAMS} týmů, ne ${teams.length}`);
  return drawGroups(teams, seed, GROUPS, 1500);
}

/**
 * Šest kol skupiny. Dvě sousední kola tvoří hrací den; odvety jdou ve stejném pořadí jako první
 * zápasy, takže tým nikdy nehraje se stejným soupeřem dvakrát za den.
 */
export function carpGroupSchedule(groups: string[][], seed: number): DrawPair[][] {
  const first = buildGroupSchedule(groups, seed);
  return [...first, ...first.map((round) => round.map((p) => ({ home: p.away, away: p.home })))];
}

/** Nasazení po skupinách, nejlepší první: první dva z každé skupiny na kapra, ostatní na salát. */
export function splitAfterGroups(tables: StandingRow[][], reputationOrder: string[]): Record<CarpBracket, string[]> {
  const rep = new Map(reputationOrder.map((id, i) => [id, i]));
  const rank = (place: number) => tables.map((t) => t[place])
    .sort((x, y) => compareAcrossGroups(x, y) || (rep.get(x.teamId) ?? Infinity) - (rep.get(y.teamId) ?? Infinity))
    .map((r) => r.teamId);
  const ordered = Array.from({ length: GROUP_SIZE }, (_, place) => rank(place)).flat();
  return { carp: ordered.slice(0, GROUPS * TO_CARP), salad: ordered.slice(GROUPS * TO_CARP) };
}

/** Pořadí nasazených v pavouku: 1 a 2 se potkají nejdřív ve finále. */
function bracketOrder(size: number): number[] {
  let order = [0, 1];
  while (order.length < size) {
    const next = order.length * 2;
    order = order.flatMap((seed) => [seed, next - 1 - seed]);
  }
  return order;
}

/**
 * První kolo pavouka z nasazených týmů. Dvojici ze stejné skupiny rozdělí výměnou
 * níže nasazeného s nejbližším sousedem, aby se v prvním kole neopakoval zápas ze skupiny.
 */
export function firstRoundPairs(seeds: string[], groupOf: ReadonlyMap<string, number>): DrawPair[] {
  const order = bracketOrder(seeds.length);
  const pairs: DrawPair[] = [];
  for (let i = 0; i < order.length; i += 2) pairs.push({ home: seeds[order[i]], away: seeds[order[i + 1]] });
  const clash = (p: DrawPair) => groupOf.get(p.home) !== undefined && groupOf.get(p.home) === groupOf.get(p.away);
  for (const p of pairs) {
    if (!clash(p)) continue;
    const rank = seeds.indexOf(p.away);
    const swap = pairs
      .filter((q) => q !== p && !clash({ home: p.home, away: q.away }) && !clash({ home: q.home, away: p.away }))
      .sort((x, y) => Math.abs(seeds.indexOf(x.away) - rank) - Math.abs(seeds.indexOf(y.away) - rank))[0];
    if (swap) [p.away, swap.away] = [swap.away, p.away];
  }
  return pairs;
}

export interface DecidedTie { bracketPos: number; winner: string; loser: string }

/** Další kolo z dohraných zápasů. Hrají i poražení: z osmifinále o kapří šupinu, ze semifinále o 3. místo. */
export function nextRound(stage: "r16" | "qf" | "sf", ties: DecidedTie[]): Array<{ stage: KnockoutStage; pairs: DrawPair[] }> {
  const by = [...ties].sort((a, b) => a.bracketPos - b.bracketPos);
  const neighbours = (who: "winner" | "loser"): DrawPair[] =>
    by.flatMap((tie, i) => (i % 2 === 0 ? [{ home: tie[who], away: by[i + 1][who] }] : []));
  if (stage === "r16") return [{ stage: "qf", pairs: neighbours("winner") }, { stage: "scale", pairs: neighbours("loser") }];
  if (stage === "qf") return [{ stage: "sf", pairs: neighbours("winner") }];
  return [{ stage: "third", pairs: neighbours("loser") }, { stage: "final", pairs: neighbours("winner") }];
}
