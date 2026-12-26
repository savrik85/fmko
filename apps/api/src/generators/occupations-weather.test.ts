import { describe, expect, it } from "vitest";
import { OCCUPATIONS, getOccupationByName, pickProfessionalExcuse } from "./occupations";
import { createRng } from "./rng";

const POCASI = ["sunny", "cloudy", "rain", "wind", "snow"] as const;

/**
 * Výmluvy se váží na TOTÉŽ počasí, které hráč vidí v předpovědi u zápasu.
 * Vlastní kalendář mít nesmí — jinak by spoluhráč sháněl seno, zatímco venku
 * sněží, a hra by si v jedné zprávě protiřečila.
 */
describe("profesní výmluvy podle počasí", () => {
  it("správce hřiště ve sněhu odklízí, na slunci zalévá", () => {
    const s = getOccupationByName("Správce hřiště")!;
    const snowTexts = new Set(Array.from({ length: 60 }, (_, i) => pickProfessionalExcuse(createRng(i), s, { weather: "snow" })));
    const sunTexts = new Set(Array.from({ length: 60 }, (_, i) => pickProfessionalExcuse(createRng(i), s, { weather: "sunny", temperature: 22 })));
    expect([...snowTexts].some((t) => t.includes("sníh"))).toBe(true);
    expect([...sunTexts].some((t) => t.includes("zalít"))).toBe(true);
    expect([...snowTexts].some((t) => t.includes("zalít"))).toBe(false);
  });

  it("výmluva vázaná na počasí se za jiného nikdy neobjeví", () => {
    for (const occ of OCCUPATIONS) {
      for (const w of POCASI) {
        const pickedTexts = new Set(Array.from({ length: 120 }, (_, i) => pickProfessionalExcuse(createRng(i), occ, { weather: w })));
        for (const e of occ.excuses) {
          if (e.weather && !e.weather.includes(w)) {
            expect(pickedTexts.has(e.text), `${occ.name} / ${w}: ${e.text}`).toBe(false);
          }
        }
      }
    }
  });

  it("každé povolání má univerzální výmluvu, fallback nesmí být prázdný", () => {
    for (const occ of OCCUPATIONS) {
      expect(occ.excuses.some((e) => !e.weather && !e.climate), occ.name).toBe(true);
    }
  });

  it("za každého počasí se u každého povolání něco vybere", () => {
    for (const occ of OCCUPATIONS) {
      for (const w of POCASI) {
        expect(pickProfessionalExcuse(createRng(1), occ, { weather: w }).trim().length, `${occ.name}/${w}`).toBeGreaterThan(5);
      }
    }
  });

  it("žně, seno a stáčení medu nechodí v zimě", () => {
    for (const occ of OCCUPATIONS) {
      const winter = Array.from({ length: 200 }, (_, i) => pickProfessionalExcuse(createRng(i), occ, { weather: "cloudy", temperature: 0 }));
      for (const text of winter) expect(text, occ.name).not.toMatch(/žně|seno musí|točím med|stáčet med|česat jablka|zahrádka je narvaná|sekám od rána/i);
    }
  });

  it("stejné povolání má aspoň devět výmluv, které platí kdykoli", () => {
    for (const occ of OCCUPATIONS) {
      const texts = new Set(Array.from({ length: 600 }, (_, i) => pickProfessionalExcuse(createRng(i), occ)));
      expect(texts.size, occ.name).toBeGreaterThanOrEqual(9);
    }
  });

  it("bez počasí se pořád vybere něco smysluplného", () => {
    for (const occ of OCCUPATIONS) {
      expect(pickProfessionalExcuse(createRng(1), occ).trim().length, occ.name).toBeGreaterThan(5);
    }
  });

  it("aspoň dvacet povolání na počasí reaguje", () => {
    expect(OCCUPATIONS.filter((o) => o.excuses.some((e) => e.weather)).length).toBeGreaterThanOrEqual(20);
  });

  it("žádná výmluva se neváže na měsíc, vlastní kalendář je zakázaný", () => {
    for (const occ of OCCUPATIONS) {
      for (const e of occ.excuses) {
        expect((e as unknown as Record<string, unknown>).months, `${occ.name}: ${e.text}`).toBeUndefined();
      }
    }
  });
});
