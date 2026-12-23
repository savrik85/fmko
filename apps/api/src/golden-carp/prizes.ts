/**
 * O zlatého kapra: odměny. Peníze dává sponzor a startovné, něco si odveze každý účastník.
 * Tabulka je pevná, ať jde slíbit už v pozvánce; sponzor doplatí, co startovné nepokryje.
 */

import type { CarpMatchRow } from "./store";
import { TEAMS } from "./format";

/** Hlavní sponzor. Firma je z katalogu sponzorů hry (district_sponsors, Strakonice). */
export const SPONSOR = "Blatenská ryba";

/** Kde klub skončil. */
export type FinalPlace =
  | "winner" | "final" | "third" | "fourth" | "qf" | "r16"
  | "salad_winner" | "salad_final" | "salad_third" | "salad_fourth" | "salad_qf" | "salad_r16";

export const PRIZES: Record<FinalPlace, { prize: number; label: string }> = {
  winner: { prize: 70000, label: "vítězství" },
  final: { prize: 40000, label: "2. místo" },
  third: { prize: 25000, label: "3. místo" },
  fourth: { prize: 16000, label: "4. místo" },
  qf: { prize: 8000, label: "čtvrtfinále" },
  r16: { prize: 4000, label: "osmifinále" },
  salad_winner: { prize: 18000, label: "vítěz Bramborového salátu" },
  salad_final: { prize: 8000, label: "2. místo v Bramborovém salátu" },
  salad_third: { prize: 6000, label: "3. místo v Bramborovém salátu" },
  salad_fourth: { prize: 5000, label: "4. místo v Bramborovém salátu" },
  salad_qf: { prize: 4000, label: "čtvrtfinále Bramborového salátu" },
  salad_r16: { prize: 2000, label: "osmifinále Bramborového salátu" },
};

/** Zápas o kapří šupinu do peněženky, který hrají poražení z osmifinále: bere jen vítěz, k odměně za osmifinále. */
export const SCALE_PRIZE = 2000;
const SCALE_MATCHES = 8;

/** Kolik klubů na kterém místě skončí. */
export const PLACES: ReadonlyArray<{ place: FinalPlace; clubs: number }> = ([
  ["winner", 1], ["final", 1], ["third", 1], ["fourth", 1], ["qf", 4], ["r16", 8],
  ["salad_winner", 1], ["salad_final", 1], ["salad_third", 1], ["salad_fourth", 1], ["salad_qf", 4], ["salad_r16", 8],
] as const).map(([place, clubs]) => ({ place, clubs }));

/** Kolik se celkem rozdá a kolik z toho dá sponzor. */
export function prizeMoney(entryFee: number): { total: number; sponsor: number } {
  const total = PLACES.reduce((sum, p) => sum + p.clubs * PRIZES[p.place].prize, 0) + SCALE_MATCHES * SCALE_PRIZE;
  return { total, sponsor: total - TEAMS * entryFee };
}

/** Kde klub skončil tímhle zápasem; null = hraje dál, je to teprve skupina, nebo jde jen o šupinu. */
export function placeAfter(m: Pick<CarpMatchRow, "bracket" | "stage">, won: boolean): FinalPlace | null {
  if (m.stage === "group" || m.bracket === "group" || m.stage === "scale") return null;
  const salad = m.bracket === "salad";
  if (m.stage === "final") return salad ? (won ? "salad_winner" : "salad_final") : won ? "winner" : "final";
  if (m.stage === "third") return salad ? (won ? "salad_third" : "salad_fourth") : won ? "third" : "fourth";
  if (won || m.stage === "sf") return null;
  return salad ? `salad_${m.stage}` : m.stage;
}
