import { describe, expect, it } from "vitest";
import type { MatchEvent } from "@okresni-masina/shared";
import type { MatchPlayer } from "../engine/types";
import { calculatePlayerRatings, playedRoster, playedTeamsMap } from "./update-stats";

// Domácí mají v enginu id 1, hosté 2 (match-runner, pohár, turnaj).
const HOME = 1;
const AWAY = 2;

function setup() {
  // Domácí: brankář 1, obránce 2, útočník 3; hosté: brankář 11, obránce 12, útočník 13; 4 a 14 sedí na lavičce.
  const ids = new Map<number, string>([
    [1, "h-gk"], [2, "h-def"], [3, "h-fwd"], [4, "h-bench"],
    [11, "a-gk"], [12, "a-def"], [13, "a-fwd"], [14, "a-bench"],
  ]);
  const positions = new Map<number, string>([
    [1, "GK"], [2, "DEF"], [3, "FWD"], [4, "DEF"],
    [11, "GK"], [12, "DEF"], [13, "FWD"], [14, "DEF"],
  ]);
  const minutes: Record<number, { entered: number; left: number | null }> = {
    1: { entered: 0, left: null }, 2: { entered: 0, left: null }, 3: { entered: 0, left: null },
    11: { entered: 0, left: null }, 12: { entered: 0, left: null }, 13: { entered: 0, left: null },
  };
  const teams = playedTeamsMap(minutes, [1, 2, 3, 4], [11, 12, 13, 14], HOME, AWAY);
  return { ids, positions, teams };
}

const goal = (playerId: number, teamId: number, minute: number): MatchEvent =>
  ({ minute, type: "goal", teamId, playerId, playerName: "x", description: "" }) as MatchEvent;

describe("calculatePlayerRatings: bonus za výsledek", () => {
  it("brankář a obránce bez jediné události dostanou bonus za výhru i čisté konto", () => {
    const { ids, positions, teams } = setup();
    const events = [goal(3, HOME, 10), goal(3, HOME, 50), goal(3, HOME, 80)];
    const r = calculatePlayerRatings(events, ids, HOME, 3, 0, positions, teams);
    // 6,2 základ obrany + 0,2 výhra + 0,3 čisté konto
    expect(r["h-gk"]).toBe(6.7);
    expect(r["h-def"]).toBe(6.7);
  });

  it("poražení bez události dostanou malus za prohru, ne čisté konto", () => {
    const { ids, positions, teams } = setup();
    const events = [goal(3, HOME, 10)];
    const r = calculatePlayerRatings(events, ids, HOME, 1, 0, positions, teams);
    expect(r["a-gk"]).toBe(6.1);
    expect(r["a-def"]).toBe(6.1);
    expect(r["a-fwd"]).toBe(5.9);
  });

  it("kdo nenastoupil, zůstane na základu", () => {
    const { ids, positions, teams } = setup();
    const r = calculatePlayerRatings([goal(3, HOME, 10)], ids, HOME, 1, 0, positions, teams);
    expect(r["h-bench"]).toBe(6.2);
    expect(r["a-bench"]).toBe(6.2);
  });

  it("střídající, který šel na hřiště, bonus dostane", () => {
    const { ids, positions } = setup();
    const minutes = {
      1: { entered: 0, left: null }, 2: { entered: 0, left: 60 }, 3: { entered: 0, left: null }, 4: { entered: 60, left: null },
      11: { entered: 0, left: null }, 12: { entered: 0, left: null }, 13: { entered: 0, left: null },
    };
    const teams = playedTeamsMap(minutes, [1, 2, 3, 4], [11, 12, 13, 14], HOME, AWAY);
    const r = calculatePlayerRatings([goal(3, HOME, 10)], ids, HOME, 1, 0, positions, teams);
    expect(r["h-bench"]).toBe(6.7);
  });

  it("bez mapy týmů se chová jako dřív (bonus jen hráčům s událostí)", () => {
    const { ids, positions } = setup();
    const r = calculatePlayerRatings([goal(3, HOME, 10)], ids, HOME, 1, 0, positions);
    expect(r["h-gk"]).toBe(6.2);
    expect(r["h-fwd"]).toBe(7.2);
  });
});

const miss = (playerId: number, teamId: number, minute: number): MatchEvent =>
  ({ minute, type: "chance", teamId, playerId, playerName: "x", description: "", detail: "vedle" }) as MatchEvent;
