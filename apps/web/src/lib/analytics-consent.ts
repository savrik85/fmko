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
/** Volba, kterou se zatím nepovedlo uložit. Klíč má id účtu, aby se nepřipsala ani neztratila jinému. */
const pendingKey = (userId: string) => `${STORAGE_KEY}_pending:${userId}`;

/** Stav po otevření stránky, než odpoví API. */
export function initialStatus(stored: string | null): ConsentStatus {
  return stored === "granted" || stored === "denied" || stored === "legacy" ? stored : "unknown";
}

/**
 * Srovnání s účtem po přihlášení. Neuložená volba téhož účtu má přednost a uloží se do něj.
 * Jinak platí účet, i kdyby si prohlížeč pamatoval volbu někoho jiného.
 */
export function mergeWithAccount(account: AccountConsent | "unknown", pending: string | null): { status: ConsentStatus; upload: AnalyticsChoice | null } {
  if (pending === "granted" || pending === "denied") return { status: pending, upload: pending };
  return { status: account, upload: null };
}

export function isMeasuringAllowed(status: ConsentStatus): boolean {
  return status === "granted" || status === "legacy";
}

let current: ConsentStatus | null = null;
const listeners = new Set<() => void>();

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    console.warn("Volbu měření se nepodařilo přečíst z prohlížeče:", e);
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (e) {
    console.warn("Volbu měření se nepodařilo uložit do prohlížeče:", e);
  }
}

export function readPendingChoice(userId: string): string | null {
  return readStorage(pendingKey(userId));
}

export function writePendingChoice(userId: string, choice: AnalyticsChoice | null): void {
  writeStorage(pendingKey(userId), choice);
}

export function consentStatus(): ConsentStatus {
  if (typeof window === "undefined") return "unknown";
  current ??= initialStatus(readStorage(STORAGE_KEY));
  return current;
}

export function setConsentStatus(status: ConsentStatus): void {
  writeStorage(STORAGE_KEY, status === "ask" || status === "unknown" ? null : status);
  announce(status);
}

function announce(status: ConsentStatus): void {
  if (current === status) return;
  current = status;
  for (const listener of [...listeners]) listener();
}

/** Volba z jiného okna. Bez toho by v něm měření po odvolání souhlasu běželo dál. */
function adoptFromOtherWindow(event: StorageEvent): void {
  if (event.key === STORAGE_KEY) announce(initialStatus(event.newValue));
}

/** Přihlášení skončilo. Kdo volbu nemá, toho se lišta přestane ptát. */
export function consentAfterSignOut(): void {
  setConsentStatus(initialStatus(readStorage(STORAGE_KEY)));
}

export function subscribeConsent(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", adoptFromOtherWindow);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", adoptFromOtherWindow);
  };
}
