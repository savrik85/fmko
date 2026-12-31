/** Zkratka výběru do znaku a čas výkopu na stránkách Ligy veteránů. */
import { describe, expect, it } from "vitest";
import { nominationIssue, squadInitials, untilOf, whenOf, type CoachPlayer } from "./veterans";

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

describe("co na nominaci ještě nesedí", () => {
  const rules = { squadSize: 4, minKeepers: 2, maxPerClub: 2, maxReserves: 1 };
  const player = (id: string, clubId: string, position: CoachPlayer["position"] = "MID") => ({ playerId: id, clubId, club: `Klub ${clubId}`, position }) as CoachPlayer;
  const squad = [player("g1", "a", "GK"), player("g2", "b", "GK"), player("m1", "a"), player("m2", "c")];

  it("plný výběr s náhradníkem projde", () => {
    expect(nominationIssue(squad, [player("m3", "b")], rules)).toBeNull();
  });

  it("řekne, kolik hráčů a brankářů chybí", () => {
    expect(nominationIssue(squad.slice(0, 3), [], rules)).toBe("Chybí ještě 1, celkem jich má být 4.");
    expect(nominationIssue([squad[0], player("m4", "d"), squad[2], squad[3]], [], rules)).toBe("Ve výběru musí být aspoň dva brankáři.");
  });

  it("víc náhradníků nebo hráčů z klubu, než server vezme, ukáže dřív, než se uloží", () => {
    expect(nominationIssue(squad, [player("m3", "b"), player("m5", "d")], rules)).toBe("Náhradníků může být nejvýš 1.");
    // Třetí z klubu se v nominaci objeví, když někdo z ní přestoupí.
    expect(nominationIssue(squad, [player("m3", "a")], rules)).toBe("Z klubu Klub a máš v nominaci 3 hráče, můžou být nejvýš dva.");
  });
});

describe("dokdy", () => {
  it("je bez dne v týdnu, „do po 15. 2.“ by česky nebylo", () => {
    expect(untilOf("2027-02-15T19:00:00.000Z").replace(/\u00a0/g, " ")).toBe("15. 2. ve 20:00");
  });
});

describe("kdy se hraje", () => {
  it("předložka jde s hodinou", () => {
    expect(whenOf("2027-03-13T14:30:00.000Z").replace(/\u00a0/g, " ")).toBe("so 13. 3. v 15:30");
    expect(whenOf("2027-01-07T19:00:00.000Z").replace(/\u00a0/g, " ")).toBe("čt 7. 1. ve 20:00");
  });
});
