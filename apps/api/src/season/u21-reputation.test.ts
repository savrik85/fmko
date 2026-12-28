/** Co dělá číslo vlastní reputace U21: hodnoty z návrhu, střed je 45, bez U21 se nic nemění. */
import { describe, expect, it } from "vitest";
import { academyDraw, interestPull, poachPull, signingFactor } from "./u21-reputation";

const SCALE = [0, 35, 45, 60, 80, 100, null];

describe("k čemu je reputace U21", () => {
  it("volný hráč do 21 let: −8 až +12 bodů šance", () => {
    expect(SCALE.map(signingFactor)).toEqual([-8, -4, 0, 6, 12, 12, 0]);
  });

  it("zájem o přestup podle rozdílu obou U21: −8 až +8, klub mimo hru je 45", () => {
    expect(SCALE.map((rep) => interestPull(rep, 45))).toEqual([-8, -2, 0, 4, 8, 8, 0]);
    expect(interestPull(60, 40)).toBe(5);
    expect(interestPull(40, 60)).toBe(-5);
    expect(interestPull(60, null)).toBe(4);
  });

  it("děti do akademie: 0,85 až 1,3násobek", () => {
    expect(SCALE.map(academyDraw)).toEqual([0.85, 0.9, 1, 1.15, 1.3, 1.3, 1]);
  });

  it("lákání žáků podle rozdílu obou U21: −12 až +12, bez jedné z nich nic", () => {
    expect(SCALE.map((rep) => poachPull(rep, 45))).toEqual([-12, -4, 0, 6, 12, 12, 0]);
    expect(poachPull(60, 35)).toBe(10);
    expect(poachPull(60, null)).toBe(0);
    expect(poachPull(null, null)).toBe(0);
  });
});
