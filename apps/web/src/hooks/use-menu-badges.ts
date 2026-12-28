"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { fetchNotesUnseen } from "@/lib/release-notes-seen";
import { countUnseenOffers, moveOldSeenOffers, type OffersPayload } from "@/lib/seen-offers";

export interface MenuBadgesState {
  unreadMessages: number;
  incomingOffers: number;
  unvotedCount: number;
  gremiumCount: number;
  gremiumToVote: number;
  gremiumUnseenMeetings: number;
  /** Případy, o kterých rozhoduje tenhle klub jako funkcionář. */
  gremiumCases: number;
  betsCount: number;
  /** Rozhodnutí s termínem: sezónní události a okresní akce bez odpovědi. */
  pendingEvents: number;
  /** Rozhodnutí obce: petice, hospoda, investice. */
  pendingVillage: number;
  notesUnseen: boolean;
  moreBadgeCount: number;
  isLoading: boolean;
}

/**
 * Jak staré odznaky obnoví pravidelná kontrola. Jen u viditelné záložky: skrytá
 * záložka dřív každých 30 s tahala pět endpointů, i když se na ni nikdo nedíval.
 */
const POLL_INTERVAL_MS = 60_000;
/** Změna stránky nebo návrat na záložku obnoví odznaky nejvýš jednou za tuhle dobu. */
const NAVIGATION_REFRESH_MS = 15_000;

let globalState: MenuBadgesState = {
  unreadMessages: 0,
  incomingOffers: 0,
  unvotedCount: 0,
  gremiumCount: 0,
  gremiumToVote: 0,
  gremiumUnseenMeetings: 0,
  gremiumCases: 0,
  betsCount: 0,
  pendingEvents: 0,
  pendingVillage: 0,
  notesUnseen: false,
  moreBadgeCount: 0,
  isLoading: true,
};

const listeners = new Set<(state: MenuBadgesState) => void>();
let lastFetchTime = 0;
let lastFetchTeamId: string | null = null;
let isFetching = false;
/** Vynucené obnovení, které přišlo během běžícího načítání, se pustí hned po něm. */
let queuedRefresh: { teamId: string; token: string | null } | null = null;

/** Součet odznaků schovaných na mobilu pod „Více“. */
function moreCount(s: Pick<MenuBadgesState, "unvotedCount" | "gremiumCount" | "betsCount" | "incomingOffers" | "pendingEvents" | "pendingVillage" | "notesUnseen">): number {
  return s.unvotedCount + s.gremiumCount + s.betsCount + s.incomingOffers + s.pendingEvents + s.pendingVillage + (s.notesUnseen ? 1 : 0);
}

function notifyListeners() {
  listeners.forEach((listener) => listener(globalState));
}

interface FetchMenuBadgesOptions {
  /** Obnovit hned, bez ohledu na stáří dat (událost refresh-menu-badges). */
  force?: boolean;
  /** Mladší data se znovu nenačítají. */
  maxAgeMs?: number;
}

export async function fetchMenuBadges(teamId: string, token: string | null, options: FetchMenuBadgesOptions = {}) {
  const { force = false, maxAgeMs = 0 } = options;
  if (isFetching) {
    // Běžící načítání by mohlo vrátit stav ještě před změnou, kvůli které se o obnovu žádá.
    if (force || teamId !== lastFetchTeamId) queuedRefresh = { teamId, token };
    return;
  }
  const now = Date.now();
  if (!force && teamId === lastFetchTeamId && now - lastFetchTime < maxAgeMs) return;

  isFetching = true;
  lastFetchTime = now;
  lastFetchTeamId = teamId;

  try {
    await moveOldSeenOffers(teamId).catch((e) => console.error("Přenos viděných nabídek:", e));
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    const [convsRes, offersRes, votesRes, gremiumRes, betsRes, decisionsRes, notesRes] = await Promise.allSettled([
      apiFetch<Array<{ unreadCount: number }>>(`/api/teams/${teamId}/conversations`),
      // Jen pole pro odznak. Plné /offers je těžké a při zápasovém kole padalo.
      apiFetch<OffersPayload>(`/api/teams/${teamId}/menu-badges/offers`),
      apiFetch<Array<{ status: string; my_answer: string | null }>>("/api/votes", { headers }),
      apiFetch<{ toVote: number; unseenMeetings: number; cases: number }>(`/api/teams/${teamId}/competition/pending`),
      apiFetch<{ unseen: number }>(`/api/teams/${teamId}/bets/pending`),
      apiFetch<{ events: number; village: number }>(`/api/teams/${teamId}/pending-decisions`),
      fetchNotesUnseen(teamId),
    ]);

    const unreadMessages =
      convsRes.status === "fulfilled"
        ? convsRes.value.reduce((s, c) => s + (c.unreadCount ?? 0), 0)
        : globalState.unreadMessages;

    const incomingOffers =
      offersRes.status === "fulfilled"
        ? countUnseenOffers(offersRes.value)
        : globalState.incomingOffers;

    const unvotedCount =
      votesRes.status === "fulfilled"
        ? votesRes.value.filter((v) => v.status === "open" && v.my_answer === null).length
        : globalState.unvotedCount;

    const toVote =
      gremiumRes.status === "fulfilled" ? gremiumRes.value.toVote ?? 0 : 0;
    const unseenMeetings =
      gremiumRes.status === "fulfilled" ? gremiumRes.value.unseenMeetings ?? 0 : 0;
    const gremiumCases =
      gremiumRes.status === "fulfilled" ? gremiumRes.value.cases ?? 0 : 0;
    const gremiumCount = toVote + unseenMeetings + gremiumCases;

    const betsCount =
      betsRes.status === "fulfilled" ? betsRes.value.unseen ?? 0 : globalState.betsCount;

    const pendingEvents =
      decisionsRes.status === "fulfilled" ? decisionsRes.value.events ?? 0 : globalState.pendingEvents;
    const pendingVillage =
      decisionsRes.status === "fulfilled" ? decisionsRes.value.village ?? 0 : globalState.pendingVillage;

    const notesUnseen = notesRes.status === "fulfilled" ? notesRes.value : globalState.notesUnseen;

    const moreBadgeCount = moreCount({ unvotedCount, gremiumCount, betsCount, incomingOffers, pendingEvents, pendingVillage, notesUnseen });

    globalState = {
      unreadMessages,
      incomingOffers,
      unvotedCount,
      gremiumCount,
      gremiumToVote: toVote,
      gremiumUnseenMeetings: unseenMeetings,
      gremiumCases,
      betsCount,
      pendingEvents,
      pendingVillage,
      notesUnseen,
      moreBadgeCount,
      isLoading: false,
    };

    notifyListeners();
  } catch (e) {
    console.error("fetchMenuBadges error:", e);
  } finally {
    isFetching = false;
    const next = queuedRefresh;
    queuedRefresh = null;
    if (next) void fetchMenuBadges(next.teamId, next.token, { force: true });
  }
}

