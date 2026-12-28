import { describe, expect, it } from "vitest";
import { academyText, signingText } from "./u21-reputation";

describe("co reputace U21 dělá", () => {
  it("šance, že mladý kývne, v bodech", () => {
    expect([12, 2, 1, 0, -1, -8].map(signingText)).toEqual(["+12 bodů šance", "+2 body šance", "+1 bod šance", "beze změny", "−1 bod šance", "−8 bodů šance"]);
  });

  it("děti v akademii v procentech", () => {
    expect([30, 0, -15].map(academyText)).toEqual(["+30 %", "beze změny", "−15 %"]);
  });
});
