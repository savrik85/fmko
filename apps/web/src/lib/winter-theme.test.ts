import { describe, expect, it } from "vitest";
import { isWinterSeason } from "./winter-theme";

describe("zimní kabát podle kalendáře", () => {
  it("platí od prosince do konce února", () => {
    expect(isWinterSeason(new Date("2026-12-01T11:00:00Z"))).toBe(true);
    expect(isWinterSeason(new Date("2027-01-15T11:00:00Z"))).toBe(true);
    expect(isWinterSeason(new Date("2027-02-28T11:00:00Z"))).toBe(true);
  });

  it("mimo zimu se nenasadí", () => {
    expect(isWinterSeason(new Date("2026-11-30T11:00:00Z"))).toBe(false);
    expect(isWinterSeason(new Date("2027-03-01T11:00:00Z"))).toBe(false);
    expect(isWinterSeason(new Date("2026-07-15T11:00:00Z"))).toBe(false);
  });

  it("měsíc se láme o půlnoci v Praze, ne v UTC", () => {
    // 30. 11. 23:30 UTC je v Praze už 1. 12. 00:30.
    expect(isWinterSeason(new Date("2026-11-30T23:30:00Z"))).toBe(true);
    // 28. 2. 23:30 UTC je v Praze už 1. 3.
    expect(isWinterSeason(new Date("2027-02-28T23:30:00Z"))).toBe(false);
  });
});
