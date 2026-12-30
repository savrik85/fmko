import { describe, expect, it } from "vitest";
import { fineInstruction, type FineReactionFacts, type PendingFine } from "./reaction";

const fine = (o: Partial<PendingFine> = {}): PendingFine => ({
  id: "f", teamId: "club", playerId: "dusek", itemKey: "training_missed", conditionKey: "slacking", source: "auto", valueKind: "czk",
  amountCzk: 50, status: "paid", fact: "Na tréninku chyběl: Hospoda se včera protáhla", inSchedule: true, gameDate: "2026-12-30", ...o,
});
const facts = (o: Partial<FineReactionFacts> = {}): FineReactionFacts => ({
  fines: [fine()], origin: "approved", stage: 0, othersForgiven: ["Jan Novák"], attendedLastTraining: false, restByCoachLastTraining: false,
  pocketWords: "Normální výplata z práce.", stance: "objects", ...o,
});

describe("pokyn k reakci na pokutu", () => {
  // Dušek, produkce 30. 12.: pokutu za středeční trénink bral jako pokutu za úterní turnaj.
  it("u vynechaného tréninku stojí, za který den pokuta je a že se ten den trénovalo", () => {
    const text = fineInstruction(facts());
    expect(text).toContain("ve středu 30. 12. jsi na tréninku chyběl");
    expect(text).toContain("Hospoda se včera protáhla");
    expect(text).toMatch(/trénink se ten den opravdu konal/i);
  });

  it("jiné pokuty zůstávají beze změny", () => {
    const text = fineInstruction(facts({ fines: [fine({ itemKey: "yellow_card", conditionKey: "any", fact: "Žlutá karta za kecy" })] }));
    expect(text).toContain("Co se stalo: Žlutá karta za kecy.");
    expect(text).not.toMatch(/opravdu konal/i);
  });
});
