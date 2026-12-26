import { describe, expect, it } from "vitest";
import { grievanceFrom } from "./fan-referee";

const red = (teamId: number) => ({ type: "card", detail: "red", teamId });
const penalty = (teamId: number) => ({ type: "penalty", detail: "awarded", teamId });

describe("křivda od sudího", () => {
  it("naše červená a penalta pro soupeře", () => {
    expect(grievanceFrom([red(1)], 1)).toBe("Sudí nám v posledním zápase vyloučil hráče.");
    expect(grievanceFrom([penalty(2)], 1)).toBe("Sudí v posledním zápase pískl penaltu proti nám.");
    expect(grievanceFrom([red(2), penalty(1)], 2)).toContain("vyloučil hráče a ještě pískl penaltu");
  });

  it("co jde proti soupeři, žluté karty a góly křivda nejsou", () => {
    expect(grievanceFrom([red(2), penalty(1), { type: "card", detail: "yellow", teamId: 1 }, { type: "goal", teamId: 2 }], 1)).toBeNull();
  });
});
