/**
 * Souhlas s měřením používání hry (PostHog) v tomhle prohlížeči.
 *
 * Volba patří účtu (API /api/me/analytics-consent), prohlížeč si drží jen poslední známý stav,
 * aby měření nečekalo na odpověď API. Bez volby se neměří. Výjimka jsou účty založené před
 * zavedením lišty (`legacy`): těm běží měření jako dřív a lišta se jim nikdy neukáže.
 *
 * Ptát se smí jen API stavem `ask` u nového účtu. U nepřihlášeného se nepozná, jestli už účet
 * má, proto se ho lišta neptá a neměří se.
 */

export type AnalyticsChoice = "granted" | "denied";
/** Co o účtu říká API. */
export type AccountConsent = AnalyticsChoice | "ask" | "legacy";
/** `unknown` = nepřihlášený, nebo se na účet teprve čeká: neměří se a lišta se neukazuje. */
export type ConsentStatus = AccountConsent | "unknown";

const STORAGE_KEY = "analytics_consent";

export interface BrowserConsent {
  status: AnalyticsChoice | "legacy";
  /** Id účtu, do kterého se volbu zatím nepovedlo uložit. Cizímu účtu se nesmí připsat. */
  pendingFor: string | null;
}

export function parseBrowserConsent(raw: string | null): BrowserConsent | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<BrowserConsent> | null;
    if (value?.status === "granted" || value?.status === "denied" || value?.status === "legacy") {
      return { status: value.status, pendingFor: typeof value.pendingFor === "string" ? value.pendingFor : null };
    }
  } catch (e) {
    console.warn("Uložená volba měření je nečitelná:", e);
  }
  return null;
}

/** Stav po otevření stránky, než odpoví API. */
export function initialStatus(stored: BrowserConsent | null): ConsentStatus {
  return stored?.status ?? "unknown";
}

/**
 * Srovnání s účtem po přihlášení. Neuložená volba téhož účtu má přednost a uloží se do něj.
 * Jinak platí účet, i kdyby si prohlížeč pamatoval volbu někoho jiného.
 */
export function mergeWithAccount(account: AccountConsent, userId: string, stored: BrowserConsent | null): { status: ConsentStatus; upload: AnalyticsChoice | null } {
  if (stored?.pendingFor === userId && stored.status !== "legacy") return { status: stored.status, upload: stored.status };
  return { status: account, upload: null };
}

export function isMeasuringAllowed(status: ConsentStatus): boolean {
  return status === "granted" || status === "legacy";
}

let current: ConsentStatus | null = null;
const listeners = new Set<() => void>();

export function readBrowserConsent(): BrowserConsent | null {
  try {
    return parseBrowserConsent(localStorage.getItem(STORAGE_KEY));
  } catch (e) {
    console.warn("Volbu měření se nepodařilo přečíst z prohlížeče:", e);
    return null;
  }
}

export function consentStatus(): ConsentStatus {
  if (typeof window === "undefined") return "unknown";
  current ??= initialStatus(readBrowserConsent());
  return current;
}

export function setConsentStatus(status: ConsentStatus, pendingFor: string | null = null): void {
  try {
    if (status === "ask" || status === "unknown") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify({ status, pendingFor } satisfies BrowserConsent));
  } catch (e) {
    console.warn("Volbu měření se nepodařilo uložit do prohlížeče:", e);
  }
  announce(status);
}

function announce(status: ConsentStatus): void {
  if (current === status) return;
  current = status;
  for (const listener of [...listeners]) listener();
}

/** Volba z jiného okna. Bez toho by v něm měření po odvolání souhlasu běželo dál. */
function adoptFromOtherWindow(event: StorageEvent): void {
  if (event.key === STORAGE_KEY) announce(initialStatus(parseBrowserConsent(event.newValue)));
}

/** Přihlášení skončilo. Kdo volbu nemá, toho se lišta přestane ptát. */
export function consentAfterSignOut(): void {
  const stored = readBrowserConsent();
  setConsentStatus(initialStatus(stored), stored?.pendingFor ?? null);
}

export function subscribeConsent(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", adoptFromOtherWindow);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", adoptFromOtherWindow);
  };
}
