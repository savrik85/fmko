"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { LeagueOption, OwnLeagues } from "@/lib/league-options";

const NO_OWN_LEAGUES: OwnLeagues = { leagueId: null, u21TeamId: null, u21LeagueId: null };

/** Všechny hrané ligy a k nim ligy vlastního klubu. */
export function useLeagueOptions(teamId: string | null): { leagues: LeagueOption[]; own: OwnLeagues; loading: boolean } {
  const [leagues, setLeagues] = useState<LeagueOption[]>([]);
  const [own, setOwn] = useState<OwnLeagues>(NO_OWN_LEAGUES);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    apiFetch<{ leagues: LeagueOption[]; own?: OwnLeagues | null }>(`/api/leagues?teamId=${encodeURIComponent(teamId)}`)
      .then((d) => {
        if (cancelled) return;
        setLeagues(d.leagues ?? []);
        setOwn(d.own ?? NO_OWN_LEAGUES);
      })
      .catch((e) => console.error("načtení seznamu lig:", e))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [teamId]);

  return { leagues, own, loading };
}
