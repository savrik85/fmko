import { describe, expect, it } from "vitest";
import { managerNameTokens, mentionsManager } from "./public-news";

describe("texty Zpravodaje na veřejných stránkách", () => {
  const tokens = managerNameTokens(["Zdeněk Jungvirt", "Petr Hodouch", null, "Jan", "Tomáš Kobera", "Nosek", "Rody", "Mirďas-Trost"]);

  it.each([
    "Zdeněk Jungvirt si po zápase pustil pusu na špacír",
    "„Čkyně? Rozstřílíme je!“ hřímá Hodouch",
    "Hodouchovi to nevyšlo",
    "Pechoušek sledoval demolici z tribuny: Koberovi ujel vlak!",
    "Trenér Nosek prý u střídačky polykal andělíčky!",
    "Noskova parta vede",
    "HASIČ V CIVILU A ŠTÍPAČKA PRO RODYHO!",
    "Ocenění patří Mirďasi Trostovi",
  ])("vyřadí text se jménem trenéra: %s", (text) => {
    expect(mentionsManager(text, tokens)).toBe(true);
  });

  it("pustí text o vymyšlených hráčích a krátká jména nebere", () => {
    expect(tokens).not.toContain("jan");
    expect(mentionsManager("Šesté kolo: Déšť, prázdno a kde je ten kotel?!", tokens)).toBe(false);
    expect(mentionsManager("Volarská kanonáda a změna na čele tabulky", tokens)).toBe(false);
  });
});
