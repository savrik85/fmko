import { describe, expect, it } from "vitest";
import type { HallEvent } from "./engine";
import { comeback, computeStats, countLines, type PlayedMatch, type PlayerTotals } from "./stats";

const goal = (side: "home" | "away", playerId: string, assistId: string | null = null, minute = 1): HallEvent => ({ minute, type: "goal", side, playerId, assistId });
const save = (side: "home" | "away", keeperId: string, shooterId: string): HallEvent => ({ minute: 2, type: "save", side, playerId: keeperId, shooterId });
const match = (over: Partial<PlayedMatch>): PlayedMatch => ({
  id: "m1", venue: "sokol_hall", forfeit: false, homeTeamId: "A", awayTeamId: "B", homeScore: 0, awayScore: 0, winnerTeamId: null, events: [],
  keepers: { home: "ka", away: "kb" }, kicks: [], ...over,
});
const player = (id: string, teamId: string, over: Partial<PlayerTotals> = {}): PlayerTotals => ({
  id, name: id, age: 25, position: "MID", weight: 80, teamId, matches: 1, minutes: 7, goals: 0, assists: 0, saves: 0, conceded: 0, ...over,
});

describe("statistiky z událostí zápasu", () => {
  it("gól, tyčka, vedle i chycená střela jsou střely; kiks ne", () => {
    const lines = countLines([
      goal("home", "a1", "a2"), { minute: 3, type: "empty_net", side: "home", playerId: "a1", assistId: null }, save("away", "kb", "a1"),
      { minute: 4, type: "post", side: "home", playerId: "a1" }, { minute: 5, type: "miss", side: "home", playerId: "a2" }, { minute: 6, type: "slip", side: "home", playerId: "a2" },
      { minute: 7, type: "suspension", side: "home", playerId: "a2" }, { minute: 8, type: "timeout", side: "home", playerId: null },
    ]);
    expect(lines.get("a1")).toEqual({ goals: 2, assists: 0, shots: 4, posts: 1, slips: 0, suspensions: 0, saves: 0 });
    expect(lines.get("a2")).toEqual({ goals: 0, assists: 1, shots: 1, posts: 0, slips: 1, suspensions: 1, saves: 0 });
    expect(lines.get("kb")!.saves).toBe(1);
    expect(lines.size).toBe(3);
  });

  it("obrat měří největší ztrátu vítěze; kdo celý zápas vedl, žádný obrat nemá", () => {
    const events = [goal("away", "b1"), goal("away", "b1"), goal("home", "a1"), goal("home", "a1"), goal("home", "a1")];
    expect(comeback(events, "home")).toEqual({ deficit: 2, score: "0:2" });
    expect(comeback([goal("home", "a1")], "home")).toBeNull();
  });
});

describe("statistiky turnaje", () => {
  const players = [player("a1", "A", { goals: 3 }), player("a2", "A"), player("ka", "A", { position: "GK" }), player("b1", "B", { goals: 2 }), player("kb", "B", { position: "GK" }), player("bench", "B", { matches: 0 })];
  const first = match({
    homeScore: 3, awayScore: 0, winnerTeamId: "A",
    events: [goal("home", "a1"), goal("home", "a1"), goal("home", "a1", null, 20), save("home", "ka", "b1"), { minute: 9, type: "flying_keeper", side: "away", playerId: null }],
  });

  it("střely týmu sčítá i s těmi, které chytil soupeř, a nulu připíše brankáři", () => {
    const stats = computeStats([first], players);
    const [a, b] = ["A", "B"].map((id) => stats.teams.find((t) => t.teamId === id)!);
    expect(a).toMatchObject({ played: 1, wins: 1, goalsFor: 3, goalsAgainst: 0, shots: 3, saves: 1, cleanSheets: 1, winStreak: 1, playersUsed: 3, scorers: 1 });
    expect(b).toMatchObject({ losses: 1, shots: 1, saves: 0, cleanSheets: 0, flyingKeeper: 1 });
    expect(stats.players.find((p) => p.id === "ka")!.cleanSheets).toBe(1);
    expect(stats.players.some((p) => p.id === "bench")).toBe(false);
    expect(stats.goalsByMinute[0]).toBe(2);
    expect(stats.goalsByMinute[19]).toBe(1);
  });

  it("rekord drží, kdo ho měl dřív, a série výher končí prvním zaváháním", () => {
    const again = { ...first, id: "m2" };
    const draw = match({ id: "m3", homeScore: 1, awayScore: 1, events: [goal("home", "a1"), goal("away", "b1")] });
    const stats = computeStats([first, again, draw], players);
    expect(stats.records.find((r) => r.key === "biggest_win")).toMatchObject({ matchId: "m1", value: 3 });
    expect(stats.records.find((r) => r.key === "player_goals")).toMatchObject({ playerId: "a1", value: 3 });
    expect(stats.records.some((r) => r.key === "comeback")).toBe(false);
    expect(stats.teams.find((t) => t.teamId === "A")).toMatchObject({ winStreak: 2, wins: 2, draws: 1 });
  });

  it("kontumace platí do výsledků, ale ne do rekordů, nul a průměrů", () => {
    const stats = computeStats([match({ forfeit: true, homeScore: 5, awayScore: 0, winnerTeamId: "A", keepers: null })], players);
    expect(stats.teams.find((t) => t.teamId === "A")).toMatchObject({ wins: 1, goalsFor: 5, cleanSheets: 0 });
    expect(stats.totals).toMatchObject({ matches: 0, goals: 0 });
    expect(stats.records).toEqual([]);
    expect(stats.venues).toEqual([]);
  });

  it("penalty z rozstřelu se počítají zvlášť od gólů", () => {
    const stats = computeStats([match({ winnerTeamId: "A", kicks: [{ playerId: "a1", goal: true }, { playerId: "a1", goal: false }, { playerId: null, goal: true }] })], players);
    expect(stats.players.find((p) => p.id === "a1")).toMatchObject({ kicks: 2, kicksScored: 1, shots: 0 });
    expect(stats.totals.shootouts).toBe(1);
  });
});
