/** Souhlas s měřením a účet: přenos volby mezi prohlížečem a API. */
import { apiFetch } from "./api";
import {
  mergeWithAccount, readPendingChoice, setConsentStatus, writePendingChoice,
  type AccountConsent, type AnalyticsChoice,
} from "./analytics-consent";

async function upload(choice: AnalyticsChoice, userId: string | null): Promise<void> {
  await apiFetch("/api/me/analytics-consent", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choice }),
  });
  if (userId) writePendingChoice(userId, null);
}

/** Po přihlášení a po načtení účtu. Neúspěšný zápis se zkusí při dalším načtení, volba zatím platí tady. */
export function applyAccountConsent(account: AccountConsent | undefined, userId: string): void {
  const { status, upload: choice } = mergeWithAccount(account ?? "unknown", readPendingChoice(userId));
  if (!account && !choice) return;
  setConsentStatus(status);
  if (choice) upload(choice, userId).catch((e) => console.warn("Volbu měření se nepodařilo uložit do účtu:", e));
}

/**
 * Volba z lišty nebo z Nastavení. V prohlížeči platí hned; chyba zápisu do účtu se vyhodí.
 * Bez id účtu (hra otevřená bez signálu) volba platí taky, jen si ji prohlížeč nezapamatuje pro další pokus.
 */
export async function chooseAnalytics(choice: AnalyticsChoice, userId: string | null): Promise<void> {
  setConsentStatus(choice);
  if (userId) writePendingChoice(userId, choice);
  await upload(choice, userId);
}
