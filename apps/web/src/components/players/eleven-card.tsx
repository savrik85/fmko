"use client";

/** Jedenáctka nakreslená na hřišti: rozbor U21 a výběr v Lize veteránů. */

import Link from "next/link";
import type { LineupSlot } from "@okresni-masina/shared";
import { PitchField } from "@/components/match/pitch-field";
import { ListCard } from "@/components/ui";
import { FORMATION_SLOTS, POSITION_BG } from "@/lib/formation-slots";

interface ElevenPlayer { id: string; firstName: string; lastName: string; position: LineupSlot; rating: number }
export interface Eleven { formation: string; spots: Array<{ slot: LineupSlot; player: ElevenPlayer | null }>; average: number | null }

/** `note` = kdo v jedenáctce není nebo podle čeho se skládá. */
export function ElevenCard({ title, eleven, note }: { title: string; eleven: Eleven; note: string }) {
  const places = FORMATION_SLOTS[eleven.formation] ?? FORMATION_SLOTS["4-4-2"];
  const moved = eleven.spots.some((s) => s.player && s.player.position !== s.slot);
  return (
    <ListCard title={title} className="min-w-0"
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
          V kolečku je hodnocení. {note}{moved && " ⚠️ hraje mimo svou pozici."}
        </p>
      </div>
    </ListCard>
  );
}

const DOT = "w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-white font-heading font-[800] text-sm sm:text-base";
const DOT_NAME = "relative mt-0.5 text-xs sm:text-sm font-heading font-bold leading-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]";

function PlayerSpot({ player, slot }: { player: ElevenPlayer; slot: LineupSlot }) {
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
