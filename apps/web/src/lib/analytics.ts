import posthog from "posthog-js";
import { consentStatus, isMeasuringAllowed } from "@/lib/analytics-consent";

const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
// Data jdou přes naši doménu (src/app/relay), ať je blokátory reklam nezahodí.
// NEXT_PUBLIC_POSTHOG_HOST už se nepoužívá: s přímou adresou PostHogu by proxy obešel.
const POSTHOG_HOST = "/relay";
// Odkazy z knihovny do aplikace PostHogu (toolbar, nahrávky) musí vést na jeho web, ne na proxy.
const POSTHOG_UI_HOST = "https://eu.posthog.com";

/** Knihovna je načtená. Podruhé se neinicializuje, po odvolání souhlasu se jen zastaví. */
let isLoaded = false;
/** Měření právě běží. */
let isRunning = false;

type Identity = { userId: string; properties?: Record<string, unknown> };
/** Kdo je přihlášený a kde právě je: doplní se, když se měření spustí až po souhlasu. */
let lastIdentity: Identity | null = null;
let missedPageView: { url: string; properties?: Record<string, unknown> } | null = null;

/** Adresy z e-mailu nesou jednorázový token (aktivace účtu, nové heslo), ty se neměří. */
const TOKEN_PATHS = ["/registrace/aktivace", "/zapomenute-heslo/nove"];

/**
 * Určí prostředí podle domény. Testing i produkce posílají do stejného PostHog
 * projektu, tahle vlastnost je u každé události a podle ní se dají oddělit.
 */
function detectEnvironment(): "production" | "testing" | "development" {
  const host = window.location.hostname;
  if (host === "prales.fun" || host === "www.prales.fun") return "production";
  if (host === "test.prales.fun") return "testing";
  return "development";
}

/**
 * Normalizuje cestu a zařadí ji do odpovídající herní sekce.
 * Zabraňuje fragmentaci URL s dynamickými ID v analytických přehledech.
 */
export function categorizePath(pathname: string): { normalizedPath: string; featureArea: string } {
  // Nahradí UUID, ID hráčů nebo číselné ID za zástupný znak :id
  const normalizedPath = pathname
    .replace(/\/[a-f0-9-]{8,}(?=\/|$)/gi, "/:id")
    .replace(/\/cm[a-z0-9_]{10,}(?=\/|$)/gi, "/:id");

  let featureArea = "ostatni";
  if (pathname === "/" || pathname === "/prehled") {
    featureArea = "prehled";
  } else if (pathname === "/vice") {
    featureArea = "menu_vice";
  } else if (
    pathname.startsWith("/zapas") ||
    pathname.startsWith("/pratelaky") ||
    pathname.startsWith("/zapasovy-den")
  ) {
    featureArea = "zapasy_a_taktika";
  } else if (
    pathname.startsWith("/kadr") ||
    pathname.startsWith("/trenink") ||
    pathname.startsWith("/u21") ||
    pathname.startsWith("/akademie") ||
    pathname.startsWith("/zamestnanci")
  ) {
    featureArea = "tym_a_trenink";
  } else if (pathname.startsWith("/hrac")) {
    featureArea = "detail_hrace";
  } else if (pathname.startsWith("/prestupy")) {
    featureArea = "prestupy_a_trh";
  } else if (pathname.startsWith("/vybaveni")) {
    featureArea = "vybaveni_a_bazar";
  } else if (
    pathname.startsWith("/finance") ||
    pathname.startsWith("/sponzori")
  ) {
    featureArea = "finance_a_sponzori";
  } else if (pathname.startsWith("/hospoda")) {
    featureArea = "hospoda";
  } else if (pathname.startsWith("/fanousci")) {
    featureArea = "fanousci_a_kotel";
  } else if (pathname.startsWith("/incidenty")) {
    featureArea = "incidenty";
  } else if (
    pathname.startsWith("/muj-klub") ||
    pathname.startsWith("/stadion") ||
    pathname.startsWith("/reputace")
  ) {
    featureArea = "klub_a_stadion";
  } else if (
    pathname.startsWith("/tym") ||
    pathname.startsWith("/manazer") ||
    pathname.startsWith("/klub/")
  ) {
    featureArea = "ostatni_kluby";
  } else if (
    pathname.startsWith("/obec") ||
    pathname.startsWith("/udalosti")
  ) {
    featureArea = "zivot_v_obci";
  } else if (pathname.startsWith("/sazky")) {
    featureArea = "sazky";
  } else if (
    pathname.startsWith("/liga") ||
    pathname.startsWith("/pohar") ||
    pathname.startsWith("/turnaj") ||
    pathname.startsWith("/kapr") ||
    pathname.startsWith("/veterani") ||
    pathname.startsWith("/soutez") ||
    pathname.startsWith("/rozpis") ||
    pathname.startsWith("/kalendar") ||
    pathname.startsWith("/sin-slavy") ||
    pathname.startsWith("/hlasovani")
  ) {
    featureArea = "souteze_a_tabulky";
  } else if (pathname.startsWith("/telefon")) {
    featureArea = "telefon_a_sms";
  } else if (
    pathname.startsWith("/zpravodaj") ||
    pathname.startsWith("/novinky") ||
    pathname.startsWith("/redakce")
  ) {
    featureArea = "noviny_a_redakce";
  } else if (pathname.startsWith("/rozhodci")) {
    featureArea = "rozhodci";
  } else if (
    pathname.startsWith("/nastaveni") ||
    pathname.startsWith("/napoveda") ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/aplikace") ||
    pathname.startsWith("/pozvat")
  ) {
    featureArea = "nastaveni_a_podpora";
  } else if (
    pathname.startsWith("/prihlaseni") ||
    pathname.startsWith("/zapomenute-heslo") ||
    pathname.startsWith("/registrace") ||
    pathname.startsWith("/onboarding") ||
    pathname.startsWith("/pozvanka/")
  ) {
    featureArea = "registrace";
  } else if (pathname.startsWith("/nova-sezona") || pathname.startsWith("/konec-sezony")) {
    featureArea = "konec_sezony";
  }

  return { normalizedPath, featureArea };
}

