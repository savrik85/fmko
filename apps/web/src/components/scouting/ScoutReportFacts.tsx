/**
 * Co skaut o hráči zjistil: odhad hodnocení a výhled v dlaždicích, plusy a minusy.
 * Stejné v plachtě s hlášením (Zaměstnanci → Skaut) i na profilu hráče.
 */

import type { ReactNode } from "react";
import { pocet as counted } from "@/lib/referee-info";
import { scoutReach } from "@/lib/scout-reach";
import { ratingText } from "./WillingnessBadge";
import type { ScoutReport } from "./ScoutReportSheet";

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-soft border border-line-soft bg-surface-2 p-3 text-center">
      <div className="text-sm text-muted font-heading">{label}</div>
      <div className="font-heading font-[900] text-2xl tabular-nums">{value}</div>
      <div className="text-sm text-muted">{note}</div>
    </div>
  );
}

export function ScoutReportNumbers({ r }: { r: ScoutReport }) {
  // Hráči rostou i po 21, jen pomaleji: mladý rozpětí, dospělý kolik ještě přidá.
  const reach = r.potentialLo != null ? scoutReach(r.age, r.ratingHi, r.potentialLo, r.potentialHi) : null;
  return (
    <div className="grid grid-cols-2 gap-2">
      <Tile label="Hodnocení" value={ratingText(r.ratingLo, r.ratingHi)} note={counted(r.visits, "návštěva", "návštěvy", "návštěv")} />
      {reach
        ? <Tile label={r.age <= 24 ? "Dotáhne to na" : "Výhled"} value={reach.value} note={reach.label} />
        : <Tile label="Dojíždění k nám" value={`${r.distanceKm} km`} note={r.distanceKm <= 15 ? "kousek" : r.distanceKm <= 30 ? "dá se to" : "daleko"} />}
    </div>
  );
}

function NoteList({ notes, mark }: { notes: string[]; mark: ReactNode }) {
  return (
    <ul className="space-y-1">
      {notes.map((note) => <li key={note} className="flex gap-2">{mark}<span>{note}</span></li>)}
    </ul>
  );
}

export function ScoutReportNotes({ r }: { r: ScoutReport }) {
  if (r.pros.length === 0 && r.cons.length === 0) return null;
  return (
    <div className="grid sm:grid-cols-2 gap-3 text-sm">
      <NoteList notes={r.pros} mark={<span className="text-pitch-500">＋</span>} />
      <NoteList notes={r.cons} mark={<span className="text-card-red">－</span>} />
    </div>
  );
}
