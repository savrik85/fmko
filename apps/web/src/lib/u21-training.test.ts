/** Záložka Rozvoj: týden tréninků U21 po dnech a co minuty dělají s růstem kluka. */
import { describe, expect, it } from "vitest";
import { playingTimeText, trainingWeekDays, weekSummary, type U21WeekSession } from "./u21-training";

const session = (date: string, over: Partial<U21WeekSession> = {}): U21WeekSession =>
  ({ date, typeLabel: "Technika", intensity: "normal", movedFrom: null, ...over });

describe("minuty a růst", () => {
  it("kdo hraje, roste rychleji, kdo sedí, pomaleji", () => {
    expect(playingTimeText({ minutes: 540, matches: 6, factor: 1.035 })).toEqual({ played: "Hrál 540 z 540 minut", growth: "roste o 4 % rychleji", tone: "plus" });
    expect(playingTimeText({ minutes: 312, matches: 6, factor: 0.8725 })).toEqual({ played: "Hrál 312 z 540 minut", growth: "roste o 13 % pomaleji", tone: "minus" });
    expect(playingTimeText({ minutes: 0, matches: 6, factor: 0.65 })).toEqual({ played: "Hrál 0 z 540 minut", growth: "roste o 35 % pomaleji", tone: "minus" });
  });

  it("kdo hrál i jinde než za U21, může mít minut víc, než kolik jich U21 odehrála", () => {
    expect(playingTimeText({ minutes: 720, matches: 6, factor: 1.2 })).toEqual({ played: "Hrál 720 minut", growth: "roste o 20 % rychleji", tone: "plus" });
  });

  it("rozdíl pod půl procenta se neříká", () => {
    expect(playingTimeText({ minutes: 270, matches: 3, factor: 1.004 })).toEqual({ played: "Hrál 270 z 270 minut", growth: "roste běžně", tone: null });
  });

  it("po méně než třech zápasech se růst nehodnotí", () => {
    expect(playingTimeText({ minutes: 90, matches: 2, factor: null })).toEqual({ played: "Zatím málo zápasů", growth: null, tone: null });
  });
});

describe("týden po dnech", () => {
  it("tréninky a zápasy podle data, u přesunutého odkud je", () => {
    expect(trainingWeekDays({
      sessions: [session("2026-12-28"), session("2026-12-30", { intensity: "light", movedFrom: 2 }), session("2026-12-31", { typeLabel: "Kondice", intensity: "hard" })],
      matches: ["2027-01-01", "2026-12-29"], coach: null,
    })).toEqual([
      { date: "2026-12-28", label: "Pondělí 28. 12.", match: false, training: "Technika", note: "" },
      { date: "2026-12-29", label: "Úterý 29. 12.", match: true, training: null, note: "" },
      { date: "2026-12-30", label: "Středa 30. 12.", match: false, training: "Technika", note: "lehký, přesunuto z úterý" },
      { date: "2026-12-31", label: "Čtvrtek 31. 12.", match: false, training: "Kondice", note: "tvrdý" },
      { date: "2027-01-01", label: "Pátek 1. 1.", match: true, training: null, note: "" },
    ]);
  });

  it("den, ze kterého se přesunulo, je ve správném tvaru", () => {
    const from = (movedFrom: number) => trainingWeekDays({ sessions: [session("2026-12-28", { movedFrom })], matches: [], coach: null })[0]?.note;
    expect([1, 2, 3, 4, 5, 6, 0].map(from)).toEqual([
      "přesunuto z pondělí", "přesunuto z úterý", "přesunuto ze středy", "přesunuto ze čtvrtka", "přesunuto z pátku", "přesunuto ze soboty", "přesunuto z neděle",
    ]);
  });
});

describe("shrnutí na zabalené kartě", () => {
  const week = (count: number, coach: { id: string; name: string; roleLabel: string } | null = null) =>
    weekSummary({ sessions: Array.from({ length: count }, (_, i) => session(`2026-12-2${8 + i}`)), matches: [], coach });

  it("kolik tréninků a kdo je vede", () => {
    const coach = { id: "c", name: "Zuzana Papoušková", roleLabel: "Trenérka U21" };
    expect([week(1, coach), week(3, coach), week(5, coach)]).toEqual([
      "1 trénink, vede ho Zuzana Papoušková.", "3 tréninky, vede je Zuzana Papoušková.", "5 tréninků, vede je Zuzana Papoušková.",
    ]);
  });

  it("bez trenéra podle plánu klubu, bez tréninku to řekne", () => {
    expect([week(2), week(0)]).toEqual(["2 tréninky podle tvého plánu.", "Tento týden se netrénuje."]);
  });
});
