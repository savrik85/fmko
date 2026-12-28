"use client";

/**
 * Záložka Rozbor na stránce U21: nejsilnější jedenáctka ze zdravých hráčů, koho doplnit
 * a srovnání s ligou od asistenta trenéra. Všechno počítá server z jedné jedenáctky
 * (apps/api analysis/u21-analysis.ts), tady se jen kreslí.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { PitchField } from "@/components/match/pitch-field";
import { SquadAnalysisView, type Slot, type SquadAnalysisResponse } from "@/components/players/squad-analysis-tab";
import { U21NeedRow, type U21Need } from "@/components/players/u21-need-row";
import { Button, ErrorBox, ListCard, ListEmpty, ListRow, SectionLoading } from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { FORMATION_SLOTS, POSITION_BG } from "@/lib/formation-slots";

interface ElevenPlayer { id: string; firstName: string; lastName: string; position: Slot; rating: number }
interface Eleven { formation: string; spots: Array<{ slot: Slot; player: ElevenPlayer | null }>; average: number | null }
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
      <ElevenCard eleven={data.eleven} />
      <div className="space-y-3 min-w-0">
        <NeedsCard eleven={data.eleven} needs={data.needs} onShowSquad={onShowSquad} />
        <SquadAnalysisView data={data.analysis} u21 />
      </div>
    </div>
  );
}

function ElevenCard({ eleven }: { eleven: Eleven }) {
  const places = FORMATION_SLOTS[eleven.formation] ?? FORMATION_SLOTS["4-4-2"];
  const moved = eleven.spots.some((s) => s.player && s.player.position !== s.slot);
  return (
    <ListCard title="Nejsilnější jedenáctka" className="min-w-0"
      count={eleven.average === null ? eleven.formation : `${eleven.formation}, průměr ${eleven.average}`}>
      <div className="p-3">
        <PitchField>
          {eleven.spots.map(({ slot, player }, i) => (
            <div key={i} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${places[i].x}%`, top: `${places[i].y}%` }}>
              {player ? <PlayerSpot player={player} slot={slot} /> : <EmptySpot />}
            </div>
          ))}
        </PitchField>
        <p className="text-sm text-muted mt-2">
          V kolečku je hodnocení. Zranění hráči tu nejsou.{moved && " ⚠️ hraje mimo svou pozici."}
        </p>
      </div>
    </ListCard>
  );
}

const DOT = "w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-white font-heading font-[800] text-sm sm:text-base";
const DOT_NAME = "relative mt-0.5 text-xs sm:text-sm font-heading font-bold leading-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]";

function PlayerSpot({ player, slot }: { player: ElevenPlayer; slot: Slot }) {
  const moved = player.position !== slot;
  return (
    <Link href={`/hrac/${player.id}`} className="group flex flex-col items-center" title={`${player.firstName} ${player.lastName}`}>
      <span className={`${DOT} shadow-md transition-transform group-hover:scale-110 ${POSITION_BG[slot]} ${moved ? "ring-2 ring-orange-400/60" : ""}`}>
        {player.rating}
      </span>
      <span className={DOT_NAME}>
        {player.lastName}
        {moved && <span className="absolute left-full top-0 ml-0.5" title="Hraje mimo svou pozici">⚠️</span>}
      </span>
    </Link>
  );
}

function EmptySpot() {
  return (
    <div className="flex flex-col items-center">
      <span className={`${DOT} border-2 border-dashed border-white/80 bg-black/10`} aria-hidden="true">?</span>
      <span className={DOT_NAME}>Chybí</span>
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
