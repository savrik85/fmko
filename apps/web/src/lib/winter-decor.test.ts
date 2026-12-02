import { describe, expect, it } from "vitest";
import { winterDecorFor, winterGreetingText } from "./winter-decor";

/** Poledne v Praze daného dne. */
const day = (iso: string) => new Date(`${iso}T11:00:00Z`);

describe("zimní výzdoba podle kalendáře", () => {
  it("před první adventní nedělí se nekreslí", () => {
    expect(winterDecorFor(day("2026-11-28"))).toBeNull();
    expect(winterDecorFor(day("2026-07-15"))).toBeNull();
  });

  it("svíčky přibývají po adventních nedělích", () => {
    expect(winterDecorFor(day("2026-11-29"))?.advent?.candlesLit).toBe(1);
    expect(winterDecorFor(day("2026-12-02"))?.advent?.candlesLit).toBe(1);
    expect(winterDecorFor(day("2026-12-06"))?.advent?.candlesLit).toBe(2);
    expect(winterDecorFor(day("2026-12-13"))?.advent?.candlesLit).toBe(3);
    expect(winterDecorFor(day("2026-12-20"))?.advent?.candlesLit).toBe(4);
    expect(winterDecorFor(day("2026-12-23"))?.advent?.greeting).toBe("advent");
  });

  it("Štědrý den v neděli je čtvrtá adventní neděle", () => {
    expect(winterDecorFor(day("2023-12-03"))?.advent?.candlesLit).toBe(1);
    expect(winterDecorFor(day("2023-12-02"))).toBeNull();
  });

  it("o svátcích přeje, po nich PF do Tří králů", () => {
    const eve = winterDecorFor(day("2026-12-24"))?.advent;
    expect(eve && winterGreetingText(eve)).toBe("Veselé Vánoce");
    const after = winterDecorFor(day("2026-12-27"))?.advent;
    expect(after && winterGreetingText(after)).toBe("PF 2027");
    const epiphany = winterDecorFor(day("2027-01-06"))?.advent;
    expect(epiphany && winterGreetingText(epiphany)).toBe("PF 2027");
  });

  it("po Třech králích zůstává jen sníh, od března nic", () => {
    expect(winterDecorFor(day("2027-01-07"))).toEqual({ advent: null });
    expect(winterDecorFor(day("2027-02-28"))).toEqual({ advent: null });
    expect(winterDecorFor(day("2027-03-01"))).toBeNull();
  });

  it("den se láme o půlnoci v Praze, ne v UTC", () => {
    // 28. 11. 23:30 UTC je v Praze už 29. 11. 00:30, první adventní neděle.
    expect(winterDecorFor(new Date("2026-11-28T23:30:00Z"))?.advent?.candlesLit).toBe(1);
  });
});
