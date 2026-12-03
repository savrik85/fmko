import { describe, expect, it } from "vitest";
import { estimatedConditionDrop, estimatedMoraleDelta } from "./match-aftermath-finish";

describe("dopočet únavy a morálky po spadlém zápase", () => {
  it("únava roste s odehranými minutami a brankář se unaví míň", () => {
    expect(estimatedConditionDrop(90, "MID")).toBe(44);
    expect(estimatedConditionDrop(90, "GK")).toBe(12);
    expect(estimatedConditionDrop(0, "DEF")).toBe(0);
    expect(estimatedConditionDrop(120, "FWD")).toBe(44);
  });

  it("výhra morálku zvedne, debakl srazí, obojí se stropem", () => {
    expect(estimatedMoraleDelta(2, 1)).toBe(4);
    expect(estimatedMoraleDelta(0, 3)).toBe(-6);
    expect(estimatedMoraleDelta(9, 0)).toBe(12);
  });
});
