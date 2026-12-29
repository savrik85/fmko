/** Souhlas s měřením a účet: přenos volby mezi prohlížečem a API. */
import { apiFetch } from "@/lib/api";
import { mergeWithAccount, readBrowserConsent, setConsentStatus, type AccountConsent, type AnalyticsChoice } from "@/lib/analytics-consent";

async function upload(choice: AnalyticsChoice): Promise<void> {
  await apiFetch("/api/me/analytics-consent", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choice }),
  });
  setConsentStatus(choice);
}

/** Po přihlášení a po načtení účtu. Neúspěšný zápis se zkusí při dalším načtení, volba zatím platí tady. */
export function applyAccountConsent(account: AccountConsent | undefined, userId: string): void {
  if (!account) return;
  const { status, upload: choice } = mergeWithAccount(account, userId, readBrowserConsent());
  setConsentStatus(status, choice ? userId : null);
  if (choice) upload(choice).catch((e) => console.warn("Volbu měření se nepodařilo uložit do účtu:", e));
}

/** Volba z lišty nebo z Nastavení. V prohlížeči platí hned; chyba zápisu do účtu se vyhodí. */
export async function chooseAnalytics(choice: AnalyticsChoice, userId: string): Promise<void> {
  setConsentStatus(choice, userId);
  await upload(choice);
}
