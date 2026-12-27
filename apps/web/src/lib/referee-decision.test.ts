/** Komisař rozhodčích: co mu okno řekne, když stopku nebo školení zrovna nejde dát. */
import { describe, expect, it } from "vitest";
import { gainText, pauseBlocked, penaltyNote, u21Blocked, u21Progress } from "./referee-decision";

const free = { banned: false, pausedUntil: null, u21: null, licence: "B" };
const term = { untilWeek: 25, reason: "Ať se rozpíská.", played: 2, average: 2.1 };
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
    expect(pauseBlocked({ ...free, pausedUntil: 21 }, open)).toBe("Stopku už má, a to do 21. kola.");
  });

  it("vyškrtnutý ji nepotřebuje", () => {
    expect(pauseBlocked({ ...free, banned: true }, open)).toBe("Z listiny je vyškrtnutý, ligu dospělých letos už nepíská.");
  });
});

describe("přeřazení na U21", () => {
  const rule = { blocked: null, remaining: 2, matches: 4, grade: 2.5, window: null };
  const why = (over: object, blocked: string | null = null) => u21Blocked({ ...free, ...over }, { u21: { ...rule, blocked } });

  it("jde dát komukoli bez jiného trestu a s licencí na dospělé", () => {
    expect([why({}), why({ licence: null })]).toEqual([null, null]);
    expect(why({}, "Letos už se žádné další kolo nelosuje.")).toBe("Letos už se žádné další kolo nelosuje.");
  });

  it("řekne, co mu u konkrétního sudího brání", () => {
    expect(why({ banned: true })).toBe("Z listiny je vyškrtnutý, ligu dospělých letos už nepíská.");
    expect(why({ u21: term })).toBe("Na U21 už je, nejpozději do 25. kola.");
    expect(why({ pausedUntil: 20 })).toBe("Nejdřív mu musí doběhnout stopka, má ji do 20. kola.");
    expect(why({ licence: "C" })).toBe("S licencí C má pískat jen U21, trest by nic nezměnil.");
    expect(pauseBlocked({ ...free, u21: term }, open)).toBe("Je přeřazený na U21, stopka by nic nezměnila.");
  });

  it("ukáže, jak daleko má k návratu", () => {
    expect(u21Progress({ ...term, played: 0, average: null }, rule)).toBe("Na U21 zatím bez zápasu.");
    expect(u21Progress(term, rule)).toBe("Na U21 má 2 ze 4 zápasů, průměr 2,10.");
    expect(u21Progress({ ...term, played: 4, average: 2.75 }, rule)).toBe("Poslední 4 zápasy na U21 s průměrem 2,75, k návratu potřebuje 2,50 nebo lepší.");
  });
});

describe("důvod trestu v listině", () => {
  const rule = { matches: 4, grade: 2.5 };
  const row = { banned: false, ban: null, pausedUntil: null, pausedFor: null, u21: null };

  it("bez trestu nic neříká", () => {
    expect(penaltyNote(row, rule)).toBeNull();
  });

  it("stopka a vyškrtnutí ukážou důvod", () => {
    expect(penaltyNote({ ...row, pausedUntil: 12, pausedFor: "Ať si odpočine." }, rule)).toBe("Důvod: Ať si odpočine.");
    expect(penaltyNote({ ...row, banned: true, ban: { reason: "Je hroznej", voted: false } }, rule)).toBe("Důvod: Je hroznej");
  });

  it("u hlasovaného vyškrtnutí je vidět, že rozhodlo grémium, i když důvod nikdo nenapsal", () => {
    expect(penaltyNote({ ...row, banned: true, ban: { reason: "Hroznej", voted: true } }, rule)).toBe("Odhlasovalo grémium. Důvod: Hroznej");
    expect(penaltyNote({ ...row, banned: true, ban: { reason: " ", voted: true } }, rule)).toBe("Odhlasovalo grémium.");
  });

  it("přeřazení na U21 ukáže i průběh a vyškrtnutí má přednost", () => {
    expect(penaltyNote({ ...row, u21: term }, rule)).toBe("Na U21 má 2 ze 4 zápasů, průměr 2,10. Důvod: Ať se rozpíská.");
    expect(penaltyNote({ ...row, u21: term, banned: true, ban: { reason: "Dost.", voted: false } }, rule)).toBe("Důvod: Dost.");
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
