import { describe, expect, it } from "vitest";
import { shortList } from "./short-list";

describe("dlouhý výčet v jednom řádku", () => {
  it("ukáže prvních pár a řekne, kolik jich zbývá", () => {
    expect(shortList(["a", "b", "c", "d", "e", "f", "g"], 5)).toEqual({ shown: ["a", "b", "c", "d", "e"], rest: 2 });
  });

  it("kvůli jedinému navíc se nekrátí", () => {
    expect(shortList(["a", "b", "c", "d", "e", "f"], 5)).toEqual({ shown: ["a", "b", "c", "d", "e", "f"], rest: 0 });
  });
});
