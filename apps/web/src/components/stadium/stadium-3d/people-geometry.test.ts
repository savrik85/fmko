import { describe, expect, it } from "vitest";
import { createPersonGeometry, HIP_SEATED, HIP_STANDING } from "./people-geometry";

const triangles = (winter: boolean, lowDetail: boolean) => createPersonGeometry(winter, lowDetail).getAttribute("position").count / 3;

describe("postava diváka", () => {
  it("má málo trojúhelníků, diváků jsou tisíce", () => {
    for (const winter of [false, true]) {
      expect(triangles(winter, false)).toBeLessThanOrEqual(240);
      expect(triangles(winter, true)).toBeLessThanOrEqual(180);
    }
  });

  it("má pro každý vrchol polohu vsedě i vestoje a konečná čísla", () => {
    const g = createPersonGeometry(true, false);
    const count = g.getAttribute("position").count;
    for (const name of ["normal", "aStanding", "aStandingNormal"]) expect(g.getAttribute(name).count).toBe(count);
    for (const name of ["position", "normal", "aStanding", "aStandingNormal"]) {
      expect(Array.from(g.getAttribute(name).array).every(Number.isFinite)).toBe(true);
    }
  });

  it("stojí i sedí chodidly na zemi", () => {
    const g = createPersonGeometry(false, false);
    const lowest = (name: string) => {
      const a = g.getAttribute(name);
      let y = Infinity;
      for (let i = 0; i < a.count; i++) y = Math.min(y, a.getY(i));
      return y;
    };
    expect(lowest("aStanding")).toBeCloseTo(-HIP_STANDING, 1);
    expect(lowest("position")).toBeCloseTo(-HIP_SEATED, 1);
  });
});
