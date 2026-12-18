import { describe, expect, it } from "vitest";
import { isTimelineEvent } from "./match-timeline";

describe("průběh zápasu", () => {
  it("bere góly, karty, zranění, střídání a penalty", () => {
    for (const type of ["goal", "card", "injury", "substitution", "penalty"]) {
      expect(isTimelineEvent({ type })).toBe(true);
    }
  });

  it("ze šancí bere jen nedanou penaltu", () => {
    expect(isTimelineEvent({ type: "chance", detail: "penalty_missed" })).toBe(true);
    expect(isTimelineEvent({ type: "chance", detail: "penalty_saved" })).toBe(true);
    expect(isTimelineEvent({ type: "chance", detail: "header" })).toBe(false);
    expect(isTimelineEvent({ type: "chance" })).toBe(false);
  });

  it("ze zvláštních událostí bere sporný verdikt a pokyn z lavičky", () => {
    expect(isTimelineEvent({ type: "special", detail: "ref_error:offside" })).toBe(true);
    expect(isTimelineEvent({ type: "special", detail: "plan:defend" })).toBe(true);
    expect(isTimelineEvent({ type: "special", detail: "emergency_gk" })).toBe(false);
    expect(isTimelineEvent({ type: "special" })).toBe(false);
  });

  it("bere zraněného, který odešel bez náhrady, protože tým pak hraje v oslabení", () => {
    expect(isTimelineEvent({ type: "special", detail: "injury_off" })).toBe(true);
  });

  it("držení míče, rohy ani počasí do průběhu nepatří", () => {
    for (const type of ["possession", "corner", "weather", "kickoff"]) {
      expect(isTimelineEvent({ type })).toBe(false);
    }
  });
});
