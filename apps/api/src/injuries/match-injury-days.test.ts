import { describe, expect, it } from "vitest";
import { simulateMatch } from "../engine/simulation";
import { createTeam } from "../engine/test-helpers/lineup";
import { createRng } from "../generators/rng";
import { injuryDaysFromMatch, matchInjuryDays } from "./injury-generator";

/**
 * Zraněného simulace v sestavě přepíše střídajícím, takže ho zápis délky zranění v sestavě
 * nenašel a každému počítal 25 let a náchylnost 50 (oprava 2026-12-26).
 */
describe("délka zranění ze zápasu", () => {
  it("zraněný je mezi těmi, kdo nastoupili, i když ho hned někdo vystřídal", () => {
    let injuries = 0;
    let missingInLineup = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const home = createTeam(1, "Domácí");
      const away = createTeam(2, "Hosté");
      const r = simulateMatch(createRng(seed), { home, away, weather: "sunny", isHomeAdvantage: false });
      for (const e of r.events.filter((x) => x.type === "injury")) {
        injuries++;
        const side = e.teamId === 1 ? r.homeParticipants : r.awayParticipants;
        expect(side.some((p) => p.id === e.playerId), `seed ${seed}, hráč ${e.playerId}`).toBe(true);
        if (![...home.lineup, ...away.lineup].some((p) => p.id === e.playerId)) missingInLineup++;
      }
    }
    expect(injuries).toBeGreaterThan(20);
    // Tohle je ta chyba: v sestavě po zápase zraněný většinou není.
    expect(missingInLineup / injuries).toBeGreaterThan(0.8);
  });

  it("počítá se jeho věk a náchylnost, starší a náchylnější je mimo déle", () => {
    const event = { teamId: 2, playerId: 7, detail: "koleno" };
    const result = (age: number, injuryProneness: number) => ({ homeParticipants: [{ id: 7, age: 20, injuryProneness: 0 }], awayParticipants: [{ id: 7, age, injuryProneness }] });
    const average = (age: number, proneness: number) => {
      const rng = createRng(11);
      let sum = 0;
      for (let i = 0; i < 4000; i++) sum += injuryDaysFromMatch(rng, event, result(age, proneness));
      return sum / 4000;
    };
    expect(average(37, 90)).toBeGreaterThan(average(20, 10) + 4);
    expect(injuryDaysFromMatch(createRng(3), event, result(37, 90), 2)).toBe(matchInjuryDays(createRng(3), "koleno", 37, 90, 2));
  });
});