const full = { entered: 0, left: null };
const FULL_MATCH = { 1: full, 2: full, 3: full, 11: full, 12: full, 13: full };

describe("calculatePlayerRatings: obrana podle ustátých šancí", () => {
  const rate = (events: MatchEvent[], hs: number, as: number, minutes: Record<number, { entered: number; left: number | null }> = FULL_MATCH) => {
    const { ids, positions } = setup();
    const teams = playedTeamsMap(minutes, [1, 2, 3, 4], [11, 12, 13, 14], HOME, AWAY);
    return calculatePlayerRatings(events, ids, HOME, hs, as, positions, teams, minutes);
  };
  const misses = (n: number) => Array.from({ length: n }, (_, i) => miss(13, AWAY, 20 + i));

  it("prohra 0:1 při deseti šancích soupeře je pro obranu dobrý výkon", () => {
    const r = rate([goal(13, AWAY, 10), ...misses(9)], 0, 1);
    // Čekaly se 2,6 gólu, padl jeden: brankář 6,2 − 0,1 + 0,35 × 1,6, obránce 6,2 − 0,1 + 0,3 × 1,6
    expect(r["h-gk"]).toBe(6.7);
    expect(r["h-def"]).toBe(6.6);
    expect(r["h-fwd"]).toBe(5.9);
  });

  it("tři góly ze tří šancí srazí známku i po výhře", () => {
    const goals = [goal(3, HOME, 5), goal(3, HOME, 6), goal(3, HOME, 7), goal(3, HOME, 8)];
    const r = rate([...goals, goal(13, AWAY, 10), goal(13, AWAY, 20), goal(13, AWAY, 30)], 4, 3);
    // 6,2 + 0,2 − 0,35 × 2,22 = 5,6; obránce 6,2 + 0,2 − 0,3 × 2,22 = 5,7
    expect(r["h-gk"]).toBe(5.6);
    expect(r["h-def"]).toBe(5.7);
  });

  it("debakl i zázrak mají strop 1,2 bodu", () => {
    const rout = rate(Array.from({ length: 9 }, (_, i) => goal(13, AWAY, 10 + i)), 0, 9);
    expect(rout["h-gk"]).toBe(4.9); // 6,2 − 0,1 − 1,2
    const wall = rate(misses(30), 0, 0);
    expect(wall["h-gk"]).toBe(7.7); // 6,2 + 0,3 + 1,2
  });

  it("počítá se jen to, co padlo, když byl hráč na hřišti", () => {
    const minutes = { ...FULL_MATCH, 2: { entered: 0, left: 60 }, 4: { entered: 60, left: null } };
    const r = rate([goal(13, AWAY, 60), goal(13, AWAY, 70), goal(13, AWAY, 80)], 0, 3, minutes);
    // Střídá se na konci minuty, gól z 60. minuty jde za tím, kdo odchází.
    expect(r["h-def"]).toBe(5.9); // 6,1 − 0,3 × 0,74
    expect(r["h-bench"]).toBe(5.7); // 6,1 − 0,3 × 1,48
  });

  it("gól z penalty obraně k tíži nejde", () => {
    const penalty = { ...goal(13, AWAY, 30), source: "penalty" } as MatchEvent;
    const r = rate([penalty], 0, 1);
    expect(r["h-gk"]).toBe(6.1);
  });
});

describe("playedRoster: kdo hrál a na kterém místě", () => {
  const p = (id: number, position: string, matchPosition?: string) => ({ id, position, matchPosition }) as unknown as MatchPlayer;
  // Po simulaci: obránce 2 šel ven, místo něj přišel záložník 4 na jeho místo; 5 zůstal na lavičce.
  const result = { homeParticipants: [p(1, "GK"), p(2, "DEF"), p(4, "MID", "DEF")], awayParticipants: [p(11, "GK")] };

  it("vystřídaný obránce i ten, kdo přišel za něj, mají místo i tým", () => {
    const { positions, teams } = playedRoster(result, [p(5, "DEF")], HOME, AWAY);
    expect([positions.get(2), positions.get(4)]).toEqual(["DEF", "DEF"]);
    expect([teams.get(2), teams.get(4), teams.get(11)]).toEqual([HOME, HOME, AWAY]);
  });

  it("kdo seděl celý zápas, má místo, ale za tým nehrál", () => {
    const { positions, teams } = playedRoster(result, [p(5, "DEF")], HOME, AWAY);
    expect(positions.get(5)).toBe("DEF");
    expect(teams.has(5)).toBe(false);
  });
});
