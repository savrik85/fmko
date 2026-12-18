/**
 * Otisk stavu přestupové nabídky. Podle něj se pozná, jestli ji trenér už v tomhle stavu viděl:
 * protinabídka změní částku nebo toho, kdo táhl naposled, a nabídka je zase nová.
 * Počítá ho web (co právě ukázal) i API (co svítí v odznaku), proto je na jednom místě.
 */

export interface FingerprintedOffer {
  id: string;
  status?: string | null;
  offer_amount?: number | null;
  /** Částka u bidu z trhu. */
  amount?: number | null;
  counter_amount?: number | null;
  last_action_by?: string | null;
  last_action_club_id?: string | null;
}

export function offerFingerprint(offer: FingerprintedOffer): string {
  const amount = offer.counter_amount ?? offer.offer_amount ?? offer.amount ?? 0;
  const lastAction = offer.last_action_club_id ?? offer.last_action_by ?? "";
  return `${offer.id}:${offer.status ?? ""}:${amount}:${lastAction}`;
}