/**
 * Okamžitá aktualizace počtu nevyřízených nabídek v navigaci
 * (např. při zobrazení záložky Nabídky na /prestupy).
 */
export function setIncomingOffersCount(count: number) {
  if (globalState.incomingOffers === count) return;
  const moreBadgeCount = moreCount({ ...globalState, incomingOffers: count });
  globalState = { ...globalState, incomingOffers: count, moreBadgeCount };
  notifyListeners();
}

/** Hráč otevřel Co je nového: odznak zhasne hned, nečeká na další načtení. */
export function clearNotesBadge() {
  if (!globalState.notesUnseen) return;
  globalState = { ...globalState, notesUnseen: false, moreBadgeCount: moreCount({ ...globalState, notesUnseen: false }) };
  notifyListeners();
}

/**
 * Umožňuje komponentám vyvolat okamžité přenačtení všech odznaků v aplikaci
 * (např. po odhlasování v grémiu nebo zhlédnutí výsledků).
 */
export function triggerMenuBadgesRefresh() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("refresh-menu-badges"));
  }
}

// Hook používá víc komponent naráz (spodní lišta, postranní menu, titulek, stránka Více).
// Kontrola i posluchače proto běží jednou pro všechny, ne v každé komponentě zvlášť.
let subscribers = 0;
let activeTeam: { teamId: string; token: string | null } | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

function refreshActiveTeam(options: FetchMenuBadgesOptions) {
  if (activeTeam) void fetchMenuBadges(activeTeam.teamId, activeTeam.token, options);
}

const onForcedRefresh = () => refreshActiveTeam({ force: true });

const onVisibilityChange = () => {
  if (document.visibilityState === "visible") refreshActiveTeam({ maxAgeMs: NAVIGATION_REFRESH_MS });
};

const onPollTick = () => {
  if (document.visibilityState === "visible") refreshActiveTeam({ maxAgeMs: POLL_INTERVAL_MS });
};

function subscribe(teamId: string, token: string | null): () => void {
  activeTeam = { teamId, token };
  subscribers++;
  if (subscribers === 1) {
    window.addEventListener("refresh-menu-badges", onForcedRefresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    // Kontrola stáří je levná, takže běží častěji. Načítá se, až když jsou data
    // starší než minuta, ať odznaky po kliknutí na jinou stránku nejdou znovu.
    pollTimer = setInterval(onPollTick, NAVIGATION_REFRESH_MS);
  }
  return () => {
    subscribers--;
    if (subscribers > 0) return;
    window.removeEventListener("refresh-menu-badges", onForcedRefresh);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    activeTeam = null;
  };
}

/**
 * Sdílený hook pro notifikační odznaky v navigaci (desktop sidebar, bottom bar, stránka Více).
 */
export function useMenuBadges(): MenuBadgesState {
  const { teamId, token } = useTeam();
  const pathname = usePathname();
  const [state, setState] = useState<MenuBadgesState>(globalState);

  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);

  useEffect(() => {
    if (!teamId) return;
    return subscribe(teamId, token);
  }, [teamId, token]);

  // Změna stránky obnoví odznaky, ale nejvýš jednou za 15 s. Dřív každé kliknutí
  // v menu poslalo pět dotazů včetně těžkých nabídek.
  useEffect(() => {
    if (!teamId) return;
    void fetchMenuBadges(teamId, token, { maxAgeMs: NAVIGATION_REFRESH_MS });
  }, [teamId, token, pathname]);

  return state;
}
