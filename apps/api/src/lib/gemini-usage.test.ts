import { describe, expect, it } from "vitest";
import { billedTokens, costCzk, pragueDay, priceFor, USD_CZK } from "./gemini-usage";

describe("ceník Gemini", () => {
  it("do konce roku 2026 platí starší cena, od 1. 1. 2027 dvojnásobná", () => {
    expect(priceFor("gemini-3.8-flash", "2026-12-31")).toMatchObject({ inputUsd: 0.75, outputUsd: 3.75 });
    expect(priceFor("gemini-3.8-flash", "2027-01-01")).toMatchObject({ inputUsd: 1.5, outputUsd: 7.5 });
    expect(priceFor("gemini-3.8-flash-tts", "2026-12-21")).toMatchObject({ inputUsd: 0.5, outputUsd: 9 });
  });

  it("model bez ceníku nemá cenu ani koruny", () => {
    expect(priceFor("gemini-9-ultra", "2026-12-21")).toBeNull();
    expect(costCzk("gemini-9-ultra", "2026-12-21", 1000, 1000)).toBeNull();
  });

  it("koruny = tokeny × cena za milion × kurz", () => {
    const czk = costCzk("gemini-3.8-flash", "2026-12-21", 1_000_000, 1_000_000);
    expect(czk).toBeCloseTo((0.75 + 3.75) * USD_CZK, 6);
  });
});

describe("účtované tokeny", () => {
  it("přemýšlení se platí jako výstup", () => {
    expect(billedTokens({ promptTokenCount: 800, candidatesTokenCount: 120, thoughtsTokenCount: 300 }))
      .toEqual({ input: 800, output: 420 });
  });

  it("odpověď bez usageMetadata je nula, ne chyba", () => {
    expect(billedTokens(undefined)).toEqual({ input: 0, output: 0 });
  });
});

describe("pražský den", () => {
  it("půl hodiny před půlnocí UTC je v Praze už další den", () => {
    expect(pragueDay(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(pragueDay(new Date("2026-12-21T10:00:00Z"))).toBe("2026-12-21");
  });
});
