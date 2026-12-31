"use client";

/** Statistiky Ligy veteránů: žebříčky a tabulka všech, kdo za výběry hráli. Načítají se až po otevření záložky. */

import { useEffect, useState, type ReactNode } from "react";
import { Board } from "@/components/stats/board";
import { DataTable, EntityCell, ErrorBox, ListCard, ListEmpty, matchRatingTone, PositionBadge, RatingPill, ratingTone, SectionLoading } from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { plural } from "@/lib/plural";
import { goalsCount, markOf, matchesCount, minAppsForMark, rankStats, yearsOld, type VeteranStat } from "@/lib/veterans";
import { CardMarks } from "./my-squad";

export function StatsTab({ teamId }: { teamId: string }) {
  const [players, setPlayers] = useState<VeteranStat[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    apiFetch<{ players: VeteranStat[] }>("/api/veteran-stats")
      .then((r) => { if (current) setPlayers(r.players); })
      .catch((e) => { console.error("statistiky Ligy veteránů:", e); if (current) setFailed(true); });
    return () => { current = false; };
  }, []);

  if (failed) return <ErrorBox message="Statistiky se nepodařilo načíst. Zkus stránku otevřít znovu." />;
  if (!players) return <SectionLoading />;
  if (!players.length) return <ListCard title="Statistiky"><ListEmpty icon="⚽">Statistiky se objeví po prvním kole.</ListEmpty></ListCard>;

  const minApps = minAppsForMark(players);
  const assistsCount = (n: number) => `${n} ${plural(n, "asistence", "asistence", "asistencí")}`;
  const board = (title: string, value: (p: VeteranStat) => number, options: { show?: (p: VeteranStat) => ReactNode; sub?: (p: VeteranStat) => ReactNode; note?: string; among?: VeteranStat[] } = {}) => (
    <Board title={title} note={options.note} mineLabel="Nejlepší z tvého klubu" rows={rankStats(options.among ?? players, value).map((p) => ({
      key: `${p.squadId}-${p.playerId}`, href: `/hrac/${p.playerId}`, mine: p.clubId === teamId, title: p.name, detail: `${p.club} · ${p.squad}`,
      value: options.show ? options.show(p) : value(p), sub: options.sub ? options.sub(p) : matchesCount(p.apps),
    }))} />
  );
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {board("Střelci", (p) => p.goals)}
        {board("Asistence", (p) => p.assists)}
        {board("Nejlepší známky", (p) => p.avg ?? 0, { show: (p) => markOf(p.avg), note: minApps > 1 ? `aspoň ${matchesCount(minApps)}` : undefined, among: players.filter((p) => p.apps >= minApps) })}
        {board("Góly a asistence", (p) => p.goals + p.assists, { sub: (p) => [p.goals && goalsCount(p.goals), p.assists && assistsCount(p.assists)].filter(Boolean).join(", ") })}
        {board("Zákroky brankářů", (p) => p.saves)}
        {board("Čistá konta", (p) => p.cleanSheets)}
        {board("Karty", (p) => p.yellow + p.red * 10, { show: (p) => <CardMarks yellow={p.yellow} red={p.red} /> })}
        {board("Nejvyšší hodnocení", (p) => p.rating, { show: (p) => <RatingPill value={p.rating} tone={ratingTone(p.rating)} />, sub: (p) => yearsOld(p.age) })}
      </div>
      <ListCard title="Všichni hráči" count={players.length}>
        <DataTable<VeteranStat> rows={players} rowKey={(p) => `${p.squadId}-${p.playerId}`} rowHref={(p) => `/hrac/${p.playerId}`} pageSize={20} empty="Zatím nikdo nehrál."
          defaultSort={{ key: "avg", dir: "desc" }} rowTone={(p) => ({ own: p.clubId === teamId })}
          columns={[
            { key: "name", header: "Hráč", cell: (p) => <EntityCell leading={<PositionBadge position={p.position} />} name={p.name} meta={<><span className="hidden sm:inline">{p.club} · </span>{p.squad}</>} /> },
            { key: "age", header: "Věk", width: "w-12", priority: 2, sortValue: (p) => p.age, cell: (p) => p.age },
            { key: "rating", header: "Hod.", title: "Hodnocení", width: "w-14", priority: 2, sortValue: (p) => p.rating, cell: (p) => <RatingPill value={p.rating} tone={ratingTone(p.rating)} /> },
            { key: "apps", header: "Z", title: "Zápasy", width: "w-10", priority: 2, sortValue: (p) => p.apps, cell: (p) => p.apps },
            { key: "goals", header: "⚽", title: "Góly", width: "w-10", sortValue: (p) => p.goals, cell: (p) => p.goals },
            { key: "assists", header: "A", title: "Asistence", width: "w-10", sortValue: (p) => p.assists, cell: (p) => p.assists },
            { key: "cards", header: "Karty", title: "Žluté a červené karty", width: "w-14", priority: 2, sortValue: (p) => p.yellow + p.red * 10, cell: (p) => <CardMarks yellow={p.yellow} red={p.red} /> },
            { key: "avg", header: "Zn.", title: "Průměrná známka", width: "w-14", sortValue: (p) => p.avg ?? 0, cell: (p) => (p.avg === null ? "-" : <RatingPill value={markOf(p.avg)} tone={matchRatingTone(p.avg)} />) },
          ]} />
      </ListCard>
    </div>
  );
}
