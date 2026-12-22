import { describe, expect, it } from "vitest";
import { computeStandings, type DrawTeam, type PlayedMatch } from "../tournament/draw";
import {
  carpGroupSchedule, drawCarpGroups, firstRoundPairs, nextRound, splitAfterGroups, TEAMS,
  type DecidedTie,
} from "./format";

const teamsOf = (n: number): DrawTeam[] => Array.from({ length: n }, (_, i) => ({
  id: `t${i}`, reputation: 90 - i, district: i % 3 === 0 ? "Praha" : "Prachatice", village: `v${i % 20}`,
}));

/** Silnější tým (nižší číslo) vyhraje o rozdíl čísel, ať je pořadí jednoznačné. */
const play = (home: string, away: string): PlayedMatch => {
  const h = Number(home.slice(1)), a = Number(away.slice(1));
  return h < a ? { home, away, homeScore: 3, awayScore: 1 } : { home, away, homeScore: 0, awayScore: 2 };
};

describe("O zlatého kapra: formát", () => {
  const teams = teamsOf(TEAMS);
  const groups = drawCarpGroups(teams, 7);
  const rounds = carpGroupSchedule(groups, 7);
  const tables = groups.map((g) => computeStandings(
    g.map((id) => ({ id, name: id, reputation: 50 })),
    rounds.flat().filter((p) => g.includes(p.home)).map((p) => play(p.home, p.away)),
  ));
  const split = splitAfterGroups(tables, teams.map((t) => t.id));
  const groupOf = new Map(groups.flatMap((g, i) => g.map((id) => [id, i] as const)));

  it("los je jen pro plné pole", () => {
    expect(() => drawCarpGroups(teamsOf(TEAMS - 1), 7)).toThrow();
    expect(groups.map((g) => g.length)).toEqual(Array(8).fill(4));
  });

  it("každý tým hraje v každém kole a s každým ze skupiny dvakrát, jednou doma a jednou venku", () => {
    expect(rounds).toHaveLength(6);
    for (const round of rounds) expect(new Set(round.flatMap((p) => [p.home, p.away])).size).toBe(TEAMS);
    const played = rounds.flat().map((p) => `${p.home}-${p.away}`);
    expect(new Set(played).size).toBe(96);
    for (const p of rounds.flat()) expect(played).toContain(`${p.away}-${p.home}`);
    for (const t of tables.flat()) expect(t.played).toBe(6);
  });

  it("za jeden den nehraje nikdo se stejným soupeřem dvakrát", () => {
    const pair = (p: { home: string; away: string }) => [p.home, p.away].sort().join("-");
    for (const day of [0, 1, 2]) expect(new Set([...rounds[2 * day], ...rounds[2 * day + 1]].map(pair)).size).toBe(32);
  });

  it("ze skupiny jdou první dva na kapra a ostatní na salát, nikdo nekončí", () => {
    expect([split.carp.length, split.salad.length]).toEqual([16, 16]);
    expect(new Set([...split.carp, ...split.salad]).size).toBe(TEAMS);
    for (const t of tables) {
      expect(split.carp).toEqual(expect.arrayContaining([t[0].teamId, t[1].teamId]));
      expect(split.salad).toEqual(expect.arrayContaining([t[2].teamId, t[3].teamId]));
    }
  });

  it("osmifinále neopakuje zápas ze skupiny, oba zápasy dne hraje každý a pavouk dojde k vítězi", () => {
    const decide = (pairs: Array<{ home: string; away: string }>): DecidedTie[] => pairs.map((p, bracketPos) => {
      const homeWins = Number(p.home.slice(1)) < Number(p.away.slice(1));
      return { bracketPos, winner: homeWins ? p.home : p.away, loser: homeWins ? p.away : p.home };
    });
    const playing = (next: ReturnType<typeof nextRound>) => new Set(next.flatMap((x) => x.pairs.flatMap((p) => [p.home, p.away])));
    const shape = (next: ReturnType<typeof nextRound>) => next.map((x) => [x.stage, x.pairs.length]);
    for (const seeds of [split.carp, split.salad]) {
      const first = firstRoundPairs(seeds, groupOf);
      for (const p of first) expect(groupOf.get(p.home), `${p.home}–${p.away}`).not.toBe(groupOf.get(p.away));
      const second = nextRound("r16", decide(first));
      expect(shape(second)).toEqual([["qf", 4], ["scale", 4]]);
      expect(playing(second).size).toBe(16);
      const semi = nextRound("qf", decide(second[0].pairs));
      expect(shape(semi)).toEqual([["sf", 2]]);
      const last = nextRound("sf", decide(semi[0].pairs));
      expect(shape(last)).toEqual([["third", 1], ["final", 1]]);
      expect(playing(last).size).toBe(4);
      expect(Object.values(last[1].pairs[0])).toContain(seeds.reduce((a, b) => (Number(a.slice(1)) < Number(b.slice(1)) ? a : b)));
    }
  });
});
