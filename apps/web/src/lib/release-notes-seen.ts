/**
 * Přečtené novinky (odznak „Nové“ u Co je nového). Zdrojem pravdy je databáze
 * (API /api/me/release-notes-seen), takže přečtení na mobilu zhasne odznak i na počítači.
 */
import { LATEST_NOTE_KEY } from "@/data/release-notes";
import { apiFetch } from "@/lib/api";

/**
 * Do prosince 2026 si přečtení pamatoval jen prohlížeč. Kdo nejnovější záznam četl tehdy,
 * tomu se jednou přenese do databáze, ať na něj odznak nevyskočí znovu.
 */
const OLD_BROWSER_KEY = "release_notes_seen";

/** Klub, u kterého databáze přečtení nejnovějšího záznamu už potvrdila; dál se jí netřeba ptát. */
let confirmedTeamId: string | null = null;

function readInOldBrowserStorage(): boolean {
  try {
    return localStorage.getItem(OLD_BROWSER_KEY) === LATEST_NOTE_KEY;
  } catch (e) {
    console.warn("Novinky: úložiště prohlížeče nejde číst:", e);
    return false;
  }
}

function clearOldBrowserStorage(): void {
  try {
    localStorage.removeItem(OLD_BROWSER_KEY);
  } catch (e) {
    console.warn("Novinky: úložiště prohlížeče nejde uklidit:", e);
  }
}

/** Má hráč nepřečtený nejnovější záznam? Chyba API se vyhodí. */
export async function fetchNotesUnseen(teamId: string): Promise<boolean> {
  if (!LATEST_NOTE_KEY || confirmedTeamId === teamId) return false;
  const { key } = await apiFetch<{ key: string | null }>("/api/me/release-notes-seen");
  // Hráč mohl novinky otevřít, zatímco odpověď byla na cestě.
  if (confirmedTeamId === teamId) return false;
  if (key === LATEST_NOTE_KEY) {
    confirmedTeamId = teamId;
    return false;
  }
  if (!readInOldBrowserStorage()) return true;
  await saveNotesSeen(teamId);
  return false;
}

/** Zapíše účtu nejnovější záznam jako přečtený. Chyba API se vyhodí a odznak zůstane. */
export async function saveNotesSeen(teamId: string): Promise<void> {
  if (!LATEST_NOTE_KEY || confirmedTeamId === teamId) return;
  confirmedTeamId = teamId;
  try {
    await apiFetch("/api/me/release-notes-seen", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: LATEST_NOTE_KEY }),
    });
    clearOldBrowserStorage();
  } catch (e) {
    confirmedTeamId = null;
    throw e;
  }
}
