import { describe, expect, it } from "vitest";
import { computeStandings, type DrawTeam, type PlayedMatch } from "../tournament/draw";
import {
  carpGroupSchedule, drawCarpGroups, firstRoundPairs, nextRound, pairKey, splitAfterGroups, TEAMS,
  type DecidedTie,
} from "./format";

const teamsOf = (n: number): DrawTeam[] => Array.from({ length: n }, (_, i) => ({
  id: `t${i}`, reputation: 90 - i, district: i % 3 === 0 ? "Praha" : "Prachatice", village: `v${i % 20}`,
}));

type Pair = { home: string; away: string };
const teamsIn = (pairs: Pair[]) => new Set(pairs.flatMap((p) => [p.home, p.away]));

const drawOf = (seed: number) => { const groups = drawCarpGroups(teamsOf(TEAMS), seed); return { groups, rounds: carpGroupSchedule(groups, seed) }; };

/** Celý turnaj s výsledky podle `homeWins`; u každé fáze vyřazovací části spočítá opakované dvojice. */
function playOut({ groups, rounds }: ReturnType<typeof drawOf>, homeWins: () => boolean) {
  const play = (p: Pair): PlayedMatch => ({ ...p, ...(homeWins() ? { homeScore: 3, awayScore: 1 } : { homeScore: 0, awayScore: 2 }) });
  const results = rounds.flat().map(play);
  const tables = groups.map((g) => computeStandings(g.map((id) => ({ id, name: id, reputation: 50 })), results.filter((m) => g.includes(m.home))));
  const split = splitAfterGroups(tables);
  const decide = (pairs: Pair[]): DecidedTie[] => pairs.map((p, bracketPos) => (homeWins() ? { bracketPos, winner: p.home, loser: p.away } : { bracketPos, winner: p.away, loser: p.home }));
  const brackets = [split.carp, split.salad].map((byGroup) => {
    const met = new Set(rounds.flat().map((p) => pairKey(p.home, p.away)));
    const add = (pairs: Pair[]) => { const again = pairs.filter((p) => met.has(pairKey(p.home, p.away))); for (const p of pairs) met.add(pairKey(p.home, p.away)); return again.length; };
    const r16 = firstRoundPairs(byGroup);
    const repeats: Record<string, number> = { r16: add(r16) };
    const second = nextRound("r16", decide(r16), met);
    for (const x of second) repeats[x.stage] = add(x.pairs);
    const semi = nextRound("qf", decide(second[0].pairs), met);
    repeats.sf = add(semi[0].pairs);
    const last = nextRound("sf", decide(semi[0].pairs), met);
    for (const x of last) repeats[x.stage] = add(x.pairs);
    return { r16, second, semi, last, repeats };
  });
  return { tables, split, brackets };
}

/** Náhoda se semínkem, ať test padá pokaždé stejně. */
function coin(seed: number): () => boolean {
  let x = seed * 7919 + 1;
  return () => { x = (x * 48271) % 2147483647; return x % 2 === 0; };
}

describe("O zlatého kapra: formát", () => {
  const draw = drawOf(7);
  const { groups, rounds } = draw;
  const { tables, split, brackets } = playOut(draw, coin(7));

  it("los je jen pro plné pole, čtyři skupiny po osmi", () => {
    expect(() => drawCarpGroups(teamsOf(TEAMS - 1), 7)).toThrow();
    expect(groups.map((g) => g.length)).toEqual([8, 8, 8, 8]);
  });

  it("ve skupině má každý šest zápasů a pokaždé jiného soupeře", () => {
    expect(rounds).toHaveLength(6);
    for (const round of rounds) expect(teamsIn(round).size).toBe(TEAMS);
    const pairs = rounds.flat().map((p) => pairKey(p.home, p.away));
    expect(pairs).toHaveLength(96);
    expect(new Set(pairs).size).toBe(96);
    for (const t of tables.flat()) expect(t.played).toBe(6);
  });

  it("ze skupiny jdou první čtyři na kapra a ostatní na salát, nikdo nekončí", () => {
    tables.forEach((t, g) => {
      expect(split.carp[g]).toEqual(t.slice(0, 4).map((r) => r.teamId));
      expect(split.salad[g]).toEqual(t.slice(4).map((r) => r.teamId));
    });
  });

  it("pavouk má správný tvar a oba zápasy dne hraje každý", () => {
    for (const { r16, second, semi, last } of brackets) {
      expect(teamsIn(r16).size).toBe(16);
      expect(second.map((x) => [x.stage, x.pairs.length])).toEqual([["qf", 4], ["scale", 4]]);
      expect(teamsIn(second.flatMap((x) => x.pairs)).size).toBe(16);
      expect(semi.map((x) => [x.stage, x.pairs.length])).toEqual([["sf", 2]]);
      expect(last.map((x) => [x.stage, x.pairs.length])).toEqual([["third", 1], ["final", 1]]);
      expect(teamsIn(last.flatMap((x) => x.pairs)).size).toBe(4);
    }
  });

  it("první ze skupiny začíná proti čtvrtému odjinud a s druhým ze své skupiny je v opačné půlce", () => {
    const byGroup = ["A", "B", "C", "D"].map((g) => [1, 2, 3, 4].map((place) => `${g}${place}`));
    const pairs = firstRoundPairs(byGroup);
    for (const p of pairs) expect(Number(p.home[1]) + Number(p.away[1])).toBe(5);
    const half = (id: string) => (pairs.findIndex((p) => p.home === id || p.away === id) < 4 ? 0 : 1);
    for (const g of ["A", "B", "C", "D"]) expect(half(`${g}1`)).not.toBe(half(`${g}2`));
  });

  it("do čtvrtfinále včetně se nikdo nepotká podruhé, v semifinále jen když to jinak nejde", () => {
    const draws = [1, 2, 3, 4].map(drawOf);
    let semis = 0;
    for (let seed = 1; seed <= 300; seed++) {
      for (const { repeats } of playOut(draws[seed % draws.length], coin(seed)).brackets) {
        expect([repeats.r16, repeats.qf, repeats.scale], `průběh ${seed}`).toEqual([0, 0, 0]);
        semis += repeats.sf > 0 ? 1 : 0;
      }
    }
    // Tři nebo čtyři semifinalisté z jedné skupiny. Víc než výjimka to být nesmí.
    expect(semis / 600).toBeLessThan(0.2);
  });
});
