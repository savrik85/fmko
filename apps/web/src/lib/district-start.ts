import type { DistrictStart } from "@okresni-masina/shared";

/** Kdy se v okrese začne hrát. Stejné věty vidí zájemce při registraci i při zakládání klubu. */

/** Hraje se v okrese hned, bez čekání na novou ligu nebo sezónu? */
export function playsNow(start: DistrictStart | null | undefined): boolean {
  return start?.mode === "join" && !start.startsAfter;
}

/** Krátký dovětek k okresu ve výběru. */
export function startLabel(start: DistrictStart | null | undefined): string {
  if (!start) return "volné místo";
  if (start.startsAfter || start.mode === "new_league_preseason") return "liga od nové sezóny";
  return start.mode === "join" ? "hraj hned" : "nová liga za pár dní";
}

/** Věta o tom, kdy se v okrese začne hrát. Null = hraje se hned. */
export function startNote(district: string, start: DistrictStart | null | undefined): string | null {
  if (!start || playsNow(start)) return null;
  if (start.mode === "new_league") return `V okrese ${district} zakládáš novou ligu. Ostatní kluby zatím povedou AI trenéři a hrát se začne během pár dní.`;
  const after = start.startsAfter ? new Date(start.startsAfter) : null;
  const date = after && !Number.isNaN(after.getTime()) ? ` po ${after.getDate()}. ${after.getMonth() + 1}.` : ".";
  const reason = start.mode === "join"
    ? `Liga v okrese ${district} začne hrát až s novou sezónou${date}`
    : `V okrese ${district} zakládáš novou ligu, ale do konce sezóny už zbývá málo hracích dnů. Liga začne až s novou sezónou${date}`;
  return `${reason} Do té doby tě čeká přípravné období: trénink, přestupy a přáteláky.`;
}
