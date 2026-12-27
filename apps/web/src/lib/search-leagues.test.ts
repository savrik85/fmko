// Spouští se z kořene repa: npx vitest run --root apps/web src/lib/search-leagues.test.ts
import { describe, expect, it } from "vitest";
import { leaguesInScope, parseLeagueScope, scopeLabel, toggleLeague } from "./search-leagues";

const leagues = [
  { id: "mine", name: "Okresní přebor Prachatice" },
  { id: "third", name: "III. třída Prachatice" },
  { id: "praha", name: "Kofola liga" },
];

describe("ve kterých ligách se hledá", () => {
  it("bez výběru jen v mojí", () => {
    expect(leaguesInScope("mine", leagues, "mine")).toEqual(["mine"]);
  });

  it("„všechny“ platí i pro ligu, která přibude později", () => {
    expect(leaguesInScope("all", leagues, "mine")).toEqual(["mine", "third", "praha"]);
    expect(leaguesInScope("all", [...leagues, { id: "lipa", name: "Česká Lípa" }], "mine")).toContain("lipa");
  });

  it("vybrané, bez ligy, která už neexistuje; když nezbude žádná, tak moje", () => {
    expect(leaguesInScope(["praha", "gone"], leagues, "mine")).toEqual(["praha"]);
    expect(leaguesInScope(["gone"], leagues, "mine")).toEqual(["mine"]);
  });

  it("dokud se seznam lig nenačte, vybrané ligy neztratí", () => {
    expect(leaguesInScope(["praha"], [], "mine")).toEqual(["praha"]);
  });

  it("klub bez známé ligy: rozhodne server (prázdné id)", () => {
    expect(leaguesInScope("mine", leagues, null)).toEqual([""]);
  });
});

describe("přidání a odebrání ligy", () => {
  it("k mojí lize přidá další a zase ji ubere", () => {
    const two = toggleLeague("mine", "praha", leagues, "mine");
    expect(two).toEqual(["mine", "praha"]);
    expect(toggleLeague(two, "praha", leagues, "mine")).toBe("mine");
  });

  it("moji ligu jde vynechat, prázdný výběr se vrátí na moji", () => {
    expect(toggleLeague(["mine", "praha"], "mine", leagues, "mine")).toEqual(["praha"]);
    expect(toggleLeague(["praha"], "praha", leagues, "mine")).toBe("mine");
    expect(toggleLeague("mine", "mine", leagues, "mine")).toBe("mine");
  });

  it("vybrané všechny = „všechny“ a odebráním jedné zbydou ostatní", () => {
    expect(toggleLeague(["mine", "praha"], "third", leagues, "mine")).toBe("all");
    expect(toggleLeague("all", "third", leagues, "mine")).toEqual(["mine", "praha"]);
  });
});

describe("popisek na tlačítku", () => {
  it("bez vlastního výběru vyzve k výběru, jednu ligu pojmenuje, víc spočítá", () => {
    expect(scopeLabel("mine", leagues)).toBe("Vybrat");
    expect(scopeLabel("all", leagues)).toBe("Vybrat");
    expect(scopeLabel(["praha"], leagues)).toBe("Kofola liga");
    expect(scopeLabel(["mine", "praha"], leagues)).toBe("2 ligy");
    expect(scopeLabel(["a", "b", "c", "d", "e"], leagues)).toBe("5 lig");
  });
});

describe("uložený výběr", () => {
  it("platný vezme, cokoli jiného je moje liga", () => {
    expect(parseLeagueScope("all")).toBe("all");
    expect(parseLeagueScope(["praha"])).toEqual(["praha"]);
    for (const bad of [undefined, null, "", "praha", [], [1], {}]) expect(parseLeagueScope(bad)).toBe("mine");
  });
});
