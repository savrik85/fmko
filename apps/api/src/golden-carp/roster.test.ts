import { describe, expect, it } from "vitest";
import { hallNumber, keeperNumber, ROSTER_SIZE, suggestRoster, toHallPlayer, type HallCandidate } from "./roster";

const person = (id: string, position: string, skills: Record<string, number>, physical: Record<string, number> = {}): HallCandidate => ({
  id, name: id, age: 25, position, overallRating: 50, physical, personality: {},
  skills: { technique: 45, passing: 45, shooting: 45, vision: 45, creativity: 45, experience: 45, speed: 45, heading: 45, defense: 45, goalkeeping: 1, ...skills },
});
const craftsman = person("craftsman", "MID", { technique: 70, passing: 65, vision: 65, creativity: 65, experience: 90, speed: 25, heading: 30, defense: 30 }, { strength: 30, height: 168 });
const athlete = person("athlete", "DEF", { technique: 35, passing: 38, speed: 85, heading: 85, defense: 80 }, { strength: 88, height: 196 });

describe("halové číslo a sestava", () => {
  it("pomalý technik je v hale lepší než běžec se silou", () => {
    expect(hallNumber(craftsman)).toBeGreaterThan(hallNumber(athlete) + 25);
  });

  it("výška nerozhoduje", () => {
    expect(hallNumber({ ...craftsman, physical: { strength: 30, height: 205 } })).toBe(hallNumber(craftsman));
  });

  it("sestava má brankáře, tři čtveřice, žolíka a nikdo v ní není dvakrát", () => {
    const squad = [
      person("gk1", "GK", { goalkeeping: 80 }), person("gk2", "GK", { goalkeeping: 60 }), craftsman, athlete,
      ...Array.from({ length: 14 }, (_, i) => person(`p${i}`, "MID", { technique: 40 + i })),
    ];
    const r = suggestRoster(squad)!;
    const all = [r.keeper, ...r.fours.flat(), r.joker, ...r.spares];
    expect(all).toHaveLength(ROSTER_SIZE);
    expect(new Set(all).size).toBe(ROSTER_SIZE);
    expect(ROSTER_SIZE).toBe(15);
    expect(r.fours.map((f) => f.length)).toEqual([4, 4, 4]);
    expect(r.keeper).toBe("gk1");
    expect(r.spares).toContain("gk2");
    expect(r.fours[0][0]).toBe("craftsman");
    expect(r.fours.flat()).not.toContain("athlete");
  });

  it("kapitán bere v potaz síly: unavený technik si odpočine, odpočatý průměr hraje", () => {
    const squad = [person("gk1", "GK", { goalkeeping: 80 }), { ...craftsman, legs: 5 }, ...Array.from({ length: 14 }, (_, i) => ({ ...person(`p${i}`, "MID", { technique: 60, creativity: 55 }), legs: 90 }))];
    expect(suggestRoster(squad)!.fours.flat()).not.toContain("craftsman");
    expect(suggestRoster(squad.map((p) => ({ ...p, legs: 90 })))!.fours[0]).toContain("craftsman");
  });

  it("bez gólmana jde do branky ten, kdo v ní umí nejvíc; na míň než devět lidí se nehraje", () => {
    const nine = Array.from({ length: 9 }, (_, i) => person(`p${i}`, "MID", { goalkeeping: i }));
    expect(suggestRoster(nine)?.keeper).toBe("p8");
    expect(suggestRoster(nine)?.joker).toBeNull();
    expect(suggestRoster(nine)?.fours.map((f) => f.length)).toEqual([4, 4, 0]);
    expect(suggestRoster(nine.slice(1))).toBeNull();
  });

  it("příhoda dne sníží jen toho jednoho hráče a chybějící dovednosti nespadnou na nesmysl", () => {
    const socks = toHallPlayer(craftsman, 80, false, { hall: -8 });
    expect(socks.hall).toBe(hallNumber(craftsman) - 8);
    expect(socks.legs).toBe(80);
    expect(keeperNumber({ skills: {} })).toBeGreaterThan(0);
    expect(hallNumber({ skills: {}, physical: {} })).toBe(40);
  });
});
