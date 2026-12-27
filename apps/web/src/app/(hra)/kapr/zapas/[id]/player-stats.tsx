"use client";

import { DataTable, EntityCell, RowGroup, type DataColumn } from "@/components/ui";
import { FoldedCard } from "@/components/match/replay-parts";
import type { CarpClub, CarpLine } from "@/lib/golden-carp";
import { pocet as counted } from "@/lib/referee-info";

const dash = (n: number) => (n > 0 ? n : "-");

/** Brankář má místo střel zákroky, ty se do sloupců hráčů nehodí. */
function note(p: CarpLine): string | undefined {
  const parts = [
    p.keeper ? `${counted(p.saves, "zákrok", "zákroky", "zákroků")}, ${counted(p.conceded, "inkasovaný", "inkasované", "inkasovaných")}` : null,
    p.suspensions > 0 ? counted(p.suspensions, "trest", "tresty", "trestů") : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

const COLUMNS: DataColumn<CarpLine>[] = [
  { key: "name", header: "Hráč", cell: (p) => <EntityCell name={p.name} meta={note(p)} /> },
  { key: "minutes", header: "Min", title: "Minuty na palubovce", width: "w-12", sortValue: (p) => p.minutes, cell: (p) => p.minutes },
  { key: "goals", header: "G", title: "Góly", width: "w-10", emphasis: true, sortValue: (p) => p.goals, cell: (p) => dash(p.goals) },
  { key: "assists", header: "N", title: "Nahrávky", width: "w-10", sortValue: (p) => p.assists, cell: (p) => dash(p.assists) },
  { key: "shots", header: "Stř", title: "Střely", width: "w-12", sortValue: (p) => p.shots, cell: (p) => dash(p.shots) },
];

/** Čísla hráčů pod dohraným záznamem. Dokud záznam běží, prozradila by výsledek. */
export function PlayerStats({ teams }: { teams: Array<{ club: CarpClub; players: CarpLine[]; mine: boolean }> }) {
  return (
    <FoldedCard title="Statistiky hráčů">
      <div className="grid grid-cols-1 lg:grid-cols-2 border-t border-line-soft">
        {teams.map(({ club, players, mine }) => (
          <div key={club.teamId}>
            <RowGroup label={club.name} />
            <DataTable dense rows={players} rowKey={(p) => p.id} rowHref={(p) => `/hrac/${p.id}`} rowTone={() => ({ own: mine })} columns={COLUMNS} empty="Nikdo nenastoupil." />
          </div>
        ))}
      </div>
    </FoldedCard>
  );
}
