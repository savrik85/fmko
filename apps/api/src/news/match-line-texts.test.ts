import { describe, expect, it } from "vitest";
import { ownMatchNews, type MatchOutcome, type OwnMatch } from "./match-line-texts";

const match = (id: string, outcome: MatchOutcome): OwnMatch =>
  ({ id, team: "TJ Sokol", opponent: "SK Lhota", score: "2:1", isHome: true, round: 5, outcome });

describe("zpráva o vlastním zápase", () => {
  it.each(["win", "draw", "loss"] as const)("%s: stejný zápas dá stejný text, různé zápasy se liší", (outcome) => {
    expect(ownMatchNews(match("m1", outcome))).toEqual(ownMatchNews(match("m1", outcome)));
    const news = Array.from({ length: 60 }, (_, i) => ownMatchNews(match(`m${i}`, outcome)));
    expect(new Set(news.map((n) => n.headline)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(news.map((n) => n.body)).size).toBeGreaterThanOrEqual(5);
  });

  it("titulek nese skóre a text nezačíná číslem", () => {
    for (const outcome of ["win", "draw", "loss"] as const) {
      for (let i = 0; i < 60; i++) {
        const { headline, body } = ownMatchNews(match(`m${i}`, outcome));
        expect(headline).toContain("2:1");
        expect(body).toMatch(/^Domácí zápas 5\. kola, soupeř SK Lhota\. /);
      }
    }
  });
});
