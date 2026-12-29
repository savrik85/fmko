import { describe, expect, it } from "vitest";
import { byPromotion, firstTeamWishText, promotionText, starterOutlookText, type PromotionOutlook } from "./u21-promotion";

const player = (hodnoceni: number, sezonDoAcka: number | null, set: Partial<PromotionOutlook> = {}): PromotionOutlook =>
  ({ hodnoceni, sezonDoAcka, pripravenyDoAcka: false, readyForBench: false, ...set });
const STARTER = { pripravenyDoAcka: true };
const BENCH = { readyForBench: true };

describe("kdy kluk z U21 patří do áčka", () => {
  it("řekne to slovy a ve správném tvaru, základ odliší od lavičky", () => {
    const texts = [player(66, null, STARTER), player(58, 2, BENCH), player(50, 1), player(50, 2), player(50, 4), player(50, 5), player(50, null)].map(promotionText);
    expect(texts).toEqual(["Má na základ", "Má na lavičku", "Za sezónu", "Za 2 sezóny", "Za 4 sezóny", "Za 5 sezón", "Nedotáhne se"]);
  });

  it("kdo má jen na lavičku, u toho řekne, kdy se dotáhne do základu", () => {
    const texts = [player(58, 1, BENCH), player(58, 3, BENCH), player(58, 6, BENCH), player(58, null, BENCH), player(66, null, STARTER), player(50, 2)].map(starterOutlookText);
    expect(texts).toEqual(["do základu za sezónu", "do základu za 3 sezóny", "do základu za 6 sezón", "na základ se nedotáhne", null, null]);
  });

  it("kdo si o áčko řekl nebo kvůli němu trucuje, u toho to napíše", () => {
    expect((["asked", "sulking", null, undefined] as const).map(firstTeamWishText)).toEqual([
      "Psal ti, že chce do áčka.", "Trucuje, že je pořád v U21. Na tréninky skoro nechodí.", null, null,
    ]);
  });

  it("řadí nejdřív ty na základ, potom na lavičku, pak podle sezón a při shodě podle hodnocení", () => {
    const sorted = [player(48, null), player(40, 2), player(57, 3, BENCH), player(45, 2), player(38, 1), player(66, null, STARTER), player(59, 3, BENCH), player(58, 1, BENCH)].sort(byPromotion);
    expect(sorted.map((p) => p.hodnoceni)).toEqual([66, 58, 59, 57, 38, 45, 40, 48]);
  });
});
