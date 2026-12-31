"use client";

/**
 * Záložka Rozbor na stránce U21: nejsilnější jedenáctka ze zdravých hráčů, koho doplnit
 * a srovnání s ligou od asistenta trenéra. Všechno počítá server z jedné jedenáctky
 * (apps/api analysis/u21-analysis.ts), tady se jen kreslí.
 */

import { useEffect, useState } from "react";
import { ElevenCard, type Eleven } from "@/components/players/eleven-card";
import { SquadAnalysisView, type SquadAnalysisResponse } from "@/components/players/squad-analysis-tab";
import { U21NeedRow, type U21Need } from "@/components/players/u21-need-row";
import { Button, ErrorBox, ListCard, ListEmpty, ListRow, SectionLoading } from "@/components/ui";
import { apiFetch } from "@/lib/api";

export interface U21Analysis { eleven: Eleven; needs: U21Need[]; analysis: SquadAnalysisResponse }

/** `onShowSquad` otevře Kádr, odkud se hráči z áčka do U21 posílají. */
export function U21AnalysisTab({ teamId, onShowSquad }: { teamId: string; onShowSquad: () => void }) {
  const [data, setData] = useState<U21Analysis | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    apiFetch<U21Analysis>(`/api/teams/${teamId}/u21/analysis`)
      .then(setData)
      .catch((e) => { console.error("rozbor U21:", e); setFailed(true); });
  }, [teamId]);

  if (failed) return <ErrorBox message="Rozbor se nepodařilo načíst. Obnov stránku." />;
  if (!data) return <SectionLoading />;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
      <ElevenCard title="Nejsilnější jedenáctka" eleven={data.eleven} note="Zranění hráči tu nejsou." />
      <div className="space-y-3 min-w-0">
        <NeedsCard eleven={data.eleven} needs={data.needs} onShowSquad={onShowSquad} />
        <SquadAnalysisView data={data.analysis} u21 />
      </div>
    </div>
  );
}

function NeedsCard({ eleven, needs, onShowSquad }: { eleven: Eleven; needs: U21Need[]; onShowSquad: () => void }) {
  // Prázdné místo zbyde, jen když hrají všichni zdraví: obsazená místa jsou tedy jejich počet.
  const healthy = eleven.spots.filter((s) => s.player).length;
  return (
    <ListCard title="Koho doplnit" className="min-w-0">
      {healthy < 11 && (
        <ListRow tone="danger" title={`Zdravých hráčů máš jen ${healthy}`} detail="Na zápas jich potřebuješ aspoň 11." />
      )}
      {needs.length === 0 && <ListEmpty icon="👍">Nikdo nechybí. Na každém místě máš i náhradníka.</ListEmpty>}
      {needs.map((need) => <U21NeedRow key={need.line} need={need} />)}
      {needs.some((need) => need.seniors.length > 0) && (
        <div className="p-3 border-t border-line-soft">
          <Button variant="secondary" className="w-full sm:w-auto" onClick={onShowSquad}>Poslat hráče z áčka</Button>
        </div>
      )}
    </ListCard>
  );
}
