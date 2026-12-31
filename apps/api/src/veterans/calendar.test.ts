import { describe, expect, it } from "vitest";
import { kickoffAt, playDays, veteranDates } from "./calendar";

describe("termíny Ligy veteránů", () => {
  it("volba 7 dní, nominace dalších 7 dní, první zápas v sobotu", () => {
    const d = veteranDates(new Date("2027-02-08T09:00:00Z"));
    expect(d.votingEndsAt).toBe("2027-02-15T19:00:00.000Z");
    expect(d.nominationEndsAt).toBe("2027-02-22T19:00:00.000Z");
    expect(d.firstDay).toBe("2027-02-27");
  });

  it("mezi nominací a prvním zápasem mají kluby aspoň čtyři dny na rozmyšlenou", () => {
    for (let i = 0; i < 7; i++) {
      const start = new Date(Date.UTC(2027, 1, 8 + i, 9));
      const d = veteranDates(start);
      const day = new Date(`${d.firstDay}T12:00:00Z`);
      expect(day.getUTCDay()).toBe(6);
      const gapDays = (day.getTime() - Date.parse(d.nominationEndsAt)) / 86_400_000;
      expect(gapDays).toBeGreaterThan(3.5);
      expect(gapDays).toBeLessThan(11);
    }
  });

  it("výkop je v 15:30 pražského času, v zimě i po změně času", () => {
    expect(kickoffAt("2027-02-27")).toBe("2027-02-27T14:30:00.000Z");
    expect(kickoffAt("2027-04-03")).toBe("2027-04-03T13:30:00.000Z");
  });

  it("hraje se každou volnou sobotu, obsazené dny a vánoční přestávka se vynechají", () => {
    expect(playDays("2027-02-27", 3, new Set())).toEqual(["2027-02-27", "2027-03-06", "2027-03-13"]);
    expect(playDays("2027-02-27", 3, new Set(["2027-03-06"]))).toEqual(["2027-02-27", "2027-03-13", "2027-03-20"]);
    expect(playDays("2026-12-19", 2, new Set())).toEqual(["2026-12-19", "2027-01-09"]);
  });

  it("pro zkoušku jdou lhůty zkrátit", () => {
    const d = veteranDates(new Date("2026-12-31T15:00:00Z"), { votingDays: 1, nominationDays: 1 });
    expect(d.votingEndsAt).toBe("2027-01-01T19:00:00.000Z");
    expect(d.nominationEndsAt).toBe("2027-01-02T19:00:00.000Z");
    expect(d.firstDay).toBe("2027-01-09");
  });
});
