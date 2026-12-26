"use client";

import Link from "next/link";
import { Card } from "@/components/ui/card";
import { DataTable, EntityCell, type DataColumn } from "@/components/ui/data-table";
import { ResultChip } from "@/components/ui/list-kit";
import type { DistrictClub, DistrictLeague, DistrictTableRow } from "@/lib/public-district";
import { ClubBadge } from "../fields/club-badge";

type Row = DistrictTableRow & { club: DistrictClub };

export function LeagueTable({ league, clubs }: { league: DistrictLeague; clubs: DistrictClub[] }) {
  const byId = new Map(clubs.map((c) => [c.id, c]));
  const rows = league.table.flatMap((r): Row[] => { const club = byId.get(r.clubId); return club ? [{ ...r, club }] : []; });
  const { promotion, relegation } = league.movement;
  const columns: DataColumn<Row>[] = [
    { key: "pos", header: "#", width: "w-10", align: "center", cell: (r) => <span className={`font-bold ${r.pos === 1 ? "text-gold-700" : "text-muted"}`}>{r.pos}</span> },
    { key: "club", header: "Klub", align: "left",
      cell: (r) => (
        <EntityCell leading={<ClubBadge club={r.club} size={24} />}
          name={r.club.site ? <Link href={`/klub/${r.club.site}`} className="hover:underline underline-offset-2">{r.club.name}</Link> : r.club.name}
          meta={`${r.wins}-${r.draws}-${r.losses}, skóre ${r.gf}:${r.ga}`} metaMobileOnly />
      ) },
    { key: "played", header: "Z", title: "Zápasy", width: "w-10", cell: (r) => r.played },
    { key: "wins", header: "V", title: "Výhry", width: "w-10", priority: 2, cell: (r) => r.wins },
    { key: "draws", header: "R", title: "Remízy", width: "w-10", priority: 2, cell: (r) => r.draws },
    { key: "losses", header: "P", title: "Prohry", width: "w-10", priority: 2, cell: (r) => r.losses },
    { key: "goals", header: "Skóre", width: "w-16", priority: 2, cell: (r) => `${r.gf}:${r.ga}` },
    { key: "form", header: "Forma", title: "Posledních pět zápasů, nejnovější vlevo", width: "w-36", priority: 3,
      cell: (r) => <span className="inline-flex gap-1">{r.form.map((f, i) => <ResultChip key={i} result={f} />)}</span> },
    { key: "points", header: "Body", width: "w-14", emphasis: true, cell: (r) => r.points },
  ];
  return (
    <Card className="overflow-hidden">
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.clubId}
        rowTone={(r) => ({ bar: promotion && r.pos <= 2 ? "up" : relegation && r.pos >= rows.length - 1 ? "down" : undefined })}
        empty="Tabulka se naplní po prvním odehraném kole." />
      {(promotion || relegation) && (
        <p className="px-4 py-2 border-t border-line text-meta text-ink-light">
          {promotion ? "Zelený proužek: postup o soutěž výš." : "Červený proužek: sestup o soutěž níž."}
        </p>
      )}
    </Card>
  );
}
