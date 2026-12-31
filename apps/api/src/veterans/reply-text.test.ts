/** Odpověď klubu na otázku, jestli hráče pustí: pustit, nepustit a o kom mluví. */
import { describe, expect, it } from "vitest";
import { classifyRelease, playersMeant, readRelease } from "./reply-text";

const HAJEK = { id: "h", name: "Karel Hájek" };
const VRBA = { id: "v", name: "Petr Vrba" };
const CERNY = { id: "c", name: "Zdeněk Černý" };
const meant = (text: string, players = [HAJEK, VRBA]) => playersMeant(text, players).map((p) => p.id);

describe("pustit, nebo nepustit", () => {
  it("pozná souhlas i odmítnutí a nejasnou odpověď neuhodne", () => {
    for (const text of ["Klidně ať jedou", "ano", "Pustím je", "jasně, berte"]) expect(classifyRelease(text)).toBe(true);
    for (const text of ["Ne", "Nepustím nikoho", "zůstane doma"]) expect(classifyRelease(text)).toBe(false);
    for (const text of ["Co to je?", "Hájek ano, Vrba ne", ""]) expect(classifyRelease(text)).toBeNull();
  });
});

describe("o kom odpověď mluví", () => {
  it("bez jména platí pro všechny", () => {
    expect(meant("Klidně ať jedou")).toEqual(["h", "v"]);
    expect(meant("Ne")).toEqual(["h", "v"]);
    expect(meant("Nepustím ho", [HAJEK])).toEqual(["h"]);
  });

  it("příjmení i křestní jméno pozná v každém pádě", () => {
    for (const text of ["Hájek nepojede", "Hájka nepustím", "s Hájkem nepočítejte", "Karla nepustím"]) expect(meant(text)).toEqual(["h"]);
    for (const text of ["Vrbu nepustím", "Vrba ne", "Petra nedám"]) expect(meant(text)).toEqual(["v"]);
    for (const text of ["Černého nepustím", "cerny zustane doma", "Zdeňka nedám"]) expect(meant(text, [CERNY, VRBA])).toEqual(["c"]);
    expect(meant("Hájek i Vrba můžou")).toEqual(["h", "v"]);
  });

  it("jiné slovo, které jen začíná podobně, za jméno nebere", () => {
    expect(meant("Vrbičky u hřiště kvetou, ať jedou")).toEqual(["h", "v"]);
    expect(meant("Rád je pustím", [{ id: "r", name: "Jan Rada" }, VRBA])).toEqual(["r", "v"]);
    expect(meant("Nepustím je, mám málo lidí", [{ id: "m", name: "Jan Malý" }, VRBA])).toEqual(["m", "v"]);
  });

  it("u dvou hráčů „ho“ bez jména neurčuje nikoho", () => {
    expect(meant("Nepustím ho")).toEqual([]);
    expect(meant("Jemu to přeju, ať jede")).toEqual([]);
  });
});

describe("celá odpověď", () => {
  const read = (text: string, players = [HAJEK, VRBA]) => Object.fromEntries(readRelease(text, players).map((v) => [v.player.id, v.go]));

  it("rozhodne jen o tom, koho klub jmenuje", () => {
    expect(read("Hájka nepustím")).toEqual({ h: false });
    expect(read("Klidně ať jedou")).toEqual({ h: true, v: true });
    expect(read("Nepustím ho")).toEqual({});
  });

  it("„jen“ jednoho pustí a ostatní nechá doma", () => {
    expect(read("Pojede jen Vrba")).toEqual({ v: true, h: false });
    expect(read("Jen ať jedou")).toEqual({ h: true, v: true });
  });

  it("jméno, které zní jako odmítnutí, odmítnutí není", () => {
    const nejedly = { id: "n", name: "Jan Nejedlý" };
    expect(read("Nejedlý může jet", [nejedly, VRBA])).toEqual({ n: true });
    expect(read("Nejedlého nepustím", [nejedly, VRBA])).toEqual({ n: false });
  });

  it("dva hráče stejného příjmení rozliší křestní jméno, samotné příjmení nestačí", () => {
    const brothers = [{ id: "k", name: "Karel Novák" }, { id: "p", name: "Petr Novák" }];
    expect(read("Karla Nováka nepustím", brothers)).toEqual({ k: false });
    expect(read("Nováka nepustím", brothers)).toEqual({});
  });
});
