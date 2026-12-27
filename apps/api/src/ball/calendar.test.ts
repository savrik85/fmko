import { describe, expect, it } from "vitest";
import { ballTimes, pickBallDay, type LeagueRound } from "./calendar";

/** Kola tří lig po posunu o týden: III. třída v neděli a ve středu, ostatní v pondělí a ve čtvrtek. */
const ROUNDS: LeagueRound[] = [
  { leagueId: "iii", gameWeek: 20, day: "2027-01-10" }, { leagueId: "iii", gameWeek: 21, day: "2027-01-13" }, { leagueId: "iii", gameWeek: 22, day: "2027-01-17" }, { leagueId: "iii", gameWeek: 26, day: "2027-01-31" },
  { leagueId: "top", gameWeek: 20, day: "2027-01-14" }, { leagueId: "top", gameWeek: 21, day: "2027-01-18" }, { leagueId: "top", gameWeek: 26, day: "2027-02-04" },
];
const leagueDays = ROUNDS.map((r) => r.day);

describe("den plesu", () => {
  it("vyjde na pátek 15. 1. 2027, pohár 23. 1. nevadí", () => {
    expect(pickBallDay({ rounds: ROUNDS, busyDays: [...leagueDays, "2027-01-23"] })).toBe("2027-01-15");
  });

  it("pohár v sobotu po plese nebo zápas v pátek ples posune o týden", () => {
    expect(pickBallDay({ rounds: ROUNDS, busyDays: [...leagueDays, "2027-01-16"] })).toBe("2027-01-22");
    expect(pickBallDay({ rounds: ROUNDS, busyDays: [...leagueDays, "2027-01-15"] })).toBe("2027-01-22");
  });

  it("kratší liga počítá své poslední kolo a po konci sezóny už ples není", () => {
    const short: LeagueRound[] = [{ leagueId: "small", gameWeek: 14, day: "2027-01-06" }, { leagueId: "top", gameWeek: 20, day: "2027-01-07" }, { leagueId: "top", gameWeek: 26, day: "2027-01-28" }];
    expect(pickBallDay({ rounds: short, busyDays: [] })).toBe("2027-01-08");
    expect(pickBallDay({ rounds: [{ leagueId: "top", gameWeek: 20, day: "2027-01-07" }], busyDays: [] })).toBeNull();
    expect(pickBallDay({ rounds: [], busyDays: [] })).toBeNull();
  });
});

describe("časy plesu", () => {
  it("platí v Praze v zimě i v létě", () => {
    expect(ballTimes("2027-01-15")).toEqual({
      inviteAt: "2027-01-08T08:30:00.000Z", remindAt: "2027-01-14T18:00:00.000Z", deadlineAt: "2027-01-15T17:00:00.000Z",
      resolveAt: "2027-01-16T08:30:00.000Z", voteUntil: "2027-01-17T19:00:00.000Z", kingAt: "2027-01-18T08:30:00.000Z",
    });
    expect(ballTimes("2027-06-04").deadlineAt).toBe("2027-06-04T16:00:00.000Z");
  });
});
