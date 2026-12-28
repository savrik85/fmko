/** Díly stránky Reputace společné pro klub i U21. */
import type { ReactNode } from "react";
import { DeltaMark, ListCard, ListEmpty, ListRow, RowIcon, RowValue } from "@/components/ui";

export interface ReputationChange {
  /** `null` = začátek, od kterého se počítá. */
  delta: number | null;
  /** Zisk před krácením. */
  rawDelta: number | null;
  newValue: number;
  description: string;
  gameDate: string;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("cs", { day: "numeric", month: "numeric" });
  } catch (e) {
    console.warn("format reputation date:", e);
    return "";
  }
}

/** Číslo, stupeň a co znamená. `children` je stupnice pod nimi. */
export function ReputationHeadline({ reputation, tier, gainFactor, children }: {
  reputation: number;
  tier: { label: string; note: string };
  gainFactor: number;
  children: ReactNode;
}) {
  return (
    <>
      <div className="flex items-end justify-between gap-4 mb-1">
        <div className="flex items-baseline gap-2">
          <span className="font-heading font-bold text-5xl sm:text-6xl tabular-nums leading-none text-ink">
            {reputation}
          </span>
          <span className="text-sm text-muted">/ 100</span>
        </div>
        <div className="text-right">
          <div className="font-heading font-bold text-base text-ink leading-tight">{tier.label}</div>
          {gainFactor < 1 && (
            <div className="text-sm text-gold-600 tabular-nums">
              zisky × {gainFactor.toString().replace(".", ",")}
            </div>
          )}
        </div>
      </div>
      <div className="text-sm text-muted mb-5">{tier.note}</div>
      {children}
    </>
  );
}

export function GainFactorNote({ gainFactor }: { gainFactor: number }) {
  if (gainFactor >= 1) return null;
  return (
    <p>
      Jsi vysoko, takže se ti zisky krátí na{" "}
      <strong className="text-ink">{Math.round(gainFactor * 100)} %</strong>. Ztráty se nekrátí.
    </p>
  );
}

export function EarnRow({ icon, label, now, next, note }: { icon: string; label: string; now?: string; next?: string | null; note?: string }) {
  return (
    <ListRow dense
      leading={<span className="text-base leading-none" aria-hidden="true">{icon}</span>}
      title={<span className="font-normal">{label}</span>}
      detail={note || undefined}
      trailing={now && (
        <span className="flex items-baseline gap-3 tabular-nums whitespace-nowrap">
          <span className="text-body font-bold text-ink">{now}</span>
          {next != null && <span className="text-meta text-pitch-600 w-24 text-right">→ {next}</span>}
        </span>
      )} />
  );
}

export function SourceRow({ label, detail, href, positive }: { label: string; detail: string; href: string | null; positive: boolean }) {
  // Proužek nese směr: zelený zdroj reputaci zvedá, červený ji sráží.
  return (
    <ListRow dense href={href ?? undefined} tone={positive ? "new" : "danger"}
      title={label}
      detail={detail} />
  );
}

export function ReputationHistory({ history }: { history: ReputationChange[] }) {
  return (
    <ListCard title="Odkud se vzala" count={history.length > 0 ? `posledních ${history.length}` : undefined}>
      {history.length === 0 && (
        <ListEmpty icon="⭐">Zatím žádná změna. Historie se začne plnit, jakmile se reputace pohne.</ListEmpty>
      )}
      {history.map((h, i) => (
        <ListRow key={i}
          leading={h.delta === null ? <RowIcon>⭐</RowIcon> : <DeltaMark value={h.delta} />}
          // Popis bývá celá věta: patří do odstavce, v titulku by se ořízl.
          title={formatDate(h.gameDate)}
          detail={<>{h.description}{h.delta !== null && h.rawDelta !== null && h.delta !== h.rawDelta && <span className="text-muted"> Ze {h.rawDelta > 0 ? "+" : ""}{h.rawDelta} se započítalo {h.delta > 0 ? "+" : ""}{h.delta}, jsi vysoko.</span>}</>}
          trailing={<RowValue sub="reputace">{h.newValue}</RowValue>} />
      ))}
    </ListCard>
  );
}
