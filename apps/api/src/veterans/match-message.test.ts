/** SMS klubu po zápase výběru: jak hráč hrál, co z toho klub má a kdo se zranil. */
import { describe, expect, it } from "vitest";
import { clubReport, type ReportedPlayer } from "./match-message";

const player = (over: Partial<ReportedPlayer> = {}): ReportedPlayer => ({ name: "Karel Novák", minutes: 90, goals: 0, injury: null, ...over });
const report = (players: ReportedPlayer[], over: Partial<Parameters<typeof clubReport>[0]> = {}) =>
  clubReport({ squad: "Zlatá stezka", opponent: "Strakoničtí dudáci", ours: 2, theirs: 1, players, fee: players.length * 1000, seed: 0, ...over });

describe("zpráva klubu po zápase výběru", () => {
  it("řekne výsledek, jak hráč hrál a kolik klubu přišlo", () => {
    const text = report([player({ goals: 1 })]);
    expect(text).toContain("Výběr Zlatá stezka vyhrál 2:1 s výběrem Strakoničtí dudáci.");
    expect(text).toContain("Karel Novák odehrál celý zápas a dal gól.");
    expect(text.replace(/\u00a0/g, " ")).toContain("1 000 Kč");
  });

  it("remíza a prohra, víc gólů, střídání", () => {
    expect(report([player({ goals: 2, minutes: 60 })], { ours: 2, theirs: 2 })).toContain("remizoval 2:2");
    expect(report([player({ goals: 2, minutes: 60 })], { ours: 1, theirs: 4 })).toContain("prohrál 1:4");
    expect(report([player({ goals: 2, minutes: 60 })])).toContain("Karel Novák odehrál 60 minut a dal 2 góly.");
    expect(report([player({ goals: 5 })])).toContain("a dal 5 gólů.");
    expect(report([player({ minutes: 1 })])).toContain("naskočil až na konci");
    expect(report([player({ minutes: 3 })])).toContain("naskočil až na konci");
  });

  it("dva hráči z jednoho klubu a zranění", () => {
    const text = report([player(), player({ name: "Josef Malý", minutes: 40, injury: { description: "natažený sval", days: 5 } })]);
    expect(text).toContain("Karel Novák odehrál celý zápas.");
    expect(text).toContain("Josef Malý odehrál 40 minut.");
    expect(text).toContain("Josef Malý se zranil: natažený sval, chybět bude asi 5 dní.");
    expect(text.replace(/\u00a0/g, " ")).toContain("2 000 Kč");
  });

  it("pokaždé řekne všechno, co z toho klub má: peníze, obec i trénink mladých", () => {
    for (let seed = 0; seed < 6; seed++) {
      const text = report([player()], { seed }).replace(/\u00a0/g, " ");
      for (const part of ["1 000 Kč", /obec|obci/, /mladí/i, /trénin/]) expect(text, `seed ${seed}`).toMatch(part);
    }
  });

  it("žádná dlouhá pomlčka ani skóre přízně v čísle", () => {
    for (let seed = 0; seed < 6; seed++) {
      const text = report([player()], { seed });
      expect(text).not.toMatch(/[–—]/);
      expect(text).not.toMatch(/přízeň|\+2/);
    }
  });
});
