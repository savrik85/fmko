/** Barva zápasu v kalendáři: říká, kde se hraje, a světlejší odstín, že už je po něm. */
import { describe, expect, it } from "vitest";
import { calendarMatchTone } from "./calendar-match";

describe("barva zápasu v kalendáři", () => {
  it("liga, pohár i přátelák se liší jen podle hřiště", () => {
    expect(calendarMatchTone({ isHome: true, status: "Naplánováno" })).toBe("home");
    expect(calendarMatchTone({ isHome: false, status: "Naplánováno" })).toBe("away");
    expect(calendarMatchTone({ status: undefined })).toBe("away");
  });

  it("odehraný zápas místo neztratí", () => {
    expect(calendarMatchTone({ isHome: true, status: "2:1" })).toBe("homePlayed");
    expect(calendarMatchTone({ isHome: false, status: "0:0 (pen. 4:3)" })).toBe("awayPlayed");
  });

  it("chybějící sestava má přednost před místem", () => {
    expect(calendarMatchTone({ isHome: true, status: "Nastav sestavu!" })).toBe("lineupNeeded");
  });
});
