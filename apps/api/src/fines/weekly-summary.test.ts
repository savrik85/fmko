import { describe, expect, it } from "vitest";
import { mondayOf } from "../lib/game-time";
import { contradictsSummary, summarizeWeek, summaryFacts, summaryInstruction, type WeekFine } from "./weekly-summary";

const fine = (o: Partial<WeekFine> & { playerId: string; name: string }): WeekFine =>
  ({ amountCzk: 50, status: "paid", stance: "accepts", fact: "Na tréninku chyběl: Zaspal", ...o });

const week = summarizeWeek([
  fine({ playerId: "p1", name: "Filip Pešek" }), fine({ playerId: "p1", name: "Filip Pešek", stance: "grumbles" }),
  fine({ playerId: "cap", name: "Karel Kapitán" }),
  fine({ playerId: "p2", name: "Jan Novák", stance: "objects" }),
  fine({ playerId: "p3", name: "Petr Učeň", status: "refused", stance: "refuses", amountCzk: 200 }),
], 900)!;

describe("týdenní souhrn pokut od kapitána", () => {
  it("týden začíná pondělím", () => {
    expect(mondayOf("2026-12-28")).toBe("2026-12-28");
    expect(mondayOf("2027-01-03")).toBe("2026-12-28");
  });

  it("sečte, kdo platil, kdo dluží a komu to vadí", () => {
    expect(week).toMatchObject({ total: 200, objectors: [{ playerId: "p2", name: "Jan Novák" }], grumblers: [{ playerId: "p1", name: "Filip Pešek" }], fund: 900 });
    expect(week.debtors).toEqual([{ playerId: "p3", name: "Petr Učeň", amount: 200 }]);
    expect(summaryFacts(week, "cap")).toBe("Zaplatili 3 kluci, dohromady 200 Kč. Nejvíc Filip Pešek, 100 Kč. Dluží: Petr Učeň 200 Kč. Nefér to přijde: Jan Novák. Bručí: Filip Pešek. V kase je 900 Kč.");
  });

  it("bez pokut souhrn není; jeden platící bez součtu a kapitán o sobě v první osobě", () => {
    expect(summarizeWeek([], 100)).toBeNull();
    expect(summaryFacts(summarizeWeek([fine({ playerId: "p1", name: "Filip Pešek" })], 0)!, "cap")).toBe("Zaplatil jen Filip Pešek, 50 Kč.");
    expect(summaryFacts(summarizeWeek([fine({ playerId: "cap", name: "Karel Kapitán" })], 0)!, "cap")).toBe("Platil jsem jen já, 50 Kč.");
    expect(summaryFacts(summarizeWeek([fine({ playerId: "p3", name: "Petr Učeň", status: "refused" })], 0)!, "cap")).toBe("Do kasy nepřišla ani koruna. Dluží: Petr Učeň 50 Kč.");
  });

  it("když bručí sám kapitán, nepíše o sobě jménem", () => {
    const s = summarizeWeek([
      fine({ playerId: "cap", name: "Karel Kapitán", stance: "grumbles" }), fine({ playerId: "p1", name: "Filip Pešek", stance: "grumbles" }),
    ], 0)!;
    expect(summaryFacts(s, "cap")).toBe("Zaplatili 2 kluci, dohromady 100 Kč. Bručí: Filip Pešek. Mně samotnému už jich přijde moc.");
    expect(summaryInstruction(s, "cap")).toContain("Ty sám jsi zaplatil, ale vadí ti");
    expect(summaryInstruction(s, "cap")).not.toContain("Karel Kapitán");
    const own = summarizeWeek([fine({ playerId: "cap", name: "Karel Kapitán", stance: "objects" })], 0)!;
    expect(summaryFacts(own, "cap")).toBe("Platil jsem jen já, 50 Kč. Moje pokuta mi fér nepřijde.");
  });

  it("při stejných částkách nikdo „nejvíc“ neplatil", () => {
    const s = summarizeWeek([fine({ playerId: "p1", name: "Filip Pešek" }), fine({ playerId: "p2", name: "Jan Novák" })], 0)!;
    expect(summaryFacts(s, "cap")).toBe("Zaplatili 2 kluci, dohromady 100 Kč.");
  });

  it("pokyn pro model nese částky, dlužníky i kapitána v první osobě", () => {
    const text = summaryInstruction(week, "cap");
    expect(text).toContain("vybralo 200 Kč, počet hráčů, kteří platili: 3.");
    expect(text).toContain("- Petr Učeň odmítl zaplatit a dluží 200 Kč.");
    // Stížnost jen jedna: nefér pokuta má přednost před bručením.
    expect(text).toContain("- Jan Novák říká, že jeho pokuta nebyla fér.");
    expect(text).not.toContain("Filip Pešek");
    expect(text).toContain("ve třech krátkých větách");
    expect(text).not.toMatch(/—/);
    const own = summarizeWeek([fine({ playerId: "cap", name: "Karel Kapitán", status: "refused" })], 0)!;
    expect(summaryInstruction(own, "cap")).toContain("Ty sám jsi odmítl zaplatit 50 Kč.");
    expect(summaryInstruction(own, "cap")).toContain("Minulý týden nikdo nezaplatil.");
  });

  it("klidný týden: jen kolik se vybralo a co je v kase", () => {
    const text = summaryInstruction(summarizeWeek([fine({ playerId: "p1", name: "Filip Pešek" })], 300)!, "cap");
    expect(text).toContain("platil jen Filip Pešek");
    expect(text).toContain("ve dvou krátkých větách");
    expect(text).toContain("že v kase je teď 300 Kč");
  });

  it("text modelu s jinou částkou, bez součtu, bez dlužníka nebo s cizím jménem se nepoužije", () => {
    const squad = ["Filip Pešek", "Jan Novák", "Petr Učeň", "Adam Dvořák"];
    const check = (body: string) => contradictsSummary(body, week, "cap", squad);
    expect(check("Trenére, vybralo se 200 Kč. Učeň platit odmítl a Novákovi to přijde nefér.")).toBeNull();
    expect(check("Trenére, vybralo se 250 Kč. Učeň dluží.")).toContain("250");
    expect(check("Trenére, kluci zaplatili. Učeň dluží.")).toContain("vybralo");
    expect(check("Trenére, vybralo se 200 Kč.")).toContain("dlužník");
    expect(check("Vybralo se 200 Kč, Učeň dluží a Dvořák se divil.")).toContain("Dvořák");
  });
});
