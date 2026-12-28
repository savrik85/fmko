import { describe, expect, it } from "vitest";
import {
  computePlayerInterest, DERBY_INTEREST_PENALTY, FAMILY_AT_BUYER_BONUS, FAMILY_AT_HOME_PENALTY, HOMEGROWN_INTEREST_PENALTY,
  type InterestInputs,
} from "./player-interest";

const base: InterestInputs = {
  personality: {}, morale: 50, coachRelationship: 50, recentMinutes: 200, age: 26, overallRating: 50,
  position: "MID", currentTeamStrength: 45, offerTeamStrength: 45, offerAmount: 0,
};
const score = (i: Partial<InterestInputs>) => computePlayerInterest({ ...base, ...i }).score;

describe("zájem o přestup: odchovanec, derby, rodina", () => {
  it("odchovanec z mateřského klubu odchází nerad", () => {
    expect(score({ homegrown: true })).toBe(score({}) - HOMEGROWN_INTEREST_PENALTY);
  });
  it("k rivalovi z obce se nechodí", () => {
    expect(score({ derby: true })).toBe(score({}) - DERBY_INTEREST_PENALTY);
  });
  it("brácha v kupujícím klubu láká, brácha doma drží", () => {
    expect(score({ familyAtBuyer: true })).toBe(score({}) + FAMILY_AT_BUYER_BONUS);
    expect(score({ familyAtHome: true })).toBe(score({}) - FAMILY_AT_HOME_PENALTY);
    // Jeden brácha tam, druhý tady: táhne to tam, doma ho to nedrží.
    expect(score({ familyAtBuyer: true, familyAtHome: true })).toBe(score({}) + FAMILY_AT_BUYER_BONUS);
  });
  it("faktory jsou vidět s popiskem", () => {
    const labels = computePlayerInterest({ ...base, homegrown: true, derby: true, familyAtBuyer: true }).factors.map((f) => f.label);
    expect(labels).toEqual(expect.arrayContaining(["Odchovanec klubu", "K rivalovi z obce", "Hraje tam rodina"]));
  });
});

describe("pivo pro známého", () => {
  it("kdo byl s námi na pivu, stojí o naši nabídku víc", async () => {
    const { COURTED_INTEREST_BONUS } = await import("./player-interest");
    expect(score({ courted: true })).toBe(score({}) + COURTED_INTEREST_BONUS);
    expect(computePlayerInterest({ ...base, courted: true }).factors.map((f) => f.label)).toContain("Byli s ním na pivu");
  });
});

describe("dorost obou klubů", () => {
  it("hráče do 21 let táhne lepší U21 a brzdí slabší", () => {
    expect(score({ age: 21, buyerU21: 60, sellerU21: 40 })).toBe(score({ age: 21 }) + 5);
    expect(score({ age: 21, buyerU21: 40, sellerU21: 60 })).toBe(score({ age: 21 }) - 5);
    expect(score({ age: 21, buyerU21: null, sellerU21: 61 })).toBe(score({ age: 21 }) - 4);
    expect(computePlayerInterest({ ...base, age: 18, buyerU21: 90, sellerU21: 20 }).factors).toContainEqual({ label: "Lepší dorost", delta: 8 });
  });
  it("starší hráče nezajímá", () => {
    expect(score({ age: 22, buyerU21: 90, sellerU21: 20 })).toBe(score({ age: 22 }));
  });
});
