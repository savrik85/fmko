import { ProgressBar, type ProgressTone } from "@/components/ui";
import { condColor } from "@/app/(hra)/vybaveni/types";

/** Barva proužku stavu: stejné prahy jako `condColor` u čísla. */
function conditionTone(condition: number): ProgressTone {
  return condition >= 80 ? "ok" : condition >= 50 ? "warn" : "danger";
}

/** Opotřebení kusu na kartě vybavení, áčka i U21. */
export function GearCondition({ value }: { value: number }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-xs text-muted uppercase">Stav</span>
      <ProgressBar value={value} tone={conditionTone(value)} label={`Stav: ${value} %`} className="flex-1" />
      <span className={`font-heading font-bold tabular-nums ${condColor(value)}`}>{value}%</span>
    </div>
  );
}
