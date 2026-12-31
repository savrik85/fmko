/** Zkratka výběru do znaku a čas výkopu na stránkách Ligy veteránů. */
import { describe, expect, it } from "vitest";
import { squadInitials, whenOf } from "./veterans";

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
