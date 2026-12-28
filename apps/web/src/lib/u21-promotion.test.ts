import { describe, expect, it } from "vitest";
import { byPromotion, promotionText, type PromotionOutlook } from "./u21-promotion";

const player = (hodnoceni: number, sezonDoAcka: number | null, pripravenyDoAcka = false): PromotionOutlook => ({ hodnoceni, sezonDoAcka, pripravenyDoAcka });

describe("kdy kluk z U21 patří do áčka", () => {
  it("řekne to slovy a ve správném tvaru", () => {
    const texts = [player(60, 0, true), player(50, 1), player(50, 2), player(50, 4), player(50, 5), player(50, null)].map(promotionText);
    expect(texts).toEqual(["Už na to má", "Za sezónu", "Za 2 sezóny", "Za 4 sezóny", "Za 5 sezón", "Nedotáhne se"]);
  });

  it("řadí připravené první, pak podle sezón a při shodě podle hodnocení", () => {
    const sorted = [player(48, null), player(40, 2), player(45, 2), player(38, 1), player(55, 0, true)].sort(byPromotion);
    expect(sorted.map((p) => p.hodnoceni)).toEqual([55, 38, 45, 40, 48]);
  });
});
