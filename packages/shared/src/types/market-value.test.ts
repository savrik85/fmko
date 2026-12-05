import { afterEach, describe, it, expect } from "vitest";
import { currentMarketLevels, DEFAULT_MARKET_LEVELS, marketValue, setMarketLevels } from "./market-value";

afterEach(() => setMarketLevels(DEFAULT_MARKET_LEVELS));

describe("tržní hodnota", () => {
  it("mladý je dražší, veterán levnější, brankář nejlevnější", () => {
    expect(marketValue(45, 19, "MID")).toBeGreaterThan(marketValue(45, 27, "MID") * 2.5);
    expect(marketValue(45, 35, "MID")).toBeLessThan(marketValue(45, 27, "MID") * 0.35);
    expect(marketValue(45, 27, "GK")).toBeLessThan(marketValue(45, 27, "DEF"));
  });

  it("úroveň cen k 5. 12.: hráči od 22 let o 26 % výš než v říjnu, mladí beze změny", () => {
    // Říjnový vzorec: útočník 26 let, hodnocení 61 = 58 000; záložník 28 let, 65 = 112 100.
    expect(marketValue(61, 26, "FWD")).toBe(73_100);
    expect(marketValue(65, 28, "MID")).toBe(141_300);
    expect(marketValue(56, 18, "DEF")).toBe(174_600);
  });

  it("mezi 21 a 22 lety cena skočí: do 21 let hráč může hrát za U21", () => {
    expect(marketValue(50, 21, "MID")).toBeGreaterThan(marketValue(50, 22, "MID") * 4);
  });

  it("nejlepší mladí nesplývají na jedné ceně a nikdo nestojí víc než nejdražší přestup", () => {
    const byRating = [60, 64, 68, 70, 73, 77].map((rating) => marketValue(rating, 20, "DEF"));
    for (let i = 1; i < byRating.length; i++) expect(byRating[i]).toBeGreaterThan(byRating[i - 1]);
    expect(marketValue(70, 21, "DEF")).toBeGreaterThan(285_000);
    expect(marketValue(70, 21, "DEF")).toBeLessThan(295_000);
    expect(marketValue(99, 18, "MID")).toBe(DEFAULT_MARKET_LEVELS.topSale);
    expect(marketValue(1, 40, "GK")).toBe(500);
  });
});

describe("úroveň cen z posledních přestupů", () => {
  it("posune mladé a starší zvlášť", () => {
    const young = marketValue(45, 19, "MID");
    const senior = marketValue(45, 27, "MID");
    setMarketLevels({ ...DEFAULT_MARKET_LEVELS, senior: DEFAULT_MARKET_LEVELS.senior * 1.1 });
    expect(marketValue(45, 19, "MID")).toBe(young);
    expect(marketValue(45, 27, "MID") / senior).toBeCloseTo(1.1, 1);
  });

  it("nesmyslné hodnoty se nepoužijí", () => {
    for (const bad of [null, {}, { young: 0, senior: 1, topSale: 1 }, { young: NaN, senior: 1.4, topSale: 331_000 }, { young: "6", senior: 1.4, topSale: 331_000 }]) {
      expect(setMarketLevels(bad)).toBe(false);
      expect(currentMarketLevels()).toEqual(DEFAULT_MARKET_LEVELS);
    }
  });
});
