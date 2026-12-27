import { describe, expect, it } from "vitest";
import { mentions, sighting } from "./surname";

describe("příjmení v textu", () => {
  it("pozná příjmení ve všech pádech", () => {
    const forms: Record<string, string[]> = {
      "Dvořák": ["Dvořák", "Dvořáka", "Dvořákovi", "Dvořákem", "Dvořáku", "Dvořákův", "dvoraka"],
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

describe("jméno v běžné větě", () => {
  const seen = (text: string, name: string, avoid: string[] = []) => sighting(text, name, avoid);

  it("obyčejné slovo není příjmení", () => {
    for (const [text, name] of [["Málem spadl, málem brečel.", "Jan Malý"], ["Tančil jako král plesu.", "Jan Král"], ["Byl veselý až do rána.", "Jan Veselý"], ["Dal si tři černá piva.", "Jan Černý"]]) {
      expect(seen(text, name), text).not.toBe("sure");
    }
    expect(seen("Tančil jako král plesu.", "Jan Král")).toBeNull();
  });

  it("velké písmeno uvnitř věty nebo křestní jméno u příjmení stačí, začátek věty ne", () => {
    expect(seen("Usnul tam Král i s kabátem.", "Jan Král")).toBe("sure");
    expect(seen("Jan Král usnul.", "Jan Král")).toBe("sure");
    expect(seen("Karlem Malým to otřáslo.", "Karel Malý")).toBe("sure");
    expect(seen("Trenér Král usnul.", "Josef Král", [])).toBe("sure");
    expect(seen("Král usnul.", "Jan Král")).toBe("maybe");
    expect(seen("Nic nebylo. „Malý pivo,“ řekl.", "Jan Malý")).toBe("maybe");
  });

  it("jméno klubu není příjmení", () => {
    expect(seen("Tančil tam kluk z Vlachova Březí.", "Jan Vlach", ["FC Rohde Vlachovo Březí"])).toBe("maybe");
    expect(seen("Tančil tam Vlach z Vlachova Březí.", "Jan Vlach", ["FC Rohde Vlachovo Březí"])).toBe("sure");
    expect(seen("Přišel i kluk z Lhoty.", "Jan Lhota", ["SK Lhota"])).toBe("maybe");
  });

  it("trenér, který se v profilu píše malým písmenem, se taky pozná", () => {
    expect(seen("Usnul tam pepa z baru.", "pepa")).toBe("maybe");
    expect(seen("trenér pepa usnul.", "pepa")).toBe("sure");
  });
});
