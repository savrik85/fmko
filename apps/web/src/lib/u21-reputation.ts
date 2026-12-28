/** Co dělá reputace U21, slovy pro stránku Reputace. Čísla počítá server (api season/u21-reputation.ts). */
import { plural } from "./plural";

export interface U21Reputation {
  reputation: number;
  tier: { key: string; label: string; note: string };
  /** Body šance, že hráč do 21 let kývne, a o kolik procent víc dětí přijde do akademie. */
  effects: { signing: number; academyPct: number };
  baseline: number;
  gainFactor: number;
  /** Od nejnovějšího. Začátek nemá `delta` ani `rawDelta`. */
  history: Array<{ delta: number | null; rawDelta: number | null; newValue: number; source: string; description: string; gameDate: string }>;
}

const signed = (value: number) => `${value > 0 ? "+" : "−"}${Math.abs(value)}`;

export function signingText(points: number): string {
  return points === 0 ? "beze změny" : `${signed(points)} ${plural(Math.abs(points), "bod", "body", "bodů")} šance`;
}

export function academyText(pct: number): string {
  return pct === 0 ? "beze změny" : `${signed(pct)} %`;
}
