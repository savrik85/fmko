"use client";

/** Díly stránky Liga veteránů, které se používají na víc místech: znak výběru, řádek zápasu a tabulka skupiny. */

import { BadgePreview, DataTable, EntityCell, ListCard, ResultChip } from "@/components/ui";
import { FixtureGroup, FixtureRow } from "@/components/match/fixture-row";
import { dayOf, squadInitials, timeOf, VETERAN_COLOR, type SquadRef, type VeteranMatch, type VeteranOverview, type VeteranTableRow } from "@/lib/veterans";

export function SquadCrest({ squad, size = 24 }: { squad: Pick<SquadRef, "name" | "color">; size?: number }) {
  return <BadgePreview primary={squad.color} secondary="#FFFFFF" pattern="shield" initials={squadInitials(squad.name)} size={size} />;
}

export const isMine = (m: VeteranMatch, squadId: string | undefined) => m.home.squadId === squadId || m.away.squadId === squadId;

interface MatchRowOptions { mySquadId?: string; showDay?: boolean; /** Ročník má víc skupin, u zápasu je vidět která. */ grouped: boolean }

export function VeteranMatchRow({ m, mySquadId, showDay, grouped }: MatchRowOptions & { m: VeteranMatch }) {
  const played = m.status === "simulated" && m.homeScore != null && m.awayScore != null;
  const side = (s: SquadRef) => ({
    name: s.name, href: `/veterani/${s.squadId}`, color: s.color,
    crest: { pattern: "shield", primary: s.color, secondary: "#FFFFFF", initials: squadInitials(s.name), symbol: null },
  });
  return (
    <FixtureRow home={side(m.home)} away={side(m.away)}
      score={played ? { home: m.homeScore!, away: m.awayScore! } : null} kickoff={timeOf(m.kickoffAt)}
      winner={!played || m.homeScore === m.awayScore ? null : m.homeScore! > m.awayScore! ? "home" : "away"}
      href={played ? `/zapas/${m.id}` : null} hrefLabel={`Zápas ${m.home.name} proti ${m.away.name}`}
      accent={isMine(m, mySquadId) ? VETERAN_COLOR : null} boardColor={played ? VETERAN_COLOR : null}
      meta={<>{showDay && <span className="font-heading font-bold text-ink">{dayOf(m.kickoffAt)}</span>}{grouped && <span>Skupina {m.group}</span>}<span>{m.home.league}, {m.away.league}</span></>} />
  );
}

export function MatchBlock({ title, matches, ...options }: MatchRowOptions & { title: string; matches: VeteranMatch[] }) {
  if (!matches.length) return null;
  const mine = (m: VeteranMatch) => Number(isMine(m, options.mySquadId));
  const sorted = [...matches].sort((a, b) => mine(b) - mine(a) || a.group - b.group || a.kickoffAt.localeCompare(b.kickoffAt));
  return <FixtureGroup title={title}>{sorted.map((m) => <VeteranMatchRow key={m.id} m={m} {...options} />)}</FixtureGroup>;
}

/** Tabulka skupiny, sloupce stejné jako v lize. */
export function GroupCard({ group, grouped, mySquadId }: { group: VeteranOverview["groups"][number]; grouped: boolean; mySquadId?: string }) {
  return (
    <ListCard title={grouped ? `Skupina ${group.number}` : "Tabulka"} count={grouped && group.number === 1 ? "nejsilnější ligy" : undefined}>
      <DataTable<VeteranTableRow> rows={group.table} rowKey={(r) => r.squadId} rowHref={(r) => `/veterani/${r.squadId}`} empty="Skupina se teprve sestavuje."
        rowTone={(r) => ({ own: r.squadId === mySquadId })}
        columns={[
          { key: "place", header: "#", width: "w-10", align: "center", cell: (r) => <span className={`font-bold ${r.place === 1 ? "text-gold-700" : "text-muted"}`}>{r.place}</span> },
          { key: "name", header: "Výběr", align: "left", cell: (r) => (
            <EntityCell leading={<SquadCrest squad={r} />} name={r.name} bold={r.squadId === mySquadId}
              meta={<>{r.league}<span className="block sm:hidden">{r.wins}-{r.draws}-{r.losses} · {r.gf}:{r.ga}</span></>} />
          ) },
          { key: "played", header: "Z", title: "Zápasy", width: "w-10", cell: (r) => r.played },
          { key: "wins", header: "V", title: "Výhry", width: "w-10", priority: 2, cell: (r) => r.wins },
          { key: "draws", header: "R", title: "Remízy", width: "w-10", priority: 2, cell: (r) => r.draws },
          { key: "losses", header: "P", title: "Prohry", width: "w-10", priority: 2, cell: (r) => r.losses },
          { key: "score", header: "Skóre", width: "w-16", priority: 2, cell: (r) => `${r.gf}:${r.ga}` },
          { key: "form", header: "Forma", width: "w-32", priority: 3, cell: (r) => <span className="inline-flex gap-1">{r.form.map((f, i) => <ResultChip key={i} result={f} />)}</span> },
          { key: "points", header: "Body", width: "w-14", emphasis: true, cell: (r) => r.points },
        ]} />
    </ListCard>
  );
}