/**
 * Spustí PostHog na klientovi, pokud se smí měřit (lib/analytics-consent.ts).
 * Bezpečně přeskočí inicializaci na serveru nebo pokud chybí API klíč.
 */
export function initPostHog(): typeof posthog | null {
  if (typeof window === "undefined") return null;
  if (TOKEN_PATHS.includes(window.location.pathname)) return null;
  if (!isMeasuringAllowed(consentStatus())) return null;
  if (isRunning) return posthog;

  if (!POSTHOG_KEY) {
    if (process.env.NODE_ENV === "development") {
      console.info(
        "[Analytics] PostHog API klíč (NEXT_PUBLIC_POSTHOG_KEY) není nastaven. Sledování běží v tichém režimu."
      );
    }
    return null;
  }

  try {
    if (isLoaded) posthog.set_config({ disable_persistence: false });
    else posthog.init(POSTHOG_KEY, {
      api_host: POSTHOG_HOST,
      ui_host: POSTHOG_UI_HOST,
      person_profiles: "identified_only", // Profil jen pro přihlášené, historii z doby před přihlášením k němu PostHog připojí
      capture_pageview: false, // V Next.js App Routeru sledujeme změny stránek v PostHogPageView
      capture_pageleave: true, // Měří přesný čas strávený na jednotlivých stránkách a odchody
      capture_exceptions: true, // Automatické zachycení neošetřených JS chyb v prohlížeči (Error tracking)
      capture_performance: true, // Měření Core Web Vitals a rychlosti načítání stránek
      autocapture: true, // Automaticky zaznamenává kliknutí na tlačítka, odkazy a formulářové prvky
      session_recording: {
        maskAllInputs: false, // Pro ladění je potřeba vidět, co hráči píšou
        maskInputOptions: {
          password: true, // Hesla vždy striktně maskovat
        },
      },
    });
    isLoaded = true;
    // Dřívější odmítnutí si knihovna pamatuje sama, nový souhlas ho musí zrušit.
    if (posthog.has_opted_out_capturing()) {
      posthog.opt_in_capturing({ captureEventName: false });
      posthog.startSessionRecording();
    }
    posthog.register({ environment: detectEnvironment() });

    isRunning = true;
    if (lastIdentity) posthog.identify(lastIdentity.userId, lastIdentity.properties);
    if (missedPageView) posthog.capture("$pageview", { $current_url: missedPageView.url, ...missedPageView.properties });
    missedPageView = null;
    return posthog;
  } catch (error) {
    console.error("[Analytics] Chyba při inicializaci PostHog:", error);
    return null;
  }
}

