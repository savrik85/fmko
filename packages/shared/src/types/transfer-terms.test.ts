import { describe, it, expect } from "vitest";
import { transferTermsError, transferSchedule, sellOnShare, formatTermsSummary, termsFromRow, maxInstallmentsFor, minAmountForInstallments, arrivalWindow, arrivalError, arrivalLabel, parseArrival } from "./transfer-terms";

const nb = (s: string) => s.replace(/ /g, " ");

describe("podmínky přestupu", () => {
  it("jednorázová platba je platná a záloha je celá cena", () => {
    const t = { amount: 45_000, upfrontPct: 100, installments: 0, sellOnPct: 0 };
    expect(transferTermsError(t)).toBeNull();
    expect(transferSchedule(t)).toMatchObject({ upfront: 45_000, installments: 0, remainingAfterUpfront: 0 });
  });

  it("záloha + splátky dávají přesně cenu, poslední splátka doplatí zbytek", () => {
    const s = transferSchedule({ amount: 45_001, upfrontPct: 30, installments: 3, sellOnPct: 0 });
    expect(s.upfront).toBe(13_500);
    expect(s.upfront + s.installmentAmount * 2 + s.lastInstallment).toBe(45_001);
    expect(s.lastInstallment).toBeGreaterThanOrEqual(s.installmentAmount);
  });

  it.each([
    [{ amount: 1000, upfrontPct: 5, installments: 3, sellOnPct: 0 }],
    [{ amount: 1000, upfrontPct: 50, installments: 0, sellOnPct: 0 }],
    [{ amount: 1000, upfrontPct: 100, installments: 3, sellOnPct: 0 }],
    [{ amount: 1000, upfrontPct: 50, installments: 21, sellOnPct: 0 }],
    [{ amount: 1000, upfrontPct: 50, installments: 1, sellOnPct: 0 }],
    [{ amount: 1000, upfrontPct: 100, installments: 0, sellOnPct: 55 }],
    [{ amount: 1000, upfrontPct: 100, installments: 0, sellOnPct: 12 }],
  ])("neplatné podmínky odmítne: %j", (t) => {
    expect(transferTermsError(t)).not.toBeNull();
  });

  it("splátka nesmí klesnout pod 500 Kč", () => {
    expect(transferTermsError({ amount: 2, upfrontPct: 30, installments: 11, sellOnPct: 0 })).toMatch(/^Na splátky jde až od ceny 1.500 Kč\.$/);
    expect(transferTermsError({ amount: 7_300, upfrontPct: 30, installments: 10, sellOnPct: 0 })).toBeNull(); // 511 Kč
    expect(transferTermsError({ amount: 7_300, upfrontPct: 30, installments: 11, sellOnPct: 0 }))
      .toBe("Splátka musí být aspoň 500 Kč. Při téhle ceně a záloze jde nejvýš 10 splátek.");
    expect(maxInstallmentsFor(60_000, 30)).toBe(20);
    expect(maxInstallmentsFor(1_400, 30)).toBe(0);
    expect(minAmountForInstallments(30)).toBe(1_500);
    expect(maxInstallmentsFor(minAmountForInstallments(30), 30)).toBe(2);
  });

  it("procenta z prodeje zaokrouhlí na koruny", () => {
    expect(sellOnShare(60_000, 15)).toBe(9_000);
    expect(sellOnShare(10_001, 15)).toBe(1_500);
  });

  it("souhrn podmínek", () => {
    expect(nb(formatTermsSummary({ amount: 45_000, upfrontPct: 30, installments: 3, sellOnPct: 15 })))
      .toBe("45 000 Kč · záloha 13 500 + 3× 10 500 · 15 % z dalšího prodeje");
    expect(nb(formatTermsSummary({ amount: 45_000, upfrontPct: 100, installments: 0, sellOnPct: 0 }))).toBe("45 000 Kč");
  });

  it("starý řádek bez sloupců je jednorázová platba", () => {
    expect(termsFromRow({}, 5000)).toEqual({ amount: 5000, upfrontPct: 100, installments: 0, sellOnPct: 0 });
  });
});

describe("kdy hráč přijde", () => {
  const window = arrivalWindow("2026-12-29T16:00:00.000Z", "2027-03-15T17:00:00.000Z");

  it("nejdřív za sedm dní, nejpozději poslední den sezóny", () => {
    expect(window).toEqual({ earliest: "2027-01-05", latest: "2027-03-15" });
  });

  it("po konci sezóny ani bez známého konce sezóny pozdější příchod nejde", () => {
    expect(arrivalWindow("2027-03-16T16:00:00.000Z", "2027-03-15T17:00:00.000Z")).toBeNull();
    expect(arrivalWindow("2026-12-29T16:00:00.000Z", null)).toBeNull();
    expect(arrivalError("season", null)).toBe("Sezóna už skončila, hráč může přijít jen hned.");
    expect(arrivalError(null, null)).toBeNull();
  });

  it("hlídá den příchodu", () => {
    expect(arrivalError(null, window)).toBeNull();
    expect(arrivalError("season", window)).toBeNull();
    expect(arrivalError("2027-01-05", window)).toBeNull();
    expect(arrivalError("2027-03-15", window)).toBeNull();
    expect(arrivalError("2027-01-04", window)).toBe("Hráč může přijít nejdřív 5. ledna, nebo hned.");
    expect(arrivalError("2027-03-16", window)).toBe("Sezóna končí 15. března. Na pozdější příchod zvol „po sezóně“.");
  });

  it("v posledním týdnu sezóny zbývá jen příchod po sezóně", () => {
    const last = arrivalWindow("2027-03-12T16:00:00.000Z", "2027-03-15T17:00:00.000Z");
    expect(arrivalError("season", last)).toBeNull();
    expect(arrivalError("2027-03-14", last)).toBe("Sezóna končí 15. března, hráč může přijít jen hned, nebo po sezóně.");
  });

  it("z těla požadavku pozná jen platný den", () => {
    expect(parseArrival(undefined)).toEqual({ ok: true, arrival: null });
    expect(parseArrival("")).toEqual({ ok: true, arrival: null });
    expect(parseArrival("season")).toEqual({ ok: true, arrival: "season" });
    expect(parseArrival("2027-01-12")).toEqual({ ok: true, arrival: "2027-01-12" });
    for (const bad of ["2027-02-30", "12. 1.", "zítra", 5, {}]) expect(parseArrival(bad)).toEqual({ ok: false });
  });

  it("popíše termín a ukáže ho v souhrnu podmínek", () => {
    expect([null, "season", "2027-01-12"].map(arrivalLabel)).toEqual(["hned", "po sezóně", "12. ledna"]);
    const base = { amount: 45_000, upfrontPct: 100, installments: 0, sellOnPct: 0 };
    expect(nb(formatTermsSummary({ ...base, arrival: "2027-01-12" }))).toBe("45 000 Kč · hráč přijde 12. ledna");
    expect(nb(formatTermsSummary({ ...base, arrival: "season" }))).toBe("45 000 Kč · hráč přijde po sezóně");
    expect(nb(formatTermsSummary({ ...base, arrival: null }))).toBe("45 000 Kč");
    expect(termsFromRow({ arrival: "season" }, 10).arrival).toBe("season");
    expect(termsFromRow({}, 10).arrival ?? null).toBeNull();
  });
});
