import { describe, expect, it } from "vitest";
import { ownMatchNews, type MatchOutcome, type OwnMatch } from "./match-line-texts";

const SCORE: Record<MatchOutcome, [string, string]> = { win: ["3:1", "1:3"], draw: ["2:2", "2:2"], loss: ["1:3", "3:1"] };
const match = (id: string, outcome: MatchOutcome): OwnMatch => ({
  id, team: "TJ Sokol", opponent: "SK Lhota", isHome: true, round: 5, outcome,
  score: SCORE[outcome][0], opponentScore: SCORE[outcome][1],
});

describe("zpráva o vlastním zápase", () => {
  it.each(["win", "draw", "loss"] as const)("%s: stejný zápas dá stejný text, různé zápasy se liší", (outcome) => {
    expect(ownMatchNews(match("m1", outcome))).toEqual(ownMatchNews(match("m1", outcome)));
    const news = Array.from({ length: 60 }, (_, i) => ownMatchNews(match(`m${i}`, outcome)));
    expect(new Set(news.map((n) => n.headline)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(news.map((n) => n.body)).size).toBeGreaterThanOrEqual(5);
  });

  it("titulek nese skóre z pohledu toho, o kom mluví, a text nezačíná číslem", () => {
    for (const outcome of ["win", "draw", "loss"] as const) {
      for (let i = 0; i < 60; i++) {
        const { headline, body } = ownMatchNews(match(`m${i}`, outcome));
        expect(headline).toMatch(/\d:\d/);
        // Vítěz má u svého jména vyšší číslo první, jinak venkovní výhra „bere tři body: 0:3“ vypadá jako prohra.
        if (outcome === "win") expect(headline).toContain("3:1");
        if (/SK Lhota (vyhrává|bere výhru)/.test(headline)) expect(headline).toContain("3:1");
        else if (outcome === "loss") expect(headline).toContain("1:3");
        expect(body).toMatch(/^Domácí zápas 5\. kola, soupeř SK Lhota\. /);
      }
    }
  });
});
