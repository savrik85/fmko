/** V čem se hráč U21 áčku vyrovná a co mu chybí, řečeno slovy, bez čísel. */
import { describe, expect, it } from "vitest";
import { strongText, traitsOf, weakText, without, type Traits } from "./u21-coach-traits";

const BAR = 65;
const FIELD = ["speed", "technique", "shooting", "passing", "heading", "defense", "stamina", "strength", "vision", "creativity"];
const KEEPER = ["goalkeeping", "defense", "speed", "heading", "creativity"];
const skills = (set: Record<string, number>, rest = 60) => ({ ...Object.fromEntries([...FIELD, "goalkeeping"].map((key) => [key, rest])), ...set });

describe("co hráč umí a co mu chybí", () => {
  it("chválí nejvýš dvě vlastnosti, kterými se áčku vyrovná, nejlepší první", () => {
    // Skutečný obránce z produkce: hodnocení 58, do základu je potřeba 65.
    const real = { strength: 78, stamina: 95, shooting: 75, speed: 61, heading: 55, defense: 53, passing: 48, technique: 43, vision: 38, creativity: 45 };
    expect(traitsOf("DEF", real, BAR)).toEqual({ keeper: false, strong: ["stamina", "strength"], weak: "vision" });
    expect(traitsOf("MID", skills({ passing: 65 }), BAR).strong).toEqual(["passing"]);
    expect(traitsOf("MID", skills({ passing: 64 }), BAR).strong).toEqual([]);
  });

  it("nechválí ani nevytýká to, co na svém postu nepotřebuje", () => {
    // Střelba obránci nepomůže a že nevymyslí šanci, mu žádný trenér nevyčte.
    const defender = traitsOf("DEF", skills({ shooting: 90, creativity: 10, technique: 12, heading: 50 }), BAR);
    expect(defender).toEqual({ keeper: false, strong: [], weak: "heading" });
    expect(traitsOf("FWD", skills({ shooting: 90, defense: 5, goalkeeping: 1, stamina: 50 }), BAR)).toMatchObject({ strong: ["shooting"], weak: null });
  });

  it("vytýká to, co ho na jeho postu stojí nejvíc, a kousek pod laťkou slabina není", () => {
    // Hlavičky obránce váží víc než přehled, i když v přehledu ztrácí o něco víc.
    expect(traitsOf("DEF", skills({ heading: 50, vision: 47 }), BAR).weak).toBe("heading");
    expect(traitsOf("DEF", skills({ heading: 50, vision: 30 }), BAR).weak).toBe("vision");
    expect(traitsOf("DEF", skills({}, 60), BAR).weak).toBeNull();
    expect(traitsOf("DEF", skills({}, 59), BAR).weak).not.toBeNull();
  });

  it("o brankáři mluví jako o brankáři", () => {
    const keeper = traitsOf("GK", skills({ goalkeeping: 70, heading: 40, shooting: 99, stamina: 99 }), BAR);
    expect(keeper).toEqual({ keeper: true, strong: ["goalkeeping"], weak: "heading" });
    expect(strongText(keeper, 0)).toBe("chytá výborně");
    expect(weakText(keeper, 0)).toBe("centry mu dělají potíže");
  });

  it("vlastnost, kterou o hráči nezná, vynechá", () => {
    expect(traitsOf("MID", { passing: 70 }, BAR)).toEqual({ keeper: false, strong: ["passing"], weak: null });
    expect(traitsOf("MID", {}, BAR)).toEqual({ keeper: false, strong: [], weak: null });
  });

  it("když nic nevyčnívá, nic si nevymýšlí", () => {
    const plain: Traits = { keeper: false, strong: [], weak: null };
    expect(strongText(plain, 0)).toBe("umí od všeho trochu");
    expect(strongText({ ...plain, keeper: true }, 0)).toBe("chytá slušně");
    expect(weakText(plain, 0)).toBe("chybějí mu zkušenosti");
  });

  it("co řekl o jednom hráči, u druhého neopakuje, když má o kom říct i něco jiného", () => {
    const both: Traits = { keeper: false, strong: ["stamina", "strength"], weak: null };
    expect(without(both, "stamina").strong).toEqual(["strength", "stamina"]);
    expect(without(both, "speed").strong).toEqual(["stamina", "strength"]);
    expect(without({ ...both, strong: ["stamina"] }, "stamina").strong).toEqual(["stamina"]);
  });

  it("každou vlastnost umí říct dvěma způsoby, bez čísel a tak, aby šla za jméno i za „a“", () => {
    for (const [keeper, keys] of [[false, FIELD], [true, KEEPER]] as const) {
      const said = keys.flatMap((key) => [0, 1].flatMap((pick) => [strongText({ keeper, strong: [key], weak: null }, pick), weakText({ keeper, strong: [], weak: key }, pick)]));
      expect(new Set(said).size).toBe(keys.length * 4);
      for (const text of said) {
        expect(text).toMatch(/^\p{Ll}/u);
        expect(text).not.toMatch(/\d|hodnocen|undefined|[.{}–—]| {2}/);
      }
    }
    expect(strongText({ keeper: false, strong: ["stamina", "strength"], weak: null }, 0)).toBe("vydrží běhat až do konce a je silný v soubojích");
    expect(strongText({ keeper: false, strong: ["stamina", "strength"], weak: null }, 0, 1)).toBe("vydrží běhat až do konce");
  });
});
