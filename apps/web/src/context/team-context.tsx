"use client";

import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from "react";
import { useRouter, usePathname } from "next/navigation";
import { setMarketLevels, type MarketLevels } from "@okresni-masina/shared";
import { apiFetch, AUTH_REJECTED_EVENT, type AuthRejectedDetail } from "@/lib/api";
import { identifyUser, resetUser, trackEvent } from "@/lib/analytics";
import { isPublicPath, signedInTarget } from "@/lib/game-path";
import { consentAfterSignOut, type AccountConsent } from "@/lib/analytics-consent";
import { applyAccountConsent } from "@/lib/analytics-consent-account";

interface AuthState {
  token: string | null;
  userId: string | null;
  email: string | null;
  teamId: string | null;
  teamName: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
  badgePattern: string | null;
  badgePrimary: string | null;
  badgeSecondary: string | null;
  badgeInitials: string | null;
  badgeSymbol: string | null;
  villageName: string | null;
  district: string | null;
  budget: number | null;
  leaguePosition: number | null;
  season: number | null;
  seasonDay: number | null;
  seasonTotal: number | null;
  gameDate: string | null;
  /** Počasí herního dne — hlavička ho ukazuje. Zdroj: season-weather.ts. */
  currentWeather: { weather: string; temperature: number; description: string; icon: string } | null;
  nextMatch: { opponent: string; daysUntil: number; isFriendly?: boolean; isCup?: boolean } | null;
  /** Liga je v přípravném období: nemá zápasy, začne s novou sezónou. */
  preseason: { startsAfter: string | null } | null;
  isAdmin: boolean;
  isLoading: boolean;
}

type AuthMeResponse = {
  id: string; email: string; isAdmin?: boolean;
  /** Souhlas s měřením (lib/analytics-consent.ts). */
  analyticsConsent?: AccountConsent;
  teamId: string | null; teamName: string | null;
  primaryColor?: string | null; secondaryColor?: string | null; badgePattern?: string | null;
  badgePrimary?: string | null; badgeSecondary?: string | null; badgeInitials?: string | null; badgeSymbol?: string | null;
  villageName?: string | null; district?: string | null;
  budget?: number | null; leaguePosition?: number | null;
  season?: number | null; seasonDay?: number | null; seasonTotal?: number | null;
  gameDate?: string | null;
  currentWeather?: { weather: string; temperature: number; description: string; icon: string } | null;
  nextMatch?: { opponent: string; daysUntil: number; isFriendly?: boolean; isCup?: boolean } | null;
  preseason?: { startsAfter: string | null } | null;
  /** Úroveň tržních cen z posledních přestupů, ať web počítá stejně jako API. */
  marketLevels?: MarketLevels;
};

function buildTeamData(user: AuthMeResponse) {
  if (user.marketLevels && !setMarketLevels(user.marketLevels)) console.error("Neplatná úroveň tržních cen z API:", user.marketLevels);
  return {
    teamId: user.teamId, teamName: user.teamName,
    primaryColor: user.primaryColor ?? null, secondaryColor: user.secondaryColor ?? null,
    badgePattern: user.badgePattern ?? null,
    badgePrimary: user.badgePrimary ?? null, badgeSecondary: user.badgeSecondary ?? null,
    badgeInitials: user.badgeInitials ?? null, badgeSymbol: user.badgeSymbol ?? null,
    villageName: user.villageName ?? null, district: user.district ?? null,
    budget: user.budget ?? null, leaguePosition: user.leaguePosition ?? null,
    season: user.season ?? null, seasonDay: user.seasonDay ?? null, seasonTotal: user.seasonTotal ?? null,
    gameDate: user.gameDate ?? null, currentWeather: user.currentWeather ?? null,
    nextMatch: user.nextMatch ?? null,
    preseason: user.preseason ?? null,
  };
}

const EMPTY_AUTH_STATE: AuthState = {
  token: null, userId: null, email: null, teamId: null, teamName: null,
  primaryColor: null, secondaryColor: null, badgePattern: null,
  badgePrimary: null, badgeSecondary: null, badgeInitials: null, badgeSymbol: null,
  villageName: null, district: null, budget: null, leaguePosition: null,
  season: null, seasonDay: null, seasonTotal: null, gameDate: null,
  currentWeather: null, nextMatch: null, preseason: null,
  isAdmin: false, isLoading: true,
};

