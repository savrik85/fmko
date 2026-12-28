"use client";

/** Místo v U21, které chce doplnit: řádek v Rozboru a kratší ve widgetu na Domů. */

import { RichText, type Slot, type TextPart } from "@/components/players/squad-analysis-tab";
import { ListRow, PositionBadge, StatusChip, type ChipTone } from "@/components/ui";

export interface U21Need {
  line: Slot;
  kind: "missing" | "thin" | "weak";
  label: string;
  text: TextPart[];
  /** Koho z áčka tam jde poslat, prázdné = nikoho. */
  seniors: TextPart[];
}

const LINE_TITLE: Record<Slot, string> = { GK: "Brankář", DEF: "Obrana", MID: "Záloha", FWD: "Útok" };
const NEED_TONE: Record<U21Need["kind"], ChipTone> = { missing: "danger", thin: "warn", weak: "neutral" };

/** `short` vynechá vysvětlení a nechá jen hráče z áčka. */
export function U21NeedRow({ need, short = false }: { need: U21Need; short?: boolean }) {
  const seniors = need.seniors.length > 0 ? <RichText parts={need.seniors} /> : null;
  const badge = <PositionBadge position={need.line} />;
  return (
    // Hustý řádek má vlevo jen 24 px, štítek pozice proto stojí u názvu jako v Kádru.
    <ListRow dense={short} leading={short ? undefined : badge}
      // Stav v prvním řádku: ve sloupci vpravo by větu pod názvem zúžil na pár slov.
      title={
        <span className="flex items-center gap-2">
          {short && badge}
          {LINE_TITLE[need.line]}
          <span className="ml-auto"><StatusChip tone={NEED_TONE[need.kind]}>{need.label}</StatusChip></span>
        </span>
      }
      detail={short ? seniors : (
        <>
          <RichText parts={need.text} />
          {seniors && <span className="block mt-1">{seniors}</span>}
        </>
      )} />
  );
}
