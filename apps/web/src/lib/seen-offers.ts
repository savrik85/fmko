/**
 * Přestupové nabídky, které už trenér viděl, ať odznak nesvítí i po zhlédnutí. Pamatuje si to
 * databáze podle účtu (API /api/me/offers-seen), takže odznak zhasne na všech zařízeních naráz.
 * Když protistrana pošle protinabídku, změní se otisk a nabídka je zase nová.
 */
import { offerFingerprint, type FingerprintedOffer } from "@okresni-masina/shared";
import { apiFetch } from "@/lib/api";

export interface OfferLike extends FingerprintedOffer {
  on_turn?: boolean;
  /** Trenér už nabídku v tomhle stavu viděl. Posílá jen API pro odznaky. */
  seen?: boolean;
}

export interface OffersPayload {
  incoming?: OfferLike[] | null;
  outgoing?: OfferLike[] | null;
  incomingBids?: OfferLike[] | null;
  outgoingBids?: OfferLike[] | null;
}

/** Do prosince 2026 si viděné nabídky pamatoval jen prohlížeč. Jednou se přenesou do databáze. */
const OLD_BROWSER_KEY_PREFIX = "fmko_seen_offers_";

/** Otisky odeslané z téhle otevřené hry: odznak zhasne hned a nečeká na odpověď databáze. */
const sentFingerprints = new Set<string>();

/** Odznak svítí jen u nabídek, na které má trenér odpovědět. */
function offersOnTurn(offers: OffersPayload): OfferLike[] {
  return [offers.incoming, offers.outgoing, offers.incomingBids, offers.outgoingBids]
    .flatMap((list) => list ?? [])
    .filter((offer) => offer.on_turn);
}

async function saveSeen(seen: Record<string, string>): Promise<void> {
  const fingerprints = Object.values(seen);
  fingerprints.forEach((fingerprint) => sentFingerprints.add(fingerprint));
  try {
    await apiFetch("/api/me/offers-seen", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seen }),
    });
  } catch (e) {
    fingerprints.forEach((fingerprint) => sentFingerprints.delete(fingerprint));
    throw e;
  }
}

/** Zapíše nabídky, které má trenér právě na obrazovce. Chyba API se vyhodí a odznak se vrátí. */
export async function markOffersSeen(offers: OffersPayload): Promise<void> {
  const fresh = offersOnTurn(offers).map((offer) => [offer.id, offerFingerprint(offer)])
    .filter(([, fingerprint]) => !sentFingerprints.has(fingerprint));
  if (fresh.length > 0) await saveSeen(Object.fromEntries(fresh));
}

/** Kolik nabídek čeká na trenéra a ještě je neviděl. */
export function countUnseenOffers(offers: OffersPayload): number {
  return offersOnTurn(offers).filter((offer) => !offer.seen && !sentFingerprints.has(offerFingerprint(offer))).length;
}

/** Přenese viděné nabídky ze starého úložiště prohlížeče, ať na ně odznak nevyskočí znovu. */
export async function moveOldSeenOffers(teamId: string): Promise<void> {
  const key = `${OLD_BROWSER_KEY_PREFIX}${teamId}`;
  let seen: Record<string, string>;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    seen = JSON.parse(raw) as Record<string, string>;
  } catch (e) {
    console.warn("Viděné nabídky: staré úložiště prohlížeče nejde přečíst:", e);
    return;
  }
  await saveSeen(seen);
  localStorage.removeItem(key);
}