interface TeamContextValue extends AuthState {
  login: (token: string, user: AuthMeResponse) => void;
  setTeam: (id: string, name: string) => void;
  logout: () => void;
  refreshTeam: () => Promise<void>;
  setPageMissing: (missing: boolean) => void;
}

const TeamContext = createContext<TeamContextValue | null>(null);

const STORAGE_TOKEN = "om_token";
const STORAGE_TEAM = "om_team";
/** Příznak pro přihlašovací stránku (sessionStorage): hráč se neodhlásil sám, přihlášení skončilo. */
export const SESSION_ENDED_FLAG = "om_session_ended";
/** Příznak pro přihlašovací stránku (sessionStorage): hráč si právě smazal účet. */
export const ACCOUNT_DELETED_FLAG = "om_account_deleted";
/** Po 401 z /auth/me se to za chvíli zkusí ještě jednou, než se token zahodí. */
const AUTH_RECHECK_DELAY_MS = 1500;

function isUnauthorized(e: unknown): boolean {
  return (e as { status?: number })?.status === 401;
}

/** Ověří token přes /auth/me. Na jednu 401 se token nezahazuje, zkusí se znovu. */
async function fetchMeWithRecheck(token: string): Promise<AuthMeResponse> {
  const fetchMe = () => apiFetch<AuthMeResponse>("/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  try {
    return await fetchMe();
  } catch (e) {
    if (!isUnauthorized(e)) throw e;
    await new Promise((resolve) => setTimeout(resolve, AUTH_RECHECK_DELAY_MS));
    return fetchMe();
  }
}

/**
 * Zaznamená, proč hráč přišel o přihlášení. Bez toho nešlo dohledat, kdo a proč
 * token smazal (incident 2026-10-24: token zmizel uprostřed hry).
 */
function trackSessionLost(reason: string, error: string | null) {
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  trackEvent("auth_session_lost", {
    reason,
    error,
    path: window.location.pathname,
    navigation_type: navigation?.type ?? null,
    standalone: window.matchMedia("(display-mode: standalone)").matches,
    visibility: document.visibilityState,
  });
}

