import { describe, expect, it } from "vitest";
import { isChristmasOpen } from "./christmas";

describe("vánoční stránka podle kalendáře", () => {
  it("platí do poslední vteřiny Štědrého dne v Praze", () => {
    expect(isChristmasOpen(new Date("2026-12-18T12:00:00Z"))).toBe(true);
    expect(isChristmasOpen(new Date("2026-12-24T23:59:59+01:00"))).toBe(true);
  });

  it("o půlnoci na 25. 12. skončí", () => {
    expect(isChristmasOpen(new Date("2026-12-25T00:00:00+01:00"))).toBe(false);
    expect(isChristmasOpen(new Date("2027-01-02T12:00:00Z"))).toBe(false);
  });
});
