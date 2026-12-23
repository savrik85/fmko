import { describe, expect, it } from "vitest";
import { nextMatchText, type NextMatch } from "./play";
import type { HallTeam } from "./engine";
import { inOwnGender, opponentBriefing } from "./scouts";
import type { CarpMatchRow } from "./store";
import { resultText } from "./tick";

const match = (over: Partial<NextMatch>): NextMatch => ({ bracket: "carp", stage: "qf", day: "2026-12-30", at: "2026-12-30T17:00:00.000Z", home: "a", away: "b", ...over });

describe("zpráva o dalším soupeři", () => {
  it("po skupině řekne, o co se hraje, kdy a proti komu", () => {
    const noon = "2026-12-30T11:00:00.000Z";
    expect(nextMatchText(match({ stage: "r16", at: noon }), "FK Volary", true)).toBe("Ze skupiny jdete rovnou do boje o Zlatého kapra! Osmifinále hrajete ve středu ve 12:00 proti týmu FK Volary. Podruhé hrajete v 18:00, i kdybyste prohráli.");
    expect(nextMatchText(match({ bracket: "salad", stage: "r16", at: noon }), "FK Volary", true)).toContain("Bramborový salát, osmifinále máte ve středu ve 12:00 proti týmu FK Volary.");
  });

  it("další kola mají správný čas", () => {
    expect(nextMatchText(match({}), "FK Volary", false)).toBe("Ve čtvrtfinále na vás čeká FK Volary. Hraje se v 18:00, do té doby si nohy trochu odpočinou.");
    expect(nextMatchText(match({ stage: "scale" }), "FK Volary", false)).toMatch(/^O kapří šupinu hrajete v 18:00 proti týmu FK Volary\. .*2\s000\sKč\.$/);
    expect(nextMatchText(match({ stage: "sf", day: "2027-01-01", at: "2027-01-01T11:00:00.000Z" }), "FK Volary", false)).toBe("Soupeř v semifinále je FK Volary. Hraje se v pátek ve 12:00.");
    expect(nextMatchText(match({ stage: "final", day: "2027-01-01", at: "2027-01-01T17:00:00.000Z" }), "FK Volary", false)).toBe("Ve finále na vás čeká FK Volary. Výkop je v 18:00.");
  });
});

describe("zpráva o výsledku", () => {
  const final = { bracket: "carp", stage: "final", home_team_id: "a", away_team_id: "b", home_score: 1, away_score: 1, home_pens: 3, away_pens: 2, winner_team_id: "a" } as CarpMatchRow;

  it("skóre i penalty čte každý tým ze své strany", () => {
    expect(resultText(final, true, "FK Volary")).toBe("Výhra 1:1, na penalty 3:2, soupeř FK Volary. To je zlato a 70 000 Kč k tomu!");
    expect(resultText({ ...final, bracket: "salad", stage: "qf" } as CarpMatchRow, false, "FK Vimperk")).toContain("na účet vám posílám 4 000 Kč");
    expect(resultText({ ...final, stage: "scale" } as CarpMatchRow, true, "FK Vimperk")).toMatch(/Šupina je vaše a s ní 2\s000\sKč/);
    expect(resultText(final, false, "FK Vimperk")).toBe("Prohra 1:1, na penalty 2:3, soupeř FK Vimperk. Stříbro je vaše a s ním 40 000 Kč, posílám na účet.");
  });
});

describe("zpráva skauta o soupeři", () => {
  const team = { plan: { style: "press" }, fours: [[{ legs: 90 }], [{ legs: 60 }], [{ legs: 80 }]] } as unknown as HallTeam;

  it("řekne, kdy se hraje, co čekat, a o sobě mluví ve svém rodě", () => {
    const text = opponentBriefing("FK Volary", team, "zítra ve 12:00", 20, "seed");
    expect(inOwnGender(text, "f")).toMatch(/^👀 Okoukla jsem soupeře, zítra ve 12:00 hrajete proti týmu FK Volary\. Čekej .* Nejmíň sil má jeho .* čtveřice\. Dala bych za to ruku do ohně\.$/);
    expect(inOwnGender(text, "m")).toMatch(/^👀 Okoukl jsem soupeře.*Dal bych za to ruku do ohně\.$/);
  });

  it("o týmu bez hráčů si nic nevymýšlí", () => {
    expect(inOwnGender(opponentBriefing("FK Volary", null, "dnes v 18:00", 20, "seed"), "m")).toBe("👀 Okoukl jsem soupeře, dnes v 18:00 hrajete proti týmu FK Volary. Zatím nemají dost hráčů.");
  });
});