export function TeamProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(EMPTY_AUTH_STATE);
  // Neznámá adresa (404): nepřihlášený na ní zůstane, místo aby ho hra poslala na přihlášení.
  const [pageMissing, setPageMissing] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const checkingAuthRef = useRef(false);
  /** Účet, za který se v tomhle okně naposledy měřilo. */
  const measuredAccountRef = useRef<string | null>(null);

  /** Souhlas a totožnost pro měření. Když se účet vyměnil, nic z předchozího nesmí přejít na nový. */
  function measureAs(user: AuthMeResponse, teamData: ReturnType<typeof buildTeamData>, isAdmin: boolean) {
    if (measuredAccountRef.current !== null && measuredAccountRef.current !== user.id) stopMeasuringAccount();
    measuredAccountRef.current = user.id;
    applyAccountConsent(user.analyticsConsent, user.id);
    identifyUser(user.id, { email: user.email, ...teamData, isAdmin });
  }

  function stopMeasuringAccount() {
    measuredAccountRef.current = null;
    resetUser();
    consentAfterSignOut();
  }

  function applyUser(token: string, user: AuthMeResponse) {
    const teamData = buildTeamData(user);
    localStorage.setItem(STORAGE_TEAM, JSON.stringify(teamData));
    setState({
      token, userId: user.id, email: user.email,
      ...teamData, isAdmin: user.isAdmin ?? false, isLoading: false,
    });
    measureAs(user, teamData, user.isAdmin ?? false);
  }

  /** Přihlášení je pryč: uklidit token a přesměrováním poslat hráče na přihlášení. */
  function dropSession(token: string | null) {
    // Jiné okno se mezitím mohlo přihlásit znovu, jeho token zůstane.
    if (localStorage.getItem(STORAGE_TOKEN) === token) {
      localStorage.removeItem(STORAGE_TOKEN);
      localStorage.removeItem(STORAGE_TEAM);
    }
    sessionStorage.setItem(SESSION_ENDED_FLAG, "1");
    stopMeasuringAccount();
    setState({ ...EMPTY_AUTH_STATE, isLoading: false });
  }

  // Load token on mount, verify with /auth/me
  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_TOKEN);
    if (!stored) {
      setState((s) => ({ ...s, isLoading: false }));
      return;
    }

    fetchMeWithRecheck(stored)
      .then((user) => applyUser(stored, user))
      .catch((err: Error & { status?: number }) => {
        if (err?.status === 401) {
          trackSessionLost("rejected_on_load", err.message);
          dropSession(stored);
        } else {
          // API unreachable — restore from localStorage so redirect doesn't fire
          const cached = localStorage.getItem(STORAGE_TEAM);
          const teamData = cached ? JSON.parse(cached) : {};
          setState((s) => ({ ...s, token: stored, ...teamData, isLoading: false }));
        }
      });
  }, []);

  // Background refresh: budget / dny do zápasu / sezónní den se mění průběžně
  // (cron, transfery, finance), uživatel by neměl muset refreshovat. 60s polling
  // jen když je tab visible (šetrné na mobil), plus okamžitý refetch při návratu
  // na tab (visibilitychange + focus).
  async function refreshTeam() {
    const stored = localStorage.getItem(STORAGE_TOKEN);
    if (!stored) return;
    try {
      const user = await apiFetch<AuthMeResponse>("/auth/me", {
        headers: { Authorization: `Bearer ${stored}` },
      });
      const teamData = buildTeamData(user);
      localStorage.setItem(STORAGE_TEAM, JSON.stringify(teamData));
      setState((s) => ({ ...s, userId: user.id, email: user.email, ...teamData, isAdmin: user.isAdmin ?? s.isAdmin }));
    } catch (e) {
      console.warn("team refresh failed:", e);
    }
  }

  useEffect(() => {
    if (!state.token || !state.teamId) return;

    let cancelled = false;
    async function refresh() {
      const stored = localStorage.getItem(STORAGE_TOKEN);
      if (!stored) return;
      try {
        const user = await apiFetch<AuthMeResponse>("/auth/me", {
          headers: { Authorization: `Bearer ${stored}` },
        });
        if (cancelled) return;
        const teamData = buildTeamData(user);
        localStorage.setItem(STORAGE_TEAM, JSON.stringify(teamData));
        setState((s) => ({ ...s, userId: user.id, email: user.email, ...teamData, isAdmin: user.isAdmin ?? s.isAdmin }));
      } catch (e) {
        console.warn("background team refresh failed:", e);
      }
    }

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60000);

    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("team-budget-changed", refresh);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("team-budget-changed", refresh);
    };
  }, [state.token, state.teamId]);

  // Přihlášení se může ztratit i na otevřené stránce: jiné okno token smaže, nebo
  // API začne session odmítat. Stránka jinak dál posílá požadavky bez tokenu a
  // hráči padá každá akce, dokud aplikaci sám neotevře znovu.
  useEffect(() => {
    const current = state.token;
    if (!current) return;

    async function onRejected(e: Event) {
      // Ověření samo volá /auth/me, jeho 401 sem chodí taky.
      if (checkingAuthRef.current) return;
      checkingAuthRef.current = true;
      const { error } = (e as CustomEvent<AuthRejectedDetail>).detail;
      const stored = localStorage.getItem(STORAGE_TOKEN);
      try {
        if (!stored) {
          trackSessionLost("token_missing", error);
          dropSession(null);
          return;
        }
        const user = await fetchMeWithRecheck(stored);
        // Session platí, 401 mělo jiný důvod. Jen převzít token, pokud se jiné okno přihlásilo znovu.
        if (stored !== current) applyUser(stored, user);
      } catch (err) {
        if (isUnauthorized(err)) {
          trackSessionLost("rejected_while_open", (err as Error).message);
          dropSession(stored);
        } else {
          console.warn("ověření přihlášení po 401 selhalo:", err);
        }
      } finally {
        checkingAuthRef.current = false;
      }
    }

    // Chodí jen z ostatních oken stejného webu.
    function onStorage(e: StorageEvent) {
      if (e.key !== STORAGE_TOKEN && e.key !== null) return;
      const stored = localStorage.getItem(STORAGE_TOKEN);
      if (stored === current) return;
      if (!stored) {
        trackSessionLost("token_removed_in_other_window", null);
        dropSession(null);
        return;
      }
      apiFetch<AuthMeResponse>("/auth/me", { headers: { Authorization: `Bearer ${stored}` } })
        .then((user) => applyUser(stored, user))
        .catch((err) => console.warn("převzetí přihlášení z jiného okna selhalo:", err));
    }

    window.addEventListener(AUTH_REJECTED_EVENT, onRejected);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(AUTH_REJECTED_EVENT, onRejected);
      window.removeEventListener("storage", onStorage);
    };
  }, [state.token]);

  // Redirect logic
  useEffect(() => {
    if (state.isLoading || pageMissing) return;
    const isPublic = isPublicPath(pathname);
    const isOnboarding = pathname.startsWith("/onboarding");

    if (!state.token && !isPublic) {
      router.replace("/prihlaseni");
    } else if (state.token && !state.teamId && !isOnboarding && !isPublic) {
      router.replace("/onboarding");
    } else if (state.token) {
      const target = signedInTarget(pathname, state.teamId);
      if (target) router.replace(target);
    }
  }, [state.token, state.teamId, state.isLoading, pageMissing, pathname, router]);

  function login(token: string, user: AuthMeResponse) {
    localStorage.setItem(STORAGE_TOKEN, token);
    const teamData = buildTeamData(user);
    localStorage.setItem(STORAGE_TEAM, JSON.stringify(teamData));
    setState({ token, userId: user.id, email: user.email, ...teamData, isAdmin: false, isLoading: false });
    measureAs(user, teamData, false);
  }

  function setTeam(id: string, name: string) {
    setState((s) => ({ ...s, teamId: id, teamName: name }));
    // Refresh full data from API so topbar/sidebar have budget, season, etc.
    const stored = localStorage.getItem(STORAGE_TOKEN);
    if (stored) {
      apiFetch<AuthMeResponse>("/auth/me", {
        headers: { Authorization: `Bearer ${stored}` },
      }).then((user) => {
        const teamData = buildTeamData(user);
        localStorage.setItem(STORAGE_TEAM, JSON.stringify(teamData));
        setState((s) => ({ ...s, userId: user.id, email: user.email, ...teamData, isAdmin: user.isAdmin ?? false }));
        identifyUser(user.id, {
          email: user.email,
          ...teamData,
          isAdmin: user.isAdmin ?? false,
        });
      }).catch((e) => console.error("setTeam refresh failed:", e));
    }
  }

  function logout() {
    const t = state.token;
    if (t) apiFetch("/auth/logout", { method: "POST", headers: { Authorization: `Bearer ${t}` } }).catch((e) => console.error("logout API call failed:", e));
    localStorage.removeItem(STORAGE_TOKEN);
    localStorage.removeItem(STORAGE_TEAM);
    stopMeasuringAccount();
    setState({ ...EMPTY_AUTH_STATE, isLoading: false });
    router.replace("/prihlaseni");
  }

  return (
    <TeamContext.Provider value={{ ...state, login, setTeam, logout, refreshTeam, setPageMissing }}>
      {children}
    </TeamContext.Provider>
  );
}

export function useTeam(): TeamContextValue {
  const ctx = useContext(TeamContext);
  if (!ctx) throw new Error("useTeam must be used within TeamProvider");
  return ctx;
}

/** Přihlášeného hra ze vstupní stránky hned pustí dál. Do té doby má vidět načítání, ne formulář. */
export function useLeavingEntryPage(): boolean {
  const { token, teamId, isLoading } = useTeam();
  const pathname = usePathname();
  const [hasStoredToken, setHasStoredToken] = useState(false);
  useEffect(() => setHasStoredToken(localStorage.getItem(STORAGE_TOKEN) !== null), []);
  if (isLoading) return hasStoredToken;
  return Boolean(token) && signedInTarget(pathname, teamId) !== null;
}
