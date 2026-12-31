/** Zkratka výběru do znaku, čas výkopu a žebříčky na stránkách Ligy veteránů. */
import { describe, expect, it } from "vitest";
import { markOf, minAppsForMark, rankStats, squadInitials, whenOf, type VeteranStat } from "./veterans";

describe("zkratka výběru", () => {
  it("bere první písmena prvních dvou slov, předložky přeskočí", () => {
    expect(squadInitials("Zlatá stezka")).toBe("ZS");
    expect(squadInitials("Šumavští soumaři")).toBe("ŠS");
    expect(squadInitials("Strašní lesů páni")).toBe("SL");
    expect(squadInitials("Vlkové z Kvítkova")).toBe("VK");
    expect(squadInitials("Rukavičkáři z Dobříše")).toBe("RD");
  });

  it("jednoslovný název dá první dvě písmena a pomlčka ani tečka zkratku nerozbijí", () => {
    expect(squadInitials("Koněspřežka")).toBe("KO");
    expect(squadInitials("Staří - lišáci")).toBe("SL");
    expect(squadInitials("X 11")).toBe("11");
    expect(squadInitials("U")).toBe("U");
  });
});

describe("kdy se hraje", () => {
  it("předložka jde s hodinou", () => {
    expect(whenOf("2027-03-13T14:30:00.000Z").replace(/\u00a0/g, " ")).toBe("so 13. 3. v 15:30");
    expect(whenOf("2027-01-07T19:00:00.000Z").replace(/\u00a0/g, " ")).toBe("čt 7. 1. ve 20:00");
  });
});

describe("žebříčky", () => {
  const stat = (name: string, part: Partial<VeteranStat>): VeteranStat => ({
    playerId: name, name, clubId: "c", club: "Klub", squadId: "s", squad: "Výběr", position: "MID", age: 35, rating: 50,
    apps: 1, goals: 0, assists: 0, yellow: 0, red: 0, saves: 0, cleanSheets: 0, avg: 6, ...part,
  });

  it("řadí od nejlepšího, při shodě rozhodne míň zápasů a nula do žebříčku nepatří", () => {
    const players = [stat("Adam", { goals: 2, apps: 3 }), stat("Bedřich", { goals: 2, apps: 2 }), stat("Cyril", { goals: 5 }), stat("Dan", {})];
    expect(rankStats(players, (p) => p.goals).map((p) => p.name)).toEqual(["Cyril", "Bedřich", "Adam"]);
  });

  it("do známek se počítá, kdo odehrál aspoň polovinu zápasů nejvytíženějšího", () => {
    expect(minAppsForMark([])).toBe(1);
    expect(minAppsForMark([stat("A", { apps: 2 })])).toBe(1);
    expect(minAppsForMark([stat("A", { apps: 5 }), stat("B", {})])).toBe(3);
  });

  it("známku píše s čárkou, bez zápasu pomlčku", () => {
    expect(markOf(7)).toBe("7,0");
    expect(markOf(null)).toBe("-");
  });
});
