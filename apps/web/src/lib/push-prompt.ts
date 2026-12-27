/**
 * Komu se má na Přehledu ukázat výzva k zapnutí upozornění. Rozhoduje databáze podle účtu
 * (API /api/push/prompt), takže odklepnutá výzva se nevrátí na žádném zařízení.
 */
import { apiFetch } from "@/lib/api";
import { hasPushChoice } from "@/lib/push";

/**
 * Do prosince 2026 si odklepnutí pamatoval jen prohlížeč a po 14 dnech ho zapomněl.
 * Dnes je tu jen do chvíle, než ho potvrdí server: staré odklepnutí i to, které se nepovedlo odeslat.
 */
const DISMISSED_KEY = "push_prompt_dismissed_at";

function rememberDismissal(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  } catch (e) {
    console.warn("Výzva k upozorněním: úložiště prohlížeče nejde zapsat:", e);
  }
}

function rememberedAnswer(): "dismissed" | "enabled" | null {
  try {
    if (localStorage.getItem(DISMISSED_KEY) !== null) return "dismissed";
    return hasPushChoice() ? "enabled" : null;
  } catch (e) {
    console.warn("Výzva k upozorněním: úložiště prohlížeče nejde číst:", e);
    return null;
  }
}

function forgetDismissal(): void {
  try {
    localStorage.removeItem(DISMISSED_KEY);
  } catch (e) {
    console.warn("Výzva k upozorněním: úložiště prohlížeče nejde uklidit:", e);
  }
}

/** Má se výzva teď ukázat? Zobrazení se tím započítá. Chyba API se vyhodí. */
export async function openPushPrompt(): Promise<boolean> {
  const remembered = rememberedAnswer();
  const { show } = await apiFetch<{ show: boolean }>("/api/push/prompt/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(remembered ? { remembered } : {}),
  });
  if (remembered === "dismissed") forgetDismissal();
  return show;
}

/** Hráč výzvu odklepl. Když se to nepovede odeslat, dořekne to serveru příští otevření Přehledu. */
export async function dismissPushPrompt(): Promise<void> {
  rememberDismissal();
  await apiFetch("/api/push/prompt/dismiss", { method: "POST" });
  forgetDismissal();
}
