import { describe, expect, it } from "vitest";
import { landingQuestions, managersLabel, type LandingDistrict } from "./landing-content";

const district = (over: Partial<LandingDistrict>): LandingDistrict => ({ name: "Písek", managers: 0, founderFree: false, full: false, closed: false, ...over });

describe("popisek okresu ve výběru", () => {
  it.each([
    [{ managers: 0 }, "zatím volný"],
    [{ managers: 1 }, "1 manažer"],
    [{ managers: 3 }, "3 manažeři"],
    [{ managers: 13 }, "13 manažerů"],
    [{ managers: 14, full: true }, "plno"],
    [{ managers: 0, full: true, closed: true }, "zatím zavřeno"],
    [{ managers: 15, full: true, closed: true }, "registrace zavřená"],
  ])("%o → %s", (over, label) => {
    expect(managersLabel(district(over))).toBe(label);
  });
});

it("zavřený okres bez lidí se nevydává za otevřený, hraný zavřený ve výčtu zůstává", () => {
  const answer = landingQuestions([
    district({ name: "Písek", managers: 13 }),
    district({ name: "Český Krumlov", full: true, closed: true }),
    district({ name: "Strakonice", managers: 15, full: true, closed: true }),
  ]).find(([q]) => q.startsWith("Ve kterých okresech"))![1];
  expect(answer).toContain("Písek a Strakonice");
  expect(answer).not.toContain("Krumlov");
});
