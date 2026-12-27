import { describe, expect, it } from "vitest";
import { BALLS, classifyBallReply } from "./invite";

describe("odpověď na pozvánku vlastními slovy", () => {
  it("pozná, kdo s kým jde", () => {
    const cases: Array<[string, ReturnType<typeof classifyBallReply>]> = [
      ["Jasně, vezmu i kluky", "with_players"], ["Dorazím", "alone"], ["Půjdu sám", "alone"], ["Bohužel nemůžu", "skip"], ["Ne, díky", "skip"], ["s klukama nepřijdu", "skip"],
      ["Proč ne, přijdu", "alone"], ["Proč ne, vezmu kluky", "with_players"], ["Nejdu sám, beru kluky", "with_players"], ["nepřijdu sama, vezmu celej tým, hráči se těší", "with_players"],
      ["Proč ne", null], ["a kolik to bude stát?", null],
    ];
    for (const [text, choice] of cases) expect(classifyBallReply(text), text).toBe(choice);
  });
});

describe("seznam plesů", () => {
  it("každý okres je nejvýš na jednom plese a pořadatel mezi zvanými", () => {
    const districts = BALLS.flatMap((ball) => ball.districts);
    expect(new Set(districts).size).toBe(districts.length);
    for (const ball of BALLS) expect(ball.districts, ball.key).toContain(ball.home);
    expect(new Set(BALLS.map((ball) => ball.key)).size).toBe(BALLS.length);
  });
});
