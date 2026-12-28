"use client";

/** Reputace U21 na stránce U21: číslo a stupeň, zbytek ukáže stránka Reputace. */
import { useEffect, useState } from "react";
import { ListCard, ListRow, RowIcon, RowValue } from "@/components/ui";
import { apiFetch } from "@/lib/api";
import type { U21Reputation } from "@/lib/u21-reputation";

export function U21ReputationRow({ teamId }: { teamId: string }) {
  const [data, setData] = useState<U21Reputation | null>(null);

  useEffect(() => {
    apiFetch<U21Reputation>(`/api/teams/${teamId}/u21/reputation`).then(setData).catch((e) => console.error("reputace U21:", e));
  }, [teamId]);

  if (!data) return null;
  return (
    <ListCard>
      <ListRow href="/reputace?tab=u21" leading={<RowIcon>⭐</RowIcon>} title="Reputace U21" meta={data.tier.label} trailing={<RowValue>{data.reputation}</RowValue>} />
    </ListCard>
  );
}
