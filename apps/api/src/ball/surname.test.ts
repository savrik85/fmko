import { describe, expect, it } from "vitest";
import { mentions } from "./surname";

describe("příjmení v textu", () => {
  it("pozná příjmení ve všech pádech", () => {
    const forms: Record<string, string[]> = {
      "Dvořák": ["Dvořák", "Dvořáka", "Dvořákovi", "Dvořákem", "Dvořáku", "dvoraka"],
      "Vaněk": ["Vaňka", "Vaňkovi", "Vaňkem", "Vaněk"],
      "Němec": ["Němce", "Němcem"],
      "Růžička": ["Růžičky", "Růžičkou", "Růžičkovi", "Růžičko"],
      "Hora": ["Horu", "Horou", "Horovi"],
      "Veselý": ["Veselého", "Veselému", "Veselým"],
      "Krejčí": ["Krejčího", "Krejčím"],
      "Jun": ["Juna", "Junovi"],
      "Nguyễn": ["Nguyễna", "Nguyễn"],
      "Kozłowski": ["Kozłowského", "Kozlowski"],
      "Hải Nguyễn": ["Hải Nguyễn"],
    };
    for (const [name, list] of Object.entries(forms)) for (const form of list) expect(mentions(`Tančil tam ${form}, a to pořádně.`, name), `${name} → ${form}`).toBe(true);
  });

  it("nesplete podobná slova a jiná příjmení", () => {
    expect(mentions("Marek Jungvirt tančil.", "Jun")).toBe(false);
    expect(mentions("Bylo to o Vánocích.", "Vaněk")).toBe(false);
    expect(mentions("Horší to být nemohlo.", "Hora")).toBe(false);
    expect(mentions("Novotný tančil.", "Novák")).toBe(false);
    expect(mentions("Nic se nestalo.", "")).toBe(false);
  });
});
