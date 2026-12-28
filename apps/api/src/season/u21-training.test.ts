/**
 * Kdy U21 trénuje: plán klubu, a co by padlo na zápas U21, přesune se na nejbližší volný všední den.
 * Funkce je jediná odpověď na tuhle otázku, berou ji noční trénink, placení, sliby v SMS i web.
 */
import { describe, expect, it } from "vitest";
import { mondayOf } from "../lib/game-time";
import { plannedSessions, u21Settings, type TrainingSession, type TrainingSettings } from "./training-plan";
import { u21TrainingWeek, type U21Session } from "./u21-training";

const plan = (...days: number[]): TrainingSession[] => days.map((weekday) => ({ weekday, type: "tactics", intensity: "hard" }));
const days = (sessions: readonly U21Session[]) => sessions.map((s) => s.weekday);
const week = (planned: TrainingSession[], ...matches: number[]) => u21TrainingWeek(planned, new Set(matches));
const TUE_FRI = [2, 5];

describe("trénink, který by padl na zápas U21", () => {
  it("se přesune na nejbližší volný všední den", () => {
    expect(days(week(plan(1, 3, 5), ...TUE_FRI))).toEqual([1, 3, 4]);
  });

  it("jde při stejné vzdálenosti na pozdější den", () => {
    expect(days(week(plan(2, 4), ...TUE_FRI))).toEqual([3, 4]);
  });

  it("odpadne, když volný všední den nezbývá", () => {
    expect(days(week(plan(1, 2, 3, 4, 5), ...TUE_FRI))).toEqual([1, 3, 4]);
  });

  it("nikdy nejde na víkend, ani když se o víkendu hraje", () => {
    expect(days(week(plan(0), 0, 2))).toEqual([5]);
    expect(days(week(plan(1, 2, 3, 4, 5), 6, 1, 2, 3, 4, 5))).toEqual([]);
  });

  it("je lehký, zkrácený a pamatuje si, odkud přišel", () => {
    expect(week(plan(5), ...TUE_FRI)).toEqual([{ weekday: 4, type: "tactics", intensity: "light", movedFrom: 5, length: 0.6 }]);
  });
});

describe("trénink mimo zápas", () => {
  it("zůstává, jak ho klub naplánoval, i o víkendu", () => {
    expect(week(plan(1), 2)).toEqual([{ weekday: 1, type: "tactics", intensity: "hard", movedFrom: null }]);
    expect(days(week(plan(6, 0), ...TUE_FRI))).toEqual([6, 0]);
  });

  it("platí v každé kombinaci plánu a dvou zápasových dnů", () => {
    const weekdays = [0, 1, 2, 3, 4, 5, 6];
    for (let mask = 0; mask < 128; mask++) {
      const planned = plan(...weekdays.filter((d) => mask & (1 << d)));
      for (const a of weekdays) for (const b of weekdays) {
        const matches = new Set([a, b]);
        const result = u21TrainingWeek(planned, matches);
        const label = `plán ${planned.map((p) => p.weekday)} zápasy ${[...matches]}`;
        const freeWeekdays = [1, 2, 3, 4, 5].filter((d) => !matches.has(d)).length;
        const weekend = planned.filter((p) => (p.weekday === 0 || p.weekday === 6) && !matches.has(p.weekday)).length;
        expect(result.some((s) => matches.has(s.weekday)), label).toBe(false);
        expect(new Set(days(result)).size, label).toBe(result.length);
        expect(result.length, label).toBe(weekend + Math.min(planned.length - weekend, freeWeekdays));
        expect(days(result), label).toEqual([...days(result)].sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7)));
      }
    }
  });
});

describe("plán klubu", () => {
  const settings = (s: Partial<TrainingSettings>): TrainingSettings => ({
    user_id: "u-1", training_type: null, training_approach: null, training_sessions: null, training_days: null, training_plan: null, ...s,
  });

  it("má druh a intenzitu dne z plánu, jinak společný druh a normální intenzitu", () => {
    expect(plannedSessions(settings({ training_type: "technique", training_plan: '{"5":{"type":"tactics","intensity":"hard"},"1":"conditioning"}' })))
      .toEqual([{ weekday: 1, type: "conditioning", intensity: "normal" }, { weekday: 5, type: "tactics", intensity: "hard" }]);
    expect(plannedSessions(settings({ training_type: "technique", training_days: "[4,2,2]" })))
      .toEqual([{ weekday: 2, type: "technique", intensity: "normal" }, { weekday: 4, type: "technique", intensity: "normal" }]);
    expect(plannedSessions(settings({ training_type: "technique", training_sessions: 3 })).map((s) => s.weekday)).toEqual([1, 3, 5]);
  });

  it("lidský klub bez druhu a plánu netrénuje, AI klub trénuje výchozí kondici", () => {
    expect(plannedSessions(settings({ training_sessions: 3 }))).toEqual([]);
    expect(plannedSessions(settings({ user_id: "ai" })).map((s) => [s.weekday, s.type])).toEqual([[2, "conditioning"], [4, "conditioning"]]);
  });

  it("neznámý druh z databáze trénuje kondici", () => {
    expect(plannedSessions(settings({ training_type: "kondice", training_sessions: 1 }))).toEqual([{ weekday: 2, type: "conditioning", intensity: "normal" }]);
  });

  it("U21 bere nastavení áčka celé, svoje jen když áčko nemá druh, dny ani plán", () => {
    const own = settings({ training_type: "conditioning", training_sessions: 2, training_approach: "strict" });
    const club = settings({ training_type: "tactics", training_plan: '{"3":"tactics"}' });
    expect(u21Settings(club, own)).toBe(club);
    expect(u21Settings(settings({ training_plan: '{"3":"tactics"}' }), own).training_plan).toBe('{"3":"tactics"}');
    expect(u21Settings(settings({ training_sessions: 4 }), own)).toBe(own);
  });
});

describe("mondayOf", () => {
  it("vrátí pondělí téhož týdne, neděle patří k týdnu před ní", () => {
    expect(mondayOf("2026-12-28")).toBe("2026-12-28");
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
    expect(mondayOf("2027-01-01T16:00:00.000Z")).toBe("2026-12-28");
  });
});
