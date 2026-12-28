import { describe, expect, it } from "vitest";
import { withGender } from "./team-manager-texts";
import type { ReportPlayer } from "./u21-coach-report";
import { REPORT_OPENINGS, READY_LINES, SITTING_LINES, reportText } from "./u21-coach-texts";

const player = (name: string): ReportPlayer => ({ id: name, name, age: 18, rating: 47, minutes: 95, matches: 6 });
const [PETR, JAN] = [player("Petr Mladý"), player("Jan Nový")];
const PICKS = REPORT_OPENINGS.length * Math.max(READY_LINES.length, SITTING_LINES.length);
const everyText = (ready: ReportPlayer[], sitting: ReportPlayer[]) =>
  Array.from({ length: PICKS }, (_, pick) => withGender(reportText({ ready, sitting }, pick), pick % 2 ? "f" : "m"));

describe("pondělní SMS trenéra U21", () => {
  it("v každém znění je jméno, věk a důvod a nezůstane v něm značka", () => {
    for (const text of everyText([PETR], [JAN])) {
      expect(text).toContain("Petr Mladý (18 let, hodnocení 47)");
      expect(text).toContain("Jan Nový (18 let, 95 z 540 minut)");
      expect(text).not.toMatch(/[{}–—]|undefined/);
      expect(text.split("\n")).toHaveLength(3);
    }
    expect(new Set(everyText([PETR], [JAN])).size).toBe(PICKS);
  });

  it("dva kluci jsou v množném čísle, jeden v jednotném", () => {
    for (const text of everyText([PETR, JAN], [PETR, JAN])) {
      expect(text).toMatch(/(mají|dva kluky)/);
      expect(text).toMatch(/hráli víc|by hráli|měli víc/);
      expect(text).not.toMatch(/ má | hrál | měl /);
    }
    for (const text of everyText([PETR], [JAN])) expect(text).not.toMatch(/ mají | hráli | měli |dva kluky/);
  });

  it("skupina, ve které nikdo není, v SMS chybí", () => {
    for (const text of everyText([PETR], [])) expect(text).not.toMatch(/hostování|minut/);
    for (const text of everyText([], [JAN])) expect(text).not.toMatch(/áčk/);
  });
});
