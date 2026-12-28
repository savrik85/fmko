import { describe, expect, it } from "vitest";
import { nextTrail, previousIsGame } from "./game-history";

const visit = (steps: Array<[string, boolean]>) => steps.reduce<string[]>((trail, [path, viaHistory]) => nextTrail(trail, path, viaHistory), []);
const browser = (index: number, ...paths: string[]) => ({
  currentEntry: { index },
  entries: () => paths.map((path) => ({ url: `https://prales.fun${path}` })),
});

describe("stopa průchodu hrou bez Navigation API", () => {
  it("kliknutí přidávají, návrat ubírá", () => {
    expect(visit([["/prehled", false], ["/liga", false], ["/tym/1", false]])).toEqual(["/prehled", "/liga", "/tym/1"]);
    expect(visit([["/prehled", false], ["/liga", false], ["/tym/1", false], ["/liga", true]])).toEqual(["/prehled", "/liga"]);
  });

  it("odkaz na předchozí stránku není návrat", () => {
    expect(visit([["/prehled", false], ["/liga", false], ["/prehled", false]])).toEqual(["/prehled", "/liga", "/prehled"]);
  });

  it("návrat na neznámou stránku stopu zahodí a stejná stránka ji nemění", () => {
    expect(visit([["/prehled", false], ["/liga", false], ["/kadr", true]])).toEqual(["/kadr"]);
    expect(visit([["/prehled", false], ["/prehled", false]])).toEqual(["/prehled"]);
  });

  it("první stránka hry předchůdce nemá", () => {
    expect(previousIsGame(undefined, ["/prehled"])).toBe(false);
    expect(previousIsGame(undefined, ["/prehled", "/liga"])).toBe(true);
  });
});

describe("předchozí záznam podle Navigation API", () => {
  it("vrací se jen na stránku hry", () => {
    expect(previousIsGame(browser(2, "/pozvanka/1", "/prehled", "/liga"), [])).toBe(true);
    expect(previousIsGame(browser(1, "/pozvanka/1", "/prehled"), ["/liga", "/prehled"])).toBe(false);
    expect(previousIsGame(browser(1, "/onboarding", "/prehled"), [])).toBe(false);
    expect(previousIsGame(browser(0, "/zapas/1"), [])).toBe(false);
  });
});
