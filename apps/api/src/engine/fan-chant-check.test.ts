/**
 * Kontrola chorálů, které se už zpívají.
 *
 * Texty jsou skutečné, z klubových webů z prosince 2026. Vadné musí pryč, ostatním se
 * nesmí nic stát: každá zbytečná výměna stojí novou nahrávku.
 */
import { describe, expect, it } from "vitest";
import { chantFault, isSameChant, unknownShout, withoutNames } from "./fan-chant-check";

const names = ["Vlachovo Březí", "Zálezly", "Volary", "Dobrá Voda u Českých Budějovic", "Čkyně", "Jan Kolman"];
const opts = { sponsors: ["Budvar", "Rohlík", "Hauser"], names };

describe("vadný chorál se pozná", () => {
  it("useknutý text", () => {
    expect(chantFault("Vlachovo B", { ...opts, homeVillage: "Vlachovo Březí" })).toBe("useknutý text");
    expect(chantFault("Radhostice", { ...opts, homeVillage: "Radhostice" })).toBe("useknutý text");
    expect(chantFault("Zálezly.", { ...opts, homeVillage: "Zálezly" })).toBe("zbyl jen název obce");
  });

  it("anglický zbytek zadání", () => {
    expect(chantFault("Facts allowed:**", opts)).toBe("zbytek zadání");
    expect(chantFault("hard times.", opts)).toContain("anglicky");
    expect(chantFault("no numbers allowed though.", opts)).toContain("anglicky");
  });

  it("domácí chorál o jiné obci po přestěhování klubu", () => {
    expect(chantFault("Vlachovo Březí, Vlachovo Březí, hej, hej!", { ...opts, homeVillage: "Volary" }))
      .toBe("zpívá se o jiné obci");
  });

  it("sponzor, i ohnutý", () => {
    expect(chantFault("Za Budvarem do nebe, hej, hej!", opts)).toBe("sponzor Budvar");
  });
});

describe("dobrý chorál zůstane", () => {
  it("běžné texty", () => {
    for (const text of ["Kdo neskáče, není náš, hej, hej!", "KOLMAN, KOLMAN, ty jsi náš!", "Malý, malý, ale náš!"]) {
      expect(chantFault(text, opts), text).toBeNull();
    }
  });

  it("dlouhý název obce smí zaznít zkráceně, krátký vyvolaný dvakrát taky", () => {
    expect(chantFault("Dobrá Voda, hej, hej!", { ...opts, homeVillage: "Dobrá Voda u Českých Budějovic" })).toBeNull();
    expect(chantFault("Volary! Volary!", { ...opts, homeVillage: "Volary" })).toBeNull();
  });

  it("jméno hráče stejné jako sponzor nevadí", () => {
    expect(chantFault("HAUSER, HAUSER, ty jsi náš!", { sponsors: ["Hauser"], names: ["Petr Hauser"] })).toBeNull();
  });
});

describe("opakování v soutěži", () => {
  it("stejná věta s jinou obcí je tentýž chorál", () => {
    expect(isSameChant("Kdo jste vy? My jsme Volary!", "Kdo jste vy? My jsme Čkyně!", names)).toBe(true);
    expect(isSameChant("Tlesk, tlesk, tlesk! Volary!", "Tlesk, tlesk! Čkyně!", names)).toBe(true);
  });

  it("stejný začátek je stejný chorál, i když končí jinak", () => {
    expect(isSameChant("Kdo nás zastaví? Nikdo! Točte pivo!", "Kdo nás zastaví? Nikdo! Traktor jede dál!", names)).toBe(true);
    expect(isSameChant("Kdo nás zastaví? Traktor!", "Kdo nás dneska nakrmí? Hospoda!", names)).toBe(false);
  });

  it("jiná věta je jiný chorál", () => {
    expect(isSameChant("Kdo jste vy? My jsme Volary!", "Sousedi, promiňte, dneska se hraje! Čkyně!", names)).toBe(false);
    expect(isSameChant("Volary! Volary!", "Čkyně! Čkyně!", names)).toBe(true);
    expect(isSameChant("Volary! Volary!", "Jeden buben, celá ves: Čkyně!", names)).toBe(false);
  });

  it("jména se vynechají bez ohledu na velikost písmen", () => {
    expect(withoutNames("KOLMAN, ty jsi náš!", names).trim()).toBe(", ty jsi náš!");
  });
});

describe("křik velkými písmeny", () => {
  it("nová věta smí křičet jen jména, hláskování nevadí", () => {
    expect(unknownShout("KOLMAN, my tu budem s TOBOU!", opts.names)).toBe("TOBOU");
    expect(unknownShout("Č-K-Y-N-Ě! KOLMAN!", opts.names)).toBeNull();
  });

  it("u chorálu, který se už zpívá, to vada není", () => {
    expect(chantFault("MY proti VŠEM! Hej, KOLMAN je náš!", opts)).toBeNull();
    expect(chantFault("KOLMAN, TY JSI NAŠE STĚNA! Oni nic!", opts)).toBeNull();
  });
});

describe("sponzor není každé podobné slovo", () => {
  it("Kraml není král, ale Kramla pozná", () => {
    const mechanic = { sponsors: ["Kraml"], names: ["Petr Sekyra"] };
    expect(chantFault("Jedno jméno, jeden král: SEKYRA!", mechanic)).toBeNull();
    expect(chantFault("Hrajeme za Kramla, hej!", mechanic)).toBe("sponzor Kraml");
  });
});

describe("obyčejné slovo není sponzor", () => {
  it("voda s malým písmenem je voda, s velkým klub Voda-Topení", () => {
    const water = { sponsors: ["Voda", "Topení"], names: [] };
    expect(chantFault("Pivo, ne vodu!", water)).toBeNull();
    expect(chantFault("Do toho, Voda, do toho!", water)).toBe("sponzor Voda");
  });
});
