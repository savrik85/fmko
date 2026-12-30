import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { villageFact } from "./village-fact";

type VillageFacts = { name: string; facts: string[] };

const readMigration = (file: string) => readFileSync(new URL(`../../../../../api/migrations/${file}`, import.meta.url), "utf8");
const parseFacts = (json: string) => JSON.parse(json.replaceAll("''", "'")) as string[];

/** Zajímavosti obcí z migrace okresu: `('cl-…', name, …, lat, lng, '["…"]')`. */
function insertedFacts(sql: string, prefix: string): VillageFacts[] {
  return [...sql.matchAll(new RegExp(`^\\('${prefix}-[^']+', '([^']+)', .*?, '(\\[.*\\])'\\)[,;]$`, "gm"))]
    .map((m) => ({ name: m[1], facts: parseFacts(m[2]) }));
}

/** Obce, které v databázi už byly a migrace je jen doplnila: `UPDATE villages SET …, flavor_facts = '["…"]'`. */
function updatedFacts(sql: string): VillageFacts[] {
  return [...sql.matchAll(/^UPDATE villages SET .*?flavor_facts = '(\[.*\])'\nWHERE id = '([^']+)';$/gm)]
    .map((m) => ({ name: m[2], facts: parseFacts(m[1]) }));
}

describe("zajímavosti obcí nových okresů", () => {
  const decin = readMigration("0366_district_decin.sql");

  it.each([
    { district: "Česká Lípa", count: 57, villages: insertedFacts(readMigration("0360_district_ceska_lipa.sql"), "cl") },
    { district: "Děčín", count: 52, villages: [...insertedFacts(decin, "dc"), ...updatedFacts(decin)] },
    { district: "Příbram", count: 120, villages: insertedFacts(readMigration("0371_district_pribram.sql"), "pb") },
  ])("$district: úvodní stránka má co ukázat u každé z $count obcí, a to hned první větu", ({ count, villages }) => {
    expect(villages).toHaveLength(count);
    for (const v of villages) {
      expect(villageFact({ name: v.name, flavor_facts: JSON.stringify(v.facts) }), v.name).toBe(v.facts[0].replace(/\.?$/, "."));
    }
  });
});
