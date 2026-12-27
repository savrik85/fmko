import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { villageFact } from "./village-fact";

/** Zajímavosti obcí z migrace okresu: `(id, name, …, lat, lng, '["…"]')`. */
function factsFromMigration(file: string): Array<{ name: string; facts: string[] }> {
  const sql = readFileSync(new URL(`../../../../../api/migrations/${file}`, import.meta.url), "utf8");
  return [...sql.matchAll(/^\('cl-[^']+', '([^']+)', .*?, '(\[.*\])'\)[,;]$/gm)]
    .map((m) => ({ name: m[1], facts: JSON.parse(m[2].replaceAll("''", "'")) as string[] }));
}

describe("zajímavosti obcí okresu Česká Lípa", () => {
  const villages = factsFromMigration("0360_district_ceska_lipa.sql");

  it("úvodní stránka má co ukázat u každé z 57 obcí, a to hned první větu", () => {
    expect(villages).toHaveLength(57);
    for (const v of villages) {
      expect(villageFact({ name: v.name, flavor_facts: JSON.stringify(v.facts) }), v.name).toBe(v.facts[0].replace(/\.?$/, "."));
    }
  });
});
