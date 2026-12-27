"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, showError } from "@/lib/api";

/**
 * Tlačítko „Napsat SMS“: najde nebo založí konverzaci a otevře ji v Telefonu.
 *
 * Než požadavek doběhne, další klepnutí nic nepošle (rychlé klikání dřív zakládalo
 * zdvojené konverzace) a chyba se ukáže v dialogu, ne jen v konzoli. Stejně to dělá
 * adresář v Telefonu.
 */
function useOpenConversation() {
  const router = useRouter();
  const busy = useRef(false);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const open = async (id: string, url: string) => {
    if (busy.current) return;
    busy.current = true;
    setOpeningId(id);
    try {
      const res = await apiFetch<{ conversationId: string }>(url, { method: "POST" });
      // Tlačítko zůstane zamčené, dokud se stránka nepřepne na konverzaci.
      router.push(`/telefon/${res.conversationId}`);
    } catch (e) {
      console.error(`otevření konverzace (${url}):`, e);
      const message = e instanceof Error && e.message && e.message !== "API error" && e.message !== "Network error"
        ? e.message
        : "Zkus to prosím znovu.";
      showError("Konverzaci se nepodařilo otevřít", message);
      busy.current = false;
      setOpeningId(null);
    }
  };

  return { open, openingId };
}

/** SMS vlastnímu hráči. */
export function useOpenPlayerConversation(teamId: string | null | undefined) {
  const { open, openingId } = useOpenConversation();
  return {
    open: async (playerId: string) => { if (teamId) await open(playerId, `/api/teams/${teamId}/player-conversation/${playerId}`); },
    openingPlayerId: openingId,
  };
}

/** SMS zaměstnanci klubu. */
export function useOpenStaffConversation(teamId: string | null | undefined) {
  const { open, openingId } = useOpenConversation();
  return {
    open: async (staffId: string) => { if (teamId) await open(staffId, `/api/teams/${teamId}/staff/${staffId}/conversation`); },
    openingStaffId: openingId,
  };
}
