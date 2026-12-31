"use client";

/** Žebříček statistik soutěže (Zlatý kapr, Liga veteránů). */

import { useState, type ReactNode } from "react";
import { ListCard, ListRow, RowGroup, RowValue, ShowMore } from "@/components/ui";

export interface BoardRow { key: string; href: string; mine: boolean; title: ReactNode; meta?: ReactNode; /** Jako `meta`, ale na telefonu se zalomí místo uříznutí. */ detail?: ReactNode; value: ReactNode; sub?: ReactNode }

const FIRST_ROWS = 5;
const MORE_ROWS = 10;

/** Žebříček: prvních pět, zbytek na klepnutí. Když mezi nimi nikdo z mých není, přidá se pod ně nejlepší z nich i s pořadím. */
export function Board({ title, note, rows, mineLabel }: { title: string; note?: string; rows: BoardRow[]; mineLabel: string }) {
  const [shown, setShown] = useState(FIRST_ROWS);
  if (rows.length === 0) return null;
  const best = rows.findIndex((r) => r.mine);
  const line = (r: BoardRow, i: number) => (
    <ListRow key={r.key} href={r.href} chevron={false} leading={<span className={`text-body font-bold tabular-nums ${i === 0 ? "text-gold-700" : "text-muted"}`}>{i + 1}</span>}
      title={<span className={r.mine ? "text-pitch-600" : ""}>{r.title}</span>} meta={r.meta} detail={r.detail} trailing={<RowValue sub={r.sub}>{r.value}</RowValue>} />
  );
  return (
    <ListCard title={title} count={note}>
      {rows.slice(0, shown).map(line)}
      {best >= shown && <><RowGroup label={mineLabel} />{line(rows[best], best)}</>}
      <ShowMore shown={Math.min(shown, rows.length)} total={rows.length} step={MORE_ROWS} onMore={() => setShown((n) => n + MORE_ROWS)} />
    </ListCard>
  );
}
