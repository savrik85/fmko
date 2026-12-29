import type { LeagueMovement } from "@/lib/league-options";

/** Legenda proužků pod tabulkou, jen pro postup a sestup, které liga opravdu má. */
export function MovementLegend({ movement }: { movement: LeagueMovement }) {
  if (!movement.promotion && !movement.relegation) return null;
  return (
    <div className="flex items-center gap-4 px-4 py-2 border-t border-line text-meta text-muted">
      {movement.promotion && <span className="flex items-center gap-1.5"><span className="w-[3px] h-3 bg-pitch-500" /> Postup</span>}
      {movement.relegation && <span className="flex items-center gap-1.5"><span className="w-[3px] h-3 bg-card-red" /> Sestup</span>}
    </div>
  );
}
