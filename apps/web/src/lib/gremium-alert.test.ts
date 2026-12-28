/** Věta u odznaku grémia v menu Více: co na trenéra čeká. */
import { describe, expect, it } from "vitest";
import { gremiumAlert } from "./gremium-alert";

const alert = (over: Partial<Parameters<typeof gremiumAlert>[0]>) => gremiumAlert({ cases: 0, toVote: 0, unseenMeetings: 0, ...over });

describe("co čeká v grémiu", () => {
  it("případy, hlasy i zápisy skloňuje podle počtu", () => {
    expect([1, 2, 5].map((cases) => alert({ cases }))).toEqual(["1 případ na stole", "2 případy na stole", "5 případů na stole"]);
    expect([1, 3, 5].map((toVote) => alert({ toVote }))).toEqual([
      "1 neodevzdaný hlas před zasedáním", "3 neodevzdané hlasy před zasedáním", "5 neodevzdaných hlasů před zasedáním",
    ]);
    expect([1, 2, 6].map((unseenMeetings) => alert({ unseenMeetings })))
      .toEqual(["Nový zápis ze zasedání", "2 nové zápisy ze zasedání", "6 nových zápisů ze zasedání"]);
  });

  it("víc věcí spojí do jedné věty", () => {
    expect(alert({ cases: 2, toVote: 1 })).toBe("2 případy na stole, 1 neodevzdaný hlas před zasedáním");
    expect(alert({ cases: 1, toVote: 3, unseenMeetings: 1 }))
      .toBe("1 případ na stole, 3 neodevzdané hlasy před zasedáním, nový zápis ze zasedání");
  });
});
