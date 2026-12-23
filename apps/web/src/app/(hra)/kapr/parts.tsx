"use client";

import { BadgePreview, type BadgePattern } from "@/components/ui";
import { FixtureGroup, FixtureRow } from "@/components/match/fixture-row";
import { CARP_BELLY, CARP_BODY, CARP_COLORS, CARP_FINS } from "@/components/match/hall/carp-shape";
import { CARP_COLOR, CARP_GOLD, STAGES, carpTime, type CarpClub, type CarpMatch } from "@/lib/golden-carp";

/** Zlatý kapr do záhlaví. Čistě ozdoba. */
export function CarpMark({ size = 96, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size * 0.56} viewBox="0 0 160 90" className={className} aria-hidden="true">
      {CARP_FINS.map((d) => <path key={d} d={d} fill={CARP_COLORS.fin} />)}
      <path d={CARP_BODY} fill={CARP_COLORS.body} />
      <path d={CARP_BELLY} fill={CARP_COLORS.belly} />
      <g fill="none" stroke="#B97F14" strokeWidth="2" strokeLinecap="round" opacity="0.75">
        <path d="M58 30 q8 7 0 14" /><path d="M72 28 q8 7 0 14" /><path d="M86 31 q8 7 0 14" /><path d="M65 43 q8 7 0 14" /><path d="M80 43 q8 7 0 14" /><path d="M95 41 q7 6 0 12" />
        <path d="M40 24 q12 22 -2 44" />
      </g>
      <circle cx="26" cy="41" r="5" fill="#fff" /><circle cx="25" cy="41" r="2.6" fill="#1C1C1C" />
      <path d="M7 50 q7 3 13 0" fill="none" stroke="#8A5A08" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Crest({ club, size = 24 }: { club: Partial<CarpClub>; size?: number }) {
  const initials = (club.name ?? "").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <BadgePreview primary={club.crest?.primary || "#5c6b52"} secondary={club.crest?.secondary || "#FFFFFF"} pattern={(club.crest?.pattern as BadgePattern) || "shield"}
      initials={club.crest?.initials || initials} symbol={club.crest?.symbol} size={size} />
  );
}

export function CarpMatchRow({ m, myTeamId, showStage = false }: { m: CarpMatch; myTeamId: string | null; showStage?: boolean }) {
  const mine = m.home.teamId === myTeamId || m.away.teamId === myTeamId;
  const done = m.status === "done" && m.homeScore != null && m.awayScore != null;
  const side = (c: CarpClub) => ({ name: c.name, href: `/tym/${c.teamId}`, crest: c.crest, isAi: c.isAi });
  return (
    <FixtureRow
      home={side(m.home)} away={side(m.away)}
      score={done ? { home: m.homeScore!, away: m.awayScore!, homePens: m.homePens, awayPens: m.awayPens } : null}
      kickoff={carpTime(m.kickoffAt)}
      winner={!done ? null : m.winnerTeamId === m.home.teamId ? "home" : m.winnerTeamId === m.away.teamId ? "away" : null}
      href={!done && !mine ? null : `/kapr/zapas/${m.id}`}
      hrefLabel={`Zápas ${m.home.name} proti ${m.away.name}`}
      accent={mine ? CARP_GOLD : null} boardColor={CARP_COLOR}
      meta={<>{showStage && m.stage !== "group" && <span className="font-heading font-bold text-ink">{STAGES[m.stage]}</span>}{m.group && <span>Skupina {m.group}</span>}<span>{m.venue}</span></>}
    />
  );
}

export function MatchBlock({ title, matches, myTeamId, showStage }: { title: string; matches: CarpMatch[]; myTeamId: string | null; showStage?: boolean }) {
  if (matches.length === 0) return null;
  // Můj zápas vždycky nahoře, ať se v šestnácti řádcích nehledá.
  const sorted = [...matches].sort((a, b) => Number(isMine(b, myTeamId)) - Number(isMine(a, myTeamId)) || a.kickoffAt.localeCompare(b.kickoffAt));
  return <FixtureGroup title={title}>{sorted.map((m) => <CarpMatchRow key={m.id} m={m} myTeamId={myTeamId} showStage={showStage} />)}</FixtureGroup>;
}

export const isMine = (m: CarpMatch, teamId: string | null) => m.home.teamId === teamId || m.away.teamId === teamId;
