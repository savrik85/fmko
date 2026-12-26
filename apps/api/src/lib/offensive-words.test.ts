import { describe, expect, it } from "vitest";
import { hasOffensiveWord } from "@okresni-masina/shared";

describe("sprostá slova v názvech", () => {
  it.each([
    "SK Kurva", "FK Zkurvysyni", "Kurvy z.s.", "FC Píča", "TJ Píčoviny", "SK Kokot", "Kokoti Vimperk", "Čuráci FC",
    "SK Mrdka", "FK Vymrdanci", "Zmrdi", "Jebáci Praha", "Vyjebanci", "SK Prdel", "Doprdele FC", "Posranci", "Sračka United",
    "Hovna Písek", "SK Kunda", "Šukací tým", "Buzeranti", "SK Buzna", "Negři FC", "FC Hitler", "Sieg Heil", "Náckové",
    "Fuck Off FC", "Nigga Team", "Penis FC", "Porno Stars",
  ])("odmítne „%s“", (name) => {
    expect(hasOffensiveWord(name)).toBe(true);
  });

  it.each(["KuRvA", "k.u.r.v.a", "K U R V A FC", "kuuurva", "kurv4", "p1ca", "k0k0t", "pi_ca", "PÍČÁ", "SK-Kokot-Praha"])(
    "neobejde ho zápis „%s“", (name) => { expect(hasOffensiveWord(name)).toBe(true); },
  );

  it.each([
    "SK Vimperk", "Sokol Čkyně", "FK Řeznictví Černý České Budějovice", "TJ AUTO ŠEVČÍK Mahouš", "SK Zliv", "Kozel 11 Arena",
    // Skutečné obce a příjmení, která sprosté slovo jen připomínají.
    "SK Pičín", "Sokol Kundratice", "TJ Smrdov", "SK Chcebuz", "SK Buzice", "SK Buzičky", "FK Hovorčovice", "TJ Hovězí", "SK Trhové Sviny",
    "SK Řitka", "Sokol Kurdějov", "SK Sraz", "FC Sranda", "Jan Jebavý", "Pavel Kundera", "Jan Kundrát", "Petr Šukal", "Josef Sukač",
    "Tomáš Kokoška", "Karel Mrkvička", "Jiří Prdlík", "Ing. Tomáš Zíka", "Ricardo", "VT3jr", "Dědek", "SK Pikolo", "FC Pickup",
  ])("pustí „%s“", (name) => {
    expect(hasOffensiveWord(name)).toBe(false);
  });

  it("obec, která se tak opravdu jmenuje, do názvu klubu smí", () => {
    expect(hasOffensiveWord("SK Kokotsko")).toBe(true);
    expect(hasOffensiveWord("SK Kokotsko", ["Kokotsko"])).toBe(false);
    expect(hasOffensiveWord("SK Mrdákov", ["Mrdákov"])).toBe(false);
    expect(hasOffensiveWord("Kokoti Kokotsko", ["Kokotsko"])).toBe(true);
  });
});
