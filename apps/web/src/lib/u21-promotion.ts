/** Kdy se kluk z U21 dotáhne na laťku áčka. Záložka Rozvoj i widget na Domů říkají a řadí totéž. */

export interface PromotionOutlook {
  hodnoceni: number;
  /** Kolik sezón chybí do úrovně základní sestavy áčka, `null` = už ji nestihne. */
  sezonDoAcka: number | null;
  /** Vešel by se do základní sestavy áčka. */
  pripravenyDoAcka: boolean;
  /** Na základ ještě nemá, ale v áčku by obstál jako střídající. */
  readyForBench?: boolean;
}

const seasonsText = (n: number): string => (n === 1 ? "za sezónu" : `za ${n} ${n <= 4 ? "sezóny" : "sezón"}`);

export function promotionText({ pripravenyDoAcka, readyForBench, sezonDoAcka }: PromotionOutlook): string {
  if (pripravenyDoAcka) return "Má na základ";
  if (readyForBench) return "Má na lavičku";
  return sezonDoAcka ? seasonsText(sezonDoAcka).replace(/^z/, "Z") : "Nedotáhne se";
}

/** U toho, kdo má zatím jen na lavičku: kdy se dotáhne do základu. */
export function starterOutlookText({ pripravenyDoAcka, readyForBench, sezonDoAcka }: PromotionOutlook): string | null {
  if (pripravenyDoAcka || !readyForBench) return null;
  return sezonDoAcka ? `do základu ${seasonsText(sezonDoAcka)}` : "na základ se nedotáhne";
}

/** Kluk si o áčko řekl v SMS (`asked`), nebo kvůli němu trucuje (`sulking`). */
export type FirstTeamWish = "asked" | "sulking";

export const firstTeamWishText = (wish: FirstTeamWish | null | undefined): string | null =>
  wish === "sulking" ? "Trucuje, že je pořád v U21. Na tréninky skoro nechodí."
    : wish === "asked" ? "Psal ti, že chce do áčka." : null;

const rank = (p: PromotionOutlook): number => (p.pripravenyDoAcka ? 0 : p.readyForBench ? 1 : 2);

/** Kdo dřív prorazí: nahoře ti na základ, pod nimi na lavičku, potom podle počtu sezón a hodnocení. */
export function byPromotion(a: PromotionOutlook, b: PromotionOutlook): number {
  return rank(a) - rank(b) || (a.sezonDoAcka ?? 99) - (b.sezonDoAcka ?? 99) || b.hodnoceni - a.hodnoceni;
}
