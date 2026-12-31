"use client";

import { useCallback, useEffect, useState } from "react";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import type { CoachView } from "@/lib/veterans";

/** Podklady pro vedoucího výběru. `error` je text pro toho, kdo výběr nevede, i pro výpadek. */
export function useCoachView(): { teamId: string | null; view: CoachView | null; error: string | null; reload: () => Promise<void> } {
  const { teamId } = useTeam();
  const [view, setView] = useState<CoachView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!teamId) return;
    try {
      setView(await apiFetch<CoachView>(`/api/teams/${teamId}/veterans/squad`));
      setError(null);
    } catch (e) {
      console.error("načtení výběru veteránů:", e);
      setError((e as Error & { status?: number }).status === 403 ? (e as Error).message : "Výběr se nepodařilo načíst. Zkus stránku otevřít znovu.");
    }
  }, [teamId]);
  useEffect(() => { void reload(); }, [reload]);
  return { teamId, view, error, reload };
}
