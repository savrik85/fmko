import { describe, expect, it } from "vitest";
import { giftCost, splitRaffle, TICKET_INCOME, ticketsSold } from "./money";

describe("lístky na ples", () => {
  const sold = (averageAttendance: number | null, choice: "with_players" | "alone" | "skip" | null, fanLeader: number | null = null) =>
    ticketsSold({ averageAttendance, choice, fanLeader });

  it("desetina průměrné domácí návštěvy, sám o třetinu míň, bez účasti nic", () => {
    expect(sold(349, "with_players")).toBe(35);
    expect(sold(349, "with_players") * TICKET_INCOME).toBe(1750);
    expect(sold(349, "alone")).toBe(23);
    expect(sold(349, "skip")).toBe(0);
    expect(sold(349, null)).toBe(0);
  });

  it("nejmíň 10 a nejvýš 60, i bez odehraného domácího zápasu", () => {
    expect(sold(56, "with_players")).toBe(10);
    expect(sold(811, "with_players")).toBe(60);
    expect(sold(null, "with_players")).toBe(10);
  });

  it("šéf fanklubu přidá 20 až 50 % a bez trenéra prodá polovinu", () => {
    expect(sold(400, "with_players", 0)).toBe(48);
    expect(sold(400, "with_players", 20)).toBe(60);
    expect(sold(811, "with_players", 20)).toBe(90);
    expect(sold(400, "skip", 0)).toBe(24);
    expect(sold(400, null, 20)).toBe(30);
  });
});

describe("cena do tomboly", () => {
  it("ekonom ji sežene o 20 až 50 % levněji", () => {
    expect([giftCost(0, null), giftCost(500, null), giftCost(1500, null)]).toEqual([0, 500, 1500]);
    expect(giftCost(1500, 0)).toBe(1200);
    expect(giftCost(1500, 20)).toBe(750);
    expect(giftCost(500, 20)).toBe(250);
    expect(giftCost(1500, 7)).toBe(1040);
  });

  it("výtěžek se rozdělí podle hodnoty cen a ani koruna se neztratí", () => {
    const shares = splitRaffle(100, [{ teamId: "a", gift: 1500 }, { teamId: "b", gift: 500 }, { teamId: "c", gift: 0 }]);
    expect(Object.fromEntries(shares)).toEqual({ a: 2250, b: 750 });
    const uneven = splitRaffle(101, [{ teamId: "a", gift: 500 }, { teamId: "b", gift: 500 }, { teamId: "c", gift: 1500 }, { teamId: "d", gift: 1500 }]);
    expect([...uneven.values()].reduce((sum, v) => sum + v, 0)).toBe(3030);
    expect(splitRaffle(100, [{ teamId: "a", gift: 0 }]).size).toBe(0);
  });

  it("když cenu dá jen pár klubů, dostane každý nejvýš trojnásobek její hodnoty", () => {
    expect(Object.fromEntries(splitRaffle(1000, [{ teamId: "a", gift: 1500 }, { teamId: "b", gift: 500 }]))).toEqual({ a: 4500, b: 1500 });
  });
});
