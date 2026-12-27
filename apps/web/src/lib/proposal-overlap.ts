/**
 * Dva otevřené návrhy na tutéž sazbu. Projít můžou oba a platí ten podaný později
 * (api/src/competition/proposals.ts, nextSeasonRules), což hráč jinak nemá jak zjistit.
 */
import type { Proposal } from "@/app/(hra)/soutez/types";

type Rival = Pick<Proposal, "id" | "kind" | "status" | "title" | "createdAt" | "payload">;

/** Jen návrhy, které něco nastavují na hodnotu. Dvě vyškrtnutí si nepřekážejí. */
const setsValue = (p: Rival) => p.status === "open" && typeof p.payload?.value === "number";
const newestFirst = (a: Rival, b: Rival) => b.createdAt.localeCompare(a.createdAt);

/** Poslední podaný otevřený návrh téhož druhu, pro formulář nového návrhu. */
export function sameRuleOpen<T extends Rival>(kind: string, all: T[]): T | null {
  return all.filter((p) => setsValue(p) && p.kind === kind).sort(newestFirst)[0] ?? null;
}

export function overlapNote(p: Rival, all: Rival[]): string | null {
  if (!setsValue(p)) return null;
  const rivals = all.filter((o) => o.id !== p.id && o.kind === p.kind && setsValue(o)).sort(newestFirst);
  if (rivals.length === 0) return null;
  const latest = rivals[0];
  const wins = p.createdAt.localeCompare(latest.createdAt) > 0;
  if (rivals.length > 1) {
    return `Na totéž je na programu víc návrhů. Když jich projde víc, platí ${wins ? "tenhle, protože je podaný jako poslední" : `poslední podaný, tedy „${latest.title}“`}.`;
  }
  return `Totéž řeší i „${latest.title}“. Když projdou oba, platí ${wins ? "tenhle" : "ten"}, protože je podaný později.`;
}