/** Smaže, co si PostHog uložil do prohlížeče. Záznam o odmítnutí (`__ph_opt_in_out_…`) zůstává. */
function clearStoredAnalytics(): void {
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) if (key.startsWith("ph_")) storage.removeItem(key);
  }
  const host = window.location.hostname;
  const domains = ["", `; domain=${host}`, `; domain=.${host.split(".").slice(-2).join(".")}`];
  for (const cookie of document.cookie.split("; ")) {
    const name = cookie.split("=")[0];
    if (!name.startsWith("ph_")) continue;
    for (const domain of domains) document.cookie = `${name}=; path=/; max-age=0${domain}`;
  }
}

/**
 * Odmítnutý nebo odvolaný souhlas: nic nového se nezaznamená a stopa v prohlížeči zmizí.
 * Po odvolání může ještě odejít dávka z posledních tří vteřin, kdy souhlas platil; frontu
 * knihovny zvenku zahodit nejde.
 */
export function stopAnalytics(): void {
  if (typeof window === "undefined") return;
  missedPageView = null;
  try {
    if (isRunning) {
      posthog.stopSessionRecording();
      posthog.opt_out_capturing();
      posthog.set_config({ disable_persistence: true });
    }
    isRunning = false;
    clearStoredAnalytics();
  } catch (err) {
    console.error("[Analytics] Chyba při zastavení měření:", err);
  }
}

/**
 * Spojí aktuální sezení s konkrétním hráčem/uživatelem a jeho týmem.
 */
export function identifyUser(
  userId: string,
  properties?: {
    email?: string | null;
    teamId?: string | null;
    teamName?: string | null;
    villageName?: string | null;
    district?: string | null;
    budget?: number | null;
    leaguePosition?: number | null;
    season?: number | null;
    seasonDay?: number | null;
    isAdmin?: boolean;
    [key: string]: unknown;
  }
) {
  if (typeof window === "undefined" || !POSTHOG_KEY) return;
  try {
    const cleanProps = properties
      ? Object.fromEntries(
          Object.entries(properties).filter(([_, v]) => v !== null && v !== undefined)
        )
      : undefined;

    lastIdentity = { userId, properties: cleanProps };
    if (isRunning) posthog.identify(userId, cleanProps);
  } catch (err) {
    console.warn("[Analytics] Chyba při identifyUser:", err);
  }
}

/**
 * Odhlásí identitu (při odhlášení ze hry) a vygeneruje nové anonymní ID.
 */
export function resetUser() {
  if (typeof window === "undefined" || !POSTHOG_KEY) return;
  lastIdentity = null;
  if (!isRunning) return;
  try {
    posthog.reset();
  } catch (err) {
    console.warn("[Analytics] Chyba při resetUser:", err);
  }
}

/**
 * Ruční zaznamenání vlastní herní události (např. nákup, odehrání zápasu, změna taktiky).
 */
export function trackEvent(eventName: string, properties?: Record<string, unknown>) {
  if (typeof window === "undefined" || !isRunning) return;
  try {
    posthog.capture(eventName, properties);
  } catch (err) {
    console.warn("[Analytics] Chyba při trackEvent:", err);
  }
}

/**
 * Chyba zachycená v error.tsx nebo global-error.tsx. Zachycenou chybu React nepustí
 * do window.onerror, takže ji automatické hlídání chyb PostHogu samo nevidí. Když chyba
 * přijde hned při prvním vykreslení, PostHog ještě nemusí běžet, proto se tu spouští.
 */
export function captureError(error: unknown, properties?: Record<string, unknown>) {
  const client = initPostHog();
  if (!client) return;
  try {
    client.captureException(error, properties);
  } catch (err) {
    console.warn("[Analytics] Chyba při captureError:", err);
  }
}

/**
 * Zaznamenání zobrazení stránky pro Next.js App Router s obohacením o sekci a záložku.
 */
export function trackPageView(
  url: string,
  extraProperties?: {
    page_path?: string;
    feature_area?: string;
    tab?: string | null;
    [key: string]: unknown;
  }
) {
  if (typeof window === "undefined" || !POSTHOG_KEY || TOKEN_PATHS.includes(window.location.pathname)) return;
  if (!isRunning) {
    // Měření ještě neběží (čeká na souhlas nebo na účet): stránka se započítá, až se spustí.
    missedPageView = { url, properties: extraProperties };
    initPostHog();
    return;
  }
  try {
    posthog.capture("$pageview", {
      $current_url: url,
      ...extraProperties,
    });
  } catch (err) {
    console.warn("[Analytics] Chyba při trackPageView:", err);
  }
}

export { posthog };
