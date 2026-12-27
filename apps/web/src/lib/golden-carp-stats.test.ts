import { describe, expect, it } from "vitest";
import { minGoals, minKeeperMatches, minShots, placeOf, rankPlayers, rankTeams, type StatPlayer, type StatTeam } from "./golden-carp-stats";

const player = (id: string, over: Partial<StatPlayer>): StatPlayer => ({
  id, name: id, age: 25, position: "MID", weight: null, teamId: "A", matches: 2, minutes: 14, goals: 0, assists: 0, shots: 0, posts: 0, slips: 0, suspensions: 0,
  saves: 0, conceded: 0, cleanSheets: 0, kicks: 0, kicksScored: 0, ...over,
});
const team = (teamId: string, over: Partial<StatTeam>): StatTeam => ({
  teamId, played: 2, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, shots: 0, saves: 0, posts: 0, suspensions: 0, cleanSheets: 0, winStreak: 0,
  flyingKeeper: 0, emptyNetFor: 0, emptyNetAgainst: 0, playersUsed: 0, scorers: 0, ...over,
});

describe("žebříčky turnaje", () => {
  it("shodu gólů řeší nahrávky, pak míň zápasů, a kdo gól nemá, v žebříčku není", () => {
    const rows = rankPlayers([player("a", { goals: 3 }), player("b", { goals: 3, assists: 1 }), player("c", { goals: 3, matches: 1 }), player("d", {}), player("e", { goals: 4 })], (p) => p.goals);
    expect(rows.map((p) => p.id)).toEqual(["e", "b", "c", "a"]);
  });

  it("u inkasovaných je první ten, kdo má nejmíň, i když je to nula", () => {
    const teams = [team("A", { goalsAgainst: 4 }), team("B", {}), team("C", { goalsAgainst: 2 }), team("D", { played: 0 })];
    expect(rankTeams(teams, (t) => t.goalsAgainst, "low").map((t) => t.teamId)).toEqual(["B", "C", "A"]);
    expect(placeOf(teams.slice(0, 3), "C", (t) => t.goalsAgainst, "low")).toBe(2);
  });

  it("o stejné místo se týmy dělí", () => {
    const teams = [team("A", { goalsFor: 5 }), team("B", { goalsFor: 5 }), team("C", { goalsFor: 3 })];
    expect(["A", "B", "C"].map((id) => placeOf(teams, id, (t) => t.goalsFor))).toEqual([1, 1, 3]);
  });

  it("hranice pro podílové žebříčky rostou s turnajem a na konci sedí s cenou pro brankáře", () => {
    expect([1, 2, 6, 10].map(minKeeperMatches)).toEqual([1, 2, 5, 7]);
    expect([1, 10].map(minShots)).toEqual([3, 12]);
    expect([1, 10].map(minGoals)).toEqual([2, 5]);
  });
});
