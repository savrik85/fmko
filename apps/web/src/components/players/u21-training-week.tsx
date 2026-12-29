"use client";

/**
 * Tréninky U21 v tomhle týdnu po dnech: co se trénuje, co se kvůli zápasu přesunulo a kdo je vede.
 * Na telefonu je zabalené do jedné věty, ať je hned pod tím vidět, kdo z kluků má na áčko.
 */
import { CollapsibleCard, ListRow, StatusChip } from "@/components/ui";
import { trainingWeekDays, weekSummary, type U21Week } from "@/lib/u21-training";

/** `gameDate` = herní den klubu, dřívější dny jsou zašedlé. */
export function U21TrainingWeek({ week, gameDate }: { week: U21Week; gameDate: string | null }) {
  const today = gameDate?.slice(0, 10) ?? "";
  return (
    <CollapsibleCard title="Tréninky tento týden" summary={weekSummary(week)}>
      <div className="-mx-3 -mb-3 border-t border-line-soft">
        {trainingWeekDays(week).map((d) => (
          <div key={d.date} className={`border-b border-line-soft ${d.date < today ? "opacity-60" : ""}`}>
            <ListRow dense title={d.label} meta={d.note || undefined}
              trailing={d.match ? <StatusChip tone="ok">Zápas</StatusChip> : <span className="text-body font-bold text-ink">{d.training}</span>} />
          </div>
        ))}
        <ListRow href="/zamestnanci" title={week.coach?.name ?? "Bez trenéra U21"} meta={week.coach?.roleLabel}
          detail={week.coach
            ? "Vybírá, co se trénuje, taktiku na zápas i kapitána. Kolikrát a jak tvrdě, určuje tvůj plán."
            : "Trénuje se podle tvého plánu. Trenér U21 by vybíral tréninky podle zápasů a podle toho, co hráčům chybí."} />
      </div>
    </CollapsibleCard>
  );
}
