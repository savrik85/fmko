/** Dva návrhy na totéž: hráč má vidět, který z nich platí, když projdou oba. */
import { describe, expect, it } from "vitest";
import { overlapNote, sameRuleOpen } from "./proposal-overlap";

const proposal = (id: string, over: Partial<Parameters<typeof overlapNote>[0]> = {}) => ({
  id, kind: "referee_fee", status: "open", title: `Návrh ${id}`, createdAt: "2026-12-26T10:00:00Z", payload: { value: 600 }, ...over,
});

const older = proposal("starší", { createdAt: "2026-12-26T10:47:14Z" });
const newer = proposal("novější", { createdAt: "2026-12-26T18:08:53Z" });

describe("souběžné návrhy", () => {
  it("u staršího řekne, že ho pozdější přebije", () => {
    expect(overlapNote(older, [newer, older])).toBe("Totéž řeší i „Návrh novější“. Když projdou oba, platí ten, protože je podaný později.");
  });

  it("u novějšího řekne, že platí on", () => {
    expect(overlapNote(newer, [newer, older])).toBe("Totéž řeší i „Návrh starší“. Když projdou oba, platí tenhle, protože je podaný později.");
  });

  it("u tří a víc jmenuje poslední", () => {
    const third = proposal("třetí", { createdAt: "2026-12-27T08:00:00Z" });
    expect(overlapNote(older, [third, newer, older])).toBe("Na totéž je na programu víc návrhů. Když jich projde víc, platí poslední podaný, tedy „Návrh třetí“.");
    expect(overlapNote(third, [third, newer, older])).toBe("Na totéž je na programu víc návrhů. Když jich projde víc, platí tenhle, protože je podaný jako poslední.");
  });

  it("mlčí u jiné sazby, uzavřeného návrhu a u bodů bez hodnoty, třeba dvou vyškrtnutí", () => {
    expect(overlapNote(older, [older, proposal("x", { kind: "referee_training_budget" })])).toBeNull();
    expect(overlapNote(older, [older, proposal("x", { status: "withdrawn" })])).toBeNull();
    expect(overlapNote({ ...older, status: "passed" }, [older, newer])).toBeNull();
    const ban = (id: string) => proposal(id, { kind: "referee_ban", payload: {} });
    expect(overlapNote(ban("a"), [ban("a"), ban("b")])).toBeNull();
  });

  it("formuláři vrátí poslední otevřený návrh téhož druhu", () => {
    expect(sameRuleOpen("referee_fee", [newer, older])?.id).toBe("novější");
    expect(sameRuleOpen("win_bonus", [newer, older])).toBeNull();
  });
});
