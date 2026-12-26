import { describe, expect, it } from "vitest";
import { playsNow, startLabel, startNote } from "./district-start";

const LAST_ROUND = "2027-02-04T17:00:00.000Z";

describe("kdy se v okrese začne hrát", () => {
  it("hrající liga: hned a bez vysvětlování", () => {
    const start = { mode: "join", startsAfter: null } as const;
    expect(playsNow(start)).toBe(true);
    expect(startLabel(start)).toBe("hraj hned");
    expect(startNote("Praha", start)).toBeNull();
  });
  it.each([["join"], ["new_league_preseason"]] as const)("liga čekající na novou sezónu (%s) neslibuje hru hned a řekne datum", (mode) => {
    const start = { mode, startsAfter: LAST_ROUND };
    expect(playsNow(start)).toBe(false);
    expect(startLabel(start)).not.toContain("hned");
    expect(startNote("Písek", start)).toContain("s novou sezónou po 4. 2. Do té doby");
  });
  it("bez data zůstane věta celá", () => {
    expect(startNote("Písek", { mode: "new_league_preseason", startsAfter: null })).toContain("s novou sezónou. Do té doby");
  });
  it("nová liga během sezóny", () => {
    expect(startLabel({ mode: "new_league", startsAfter: null })).toBe("nová liga za pár dní");
    expect(playsNow({ mode: "new_league", startsAfter: null })).toBe(false);
  });
  it("neznámý začátek nic neslibuje", () => {
    expect(startLabel(null)).toBe("volné místo");
    expect(startNote("Písek", null)).toBeNull();
  });
});
