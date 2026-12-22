import { describe, expect, it } from "vitest";
import { isHolidayBreak } from "../season/calendar";
import { atTime, canInvite, carpDates, finalDay, kickoffFor, onWeekday, playDays, pragueDay, restDay, turnOf } from "./calendar";

const prague = (iso: string) => new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)).replace(/\u00a0/g, " ");

describe("kalendář turnaje", () => {
  const dates = carpDates(2026);

  it("pozvánky chodí jen přes den", () => {
    const at = (hour: string) => canInvite(new Date(`2026-12-23T${hour}Z`));
    expect(["07:30:00", "08:00:00", "19:30:00", "20:00:00", "23:30:00"].map(at)).toEqual([false, true, true, false, false]);
  });

  it("pozvánky, uzávěrka a výkopy sedí v pražském čase", () => {
    expect([dates.inviteAt, dates.deadlineAt].map(prague)).toEqual(["23. 12. 09:00", "26. 12. 20:00"]);
    expect([0, 1, 2, 3, 4, 5].map((round) => prague(kickoffFor(dates.firstDay, "group", round).at)))
      .toEqual(["27. 12. 12:00", "27. 12. 18:00", "28. 12. 12:00", "28. 12. 18:00", "29. 12. 12:00", "29. 12. 18:00"]);
    expect((["r16", "qf", "scale", "sf", "third", "final"] as const).map((stage) => prague(kickoffFor(dates.firstDay, stage).at)))
      .toEqual(["30. 12. 12:00", "30. 12. 18:00", "30. 12. 18:00", "1. 1. 12:00", "1. 1. 18:00", "1. 1. 18:00"]);
  });

  it("první zápas dne je ten v poledne, druhý ten v 18:00", () => {
    const turn = (stage: Parameters<typeof kickoffFor>[1], round?: number) => { const { day, at } = kickoffFor(dates.firstDay, stage, round); return turnOf({ play_day: day, kickoff_at: at }); };
    expect([turn("group", 2), turn("group", 3), turn("r16"), turn("scale"), turn("sf"), turn("final")]).toEqual([1, 2, 1, 2, 1, 2]);
  });

  it("hraje se jen ve svátečním volnu ligy a na Silvestra je klid", () => {
    expect(playDays(dates.firstDay)).toEqual(["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2027-01-01"]);
    for (const day of playDays(dates.firstDay)) expect(isHolidayBreak(new Date(`${day}T17:00:00Z`)), day).toBe(true);
    expect(restDay(dates.firstDay)).toBe("2026-12-31");
    expect(finalDay(dates.firstDay)).toBe("2027-01-01");
    expect(pragueDay(new Date("2026-12-26T23:30:00Z"))).toBe("2026-12-27");
  });
});

describe("den a čas do věty", () => {
  it("ve 12:00, ale v 18:00", () => {
    expect([atTime("2026-12-27T11:00:00.000Z"), atTime("2026-12-27T17:00:00.000Z")]).toEqual(["ve 12:00", "v 18:00"]);
  });

  it("28. a 29. prosince 2026 je pondělí a úterý, za rok jinak", () => {
    expect([onWeekday("2026-12-28"), onWeekday("2026-12-29"), onWeekday("2027-12-29")]).toEqual(["v pondělí", "v úterý", "ve středu"]);
  });
});
