/** Kdy se kluk z U21 dotáhne na laťku áčka. Záložka Rozvoj i widget na Domů říkají a řadí totéž. */

export interface PromotionOutlook {
  hodnoceni: number;
  /** Kolik sezón chybí do úrovně základní sestavy áčka, `null` = už ji nestihne. */
  sezonDoAcka: number | null;
  pripravenyDoAcka: boolean;
}

export function promotionText({ pripravenyDoAcka, sezonDoAcka }: PromotionOutlook): string {
  if (pripravenyDoAcka) return "Už na to má";
  if (!sezonDoAcka) return "Nedotáhne se";
  if (sezonDoAcka === 1) return "Za sezónu";
  return sezonDoAcka <= 4 ? `Za ${sezonDoAcka} sezóny` : `Za ${sezonDoAcka} sezón`;
}

/** Kdo dřív prorazí: připravení nahoře, potom podle počtu sezón a hodnocení. */
export function byPromotion(a: PromotionOutlook, b: PromotionOutlook): number {
  if (a.pripravenyDoAcka !== b.pripravenyDoAcka) return a.pripravenyDoAcka ? -1 : 1;
  return (a.sezonDoAcka ?? 99) - (b.sezonDoAcka ?? 99) || b.hodnoceni - a.hodnoceni;
}
