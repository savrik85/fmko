import { describe, expect, it } from "vitest";
import { daysPhrase, suspensionSms, matchesPhrase, injurySms, injuredAtMatchText, suspendedAtMatchText } from "./injury-sms";

const IDS = Array.from({ length: 60 }, (_, i) => `hrac-${i}`);

describe("SMS o zranění a stopce", () => {
  it("skloňuje dny a zápasy", () => {
    expect([1, 2, 4, 5, 12].map(daysPhrase)).toEqual(["den", "2 dny", "4 dny", "5 dní", "12 dní"]);
    expect([1, 3, 7].map(matchesPhrase)).toEqual(["1 zápas", "3 zápasy", "7 zápasů"]);
    for (const id of IDS) expect(suspensionSms(id, 2)).toContain("2 zápasy");
  });

  it("typ zranění česky, ne jak leží v databázi", () => {
    for (const id of IDS) {
      const t = injurySms(id, "kotnik", 2);
      expect(t).toMatch(/kotník/i);
      expect(t).toContain("2 dny");
      expect(t).not.toMatch(/kotnik|[{}]/);
      expect(injurySms(id, "neznamy", 1)).toMatch(/zranění/i);
    }
  });

  it("stejný hráč má stejný text, různí hráči se střídají", () => {
    expect(injurySms("abc", "sval", 3)).toBe(injurySms("abc", "sval", 3));
    expect(new Set(IDS.map((id) => injurySms(id, "sval", 3))).size).toBeGreaterThan(6);
    expect(new Set(IDS.map((id) => suspensionSms(id, 1))).size).toBeGreaterThan(4);
  });

  it("v zápase nese popis zranění a zápas od zápasu se mění", () => {
    for (const id of IDS) expect(injuredAtMatchText(id, "kolo-1", "Koleno")).toMatch(/koleno/i);
    expect(new Set(IDS.map((_, i) => injuredAtMatchText("hrac-1", `kolo-${i}`, "koleno"))).size).toBeGreaterThan(7);
    expect(new Set(IDS.map((_, i) => suspendedAtMatchText("hrac-1", `kolo-${i}`))).size).toBeGreaterThan(5);
    expect(injuredAtMatchText("hrac-1", "kolo-1", null)).toBe("Jsem zraněný, nemůžu hrát.");
  });
});
