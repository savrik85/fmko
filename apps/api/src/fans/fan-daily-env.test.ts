/**
 * Denní běh musí plachtám i chorálům předat `env`.
 *
 * Bez něj se nic nerozbije: visí katalog a nikde není chyba. Přesně tak se model u plachet
 * v říjnu 2026 ztratil při slučování větví a tři měsíce ho nikdo nepostrádal.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CALLS = /(?:prepoctiTransparent|tikChoralu|zalozDomaciChoral)\((?:c\.)?env\.DB[^)]*\)/g;

describe("model v denním běhu", () => {
  for (const file of ["../season/team-day.ts", "../routes/fans.ts"]) {
    it(`${file}: každé volání předává env`, () => {
      const calls = readFileSync(new URL(file, import.meta.url), "utf8").match(CALLS) ?? [];
      expect(calls).toHaveLength(3);
      for (const call of calls) expect(call).toMatch(/, (?:env|writerEnv)\)$/);
    });
  }

  it("bez modelu je jen rezerva", () => {
    const source = readFileSync(new URL("../season/team-day.ts", import.meta.url), "utf8");
    expect(source).toContain('const writerEnv = team.team_type === "u21" ? undefined : env;');
  });
});
