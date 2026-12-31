import { describe, expect, it } from "vitest";
import { isNewYearsDay } from "./new-year";

describe("novoroční přání podle kalendáře", () => {
  it("platí celý 1. leden v Praze", () => {
    expect(isNewYearsDay(new Date("2027-01-01T00:00:00+01:00"))).toBe(true);
    expect(isNewYearsDay(new Date("2027-01-01T23:59:59+01:00"))).toBe(true);
  });

  it("na Silvestra a 2. ledna neplatí", () => {
    expect(isNewYearsDay(new Date("2026-12-31T23:59:59+01:00"))).toBe(false);
    expect(isNewYearsDay(new Date("2027-01-02T00:00:00+01:00"))).toBe(false);
  });
});
