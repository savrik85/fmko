import { describe, it, expect } from "vitest";
import { u21RoundDates } from "./u21-generator";

describe("termíny kol U21", () => {
  it("kolo U21 je den po kole áčka v 17:00 v Praze", () => {
    const senior = [
      { id: "s1", scheduled_at: "2026-10-26T17:00:00.000Z" }, // pondělí
      { id: "s2", scheduled_at: "2026-10-29T17:00:00.000Z" }, // čtvrtek
    ];
    const d = u21RoundDates(senior, 2);
    expect(d.map((x) => x.at.toISOString())).toEqual(["2026-10-27T16:00:00.000Z", "2026-10-30T16:00:00.000Z"]);
    expect(d.map((x) => x.parentCalendarId)).toEqual(["s1", "s2"]);
  });

  it("v létě je 17:00 v Praze 15:00 UTC, i když se čas mezi koly změní", () => {
    const senior = [
      { id: "s1", scheduled_at: "2026-10-22T16:00:00.000Z" }, // čtvrtek, ještě letní čas
      { id: "s2", scheduled_at: "2026-10-26T17:00:00.000Z" }, // pondělí, už zimní
      { id: "s3", scheduled_at: "2027-07-12T16:00:00.000Z" },
    ];
    expect(u21RoundDates(senior, 3).map((x) => x.at.toISOString())).toEqual([
      "2026-10-23T15:00:00.000Z", "2026-10-27T16:00:00.000Z", "2027-07-13T15:00:00.000Z",
    ]);
  });

  it("kola navíc pokračují úterý a pátek ve stejnou hodinu", () => {
    const d = u21RoundDates([{ id: "s1", scheduled_at: "2026-10-26T17:00:00.000Z" }], 3);
    expect(d.map((x) => x.at.getUTCDay())).toEqual([2, 5, 2]);
    expect(d.map((x) => x.at.toISOString().slice(11, 16))).toEqual(["16:00", "16:00", "16:00"]);
    expect(d[2].parentCalendarId).toBeNull();
  });

  it("bez rozpisu áčka začne nejbližším úterkem nebo pátkem po startu", () => {
    const d = u21RoundDates([], 26, new Date("2026-10-21T10:00:00.000Z"));
    expect(d).toHaveLength(26);
    expect(d[0].at.toISOString()).toBe("2026-10-23T15:00:00.000Z");
    expect(new Set(d.map((x) => x.at.getUTCDay()))).toEqual(new Set([2, 5]));
  });
});
