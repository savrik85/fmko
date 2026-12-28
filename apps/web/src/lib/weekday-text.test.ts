/** Lhůta ve větě: „rozhodni do pátku“. */
import { describe, expect, it } from "vitest";
import { untilDay } from "./weekday-text";

describe("lhůta", () => {
  it("končí v den, který klub i funkcionář vidí", () => {
    const week = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"];
    expect(week.map((day) => untilDay(day, "2026-12-27T16:00:00.000Z")))
      .toEqual(["do pondělí", "do úterý", "do středy", "do čtvrtka", "do pátku", "do soboty", "do neděle"]);
  });

  it("poslední den je to dnes", () => {
    expect(untilDay("2027-01-01", "2027-01-01T16:00:00.000Z")).toBe("dnes");
  });

  it("bez herního data zůstane den v týdnu", () => {
    expect(untilDay("2027-01-01", null)).toBe("do pátku");
  });
});
