"use client";

import { Button } from "@/components/ui";
import { carpDay, matchTitle, type CarpClub, type CarpMatch } from "@/lib/golden-carp";
import { Crest } from "../../parts";

function Club({ club }: { club: CarpClub }) {
  return (
    <div className="flex flex-1 min-w-0 flex-col items-center text-center">
      <Crest club={club} size={52} />
      <div className="mt-2 font-heading font-extrabold text-white text-sm sm:text-lg leading-snug break-words">{club.name}</div>
    </div>
  );
}

/** Odehraný zápas, který trenér ještě neviděl. Stejná volba jako před ligovým záznamem, jen v hale. */
export function MatchDay({ match, court, busy, onWatch, onSkip }: { match: CarpMatch; court: React.ReactNode; busy: boolean; onWatch: () => void; onSkip: () => void }) {
  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto" style={{ background: "#0B1B22", paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
      <div className="min-h-full mx-auto max-w-3xl flex flex-col justify-center">
        {court}
        <div className="px-4 pb-6 pt-3 space-y-5">
          <div className="text-center text-sm text-white/70">{matchTitle(match)} · {carpDay(match.day)}</div>
          <div className="flex items-start gap-3">
            <Club club={match.home} />
            <span className="pt-3 font-heading font-black text-2xl text-white/50">VS</span>
            <Club club={match.away} />
          </div>
          <p className="text-center text-sm text-white/80"><b className="text-white">{match.venue}.</b> {match.quirk}</p>
          <div className="space-y-2">
            <Button size="lg" className="w-full" disabled={busy} onClick={onWatch}>{"\u25B6"} Sledovat zápas</Button>
            <Button variant="secondary" className="w-full" disabled={busy} onClick={onSkip}>Přeskočit na výsledek</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
