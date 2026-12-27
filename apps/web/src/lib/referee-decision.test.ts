/** Komisař rozhodčích: co mu okno řekne, když stopku nebo školení zrovna nejde dát. */
import { describe, expect, it } from "vitest";
import { gainText, pauseBlocked } from "./referee-decision";

const free = { banned: false, pausedUntil: null };
const open = { canPause: true, pauseReason: null, pauseFrom: null };

describe("stopka", () => {
  it("jde dát, když nic nebrání", () => {
    expect(pauseBlocked(free, open)).toBeNull();
  });

  it("mezi koly řekne důvod i den", () => {
    expect(pauseBlocked(free, { canPause: false, pauseReason: "Stopku jde dát, až los obsadí nejbližší kolo.", pauseFrom: "2027-01-01T17:00:00.000Z" }))
      .toBe("Stopku jde dát, až los obsadí nejbližší kolo. Půjde to od 1. 1. 2027.");
  });

  it("kdo už stopku má, u toho se ukáže, dokdy", () => {
    expect(pauseBlocked({ banned: false, pausedUntil: 21 }, open)).toBe("Stopku už má, a to do 21. kola.");
  });

  it("vyškrtnutý ji nepotřebuje", () => {
    expect(pauseBlocked({ banned: true, pausedUntil: null }, open)).toBe("Z listiny je vyškrtnutý, letos už píská jen U21.");
  });
});

describe("přínos kurzu", () => {
  it("zkušenost a kondice číslem, emoce směrem k neutrálu", () => {
    expect(gainText("rules", 10)).toBe("zkušenost +10");
    expect(gainText("fitness", 15)).toBe("kondice +15");
    expect(gainText("emotions", 15)).toBe("vliv domácího kotle o 15 blíž k neutrálu");
    expect(gainText("rules", 0)).toBe("už nic nepřinese");
  });
});
