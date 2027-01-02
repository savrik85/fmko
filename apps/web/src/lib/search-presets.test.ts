// Spouští se z kořene repa: npx vitest run --root apps/web src/lib/search-presets.test.ts
import { describe, expect, it } from "vitest";
import { DEFAULT_SEARCH_FILTERS, MAX_SEARCH_PRESETS, addPreset, isDefaultSearch, matchingPreset, removePreset, type SearchFilters, type SearchPreset } from "./search-presets";

const filters = (change: Partial<SearchFilters> = {}): SearchFilters => ({ ...DEFAULT_SEARCH_FILTERS, ...change });
const preset = (name: string, change: Partial<SearchFilters> = {}): SearchPreset => ({ name, ...filters(change) });

describe("uložené filtry hledání", () => {
  it("prázdné hledání není co ukládat, samotné mezery ve jménu taky ne", () => {
    expect(isDefaultSearch(filters())).toBe(true);
    expect(isDefaultSearch(filters({ query: "  " }))).toBe(true);
    expect(isDefaultSearch(filters({ pos: "DEF" }))).toBe(false);
    expect(isDefaultSearch(filters({ leagues: "all" }))).toBe(false);
  });

  it("pozná, který uložený filtr je právě nastavený, i když jsou ligy vybrané v jiném pořadí", () => {
    const presets = [preset("Obránci", { pos: "DEF" }), preset("Dvě ligy", { leagues: ["a", "b"] })];
    expect(matchingPreset(presets, filters({ pos: "DEF" }))?.name).toBe("Obránci");
    expect(matchingPreset(presets, filters({ leagues: ["b", "a"] }))?.name).toBe("Dvě ligy");
    expect(matchingPreset(presets, filters({ leagues: ["a"] }))).toBeNull();
    expect(matchingPreset(presets, filters({ pos: "DEF", minRating: 50 }))).toBeNull();
  });

  it("nový filtr přidá na konec, stejný název přepíše na místě", () => {
    const first = addPreset([], " Obránci ", filters({ pos: "DEF" }));
    expect(first).toEqual({ presets: [preset("Obránci", { pos: "DEF" })] });
    const two = [preset("Obránci", { pos: "DEF" }), preset("Brankáři", { pos: "GK" })];
    expect(addPreset(two, "obránci", filters({ pos: "DEF", minRating: 60 }))).toEqual({
      presets: [preset("obránci", { pos: "DEF", minRating: 60 }), two[1]],
    });
  });

  it("bez názvu nebo nad strop řekne proč, nic potichu nezahodí", () => {
    expect(addPreset([], "  ", filters({ pos: "DEF" }))).toHaveProperty("error");
    const full = Array.from({ length: MAX_SEARCH_PRESETS }, (_, i) => preset(`Filtr ${i}`));
    expect(addPreset(full, "Další", filters({ pos: "DEF" }))).toHaveProperty("error");
    expect(addPreset(full, "Filtr 3", filters({ pos: "DEF" }))).toHaveProperty("presets");
  });

  it("smaže jen vybraný", () => {
    const two = [preset("Obránci"), preset("Brankáři")];
    expect(removePreset(two, "Obránci")).toEqual([two[1]]);
  });
});
