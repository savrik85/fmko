"use client";

/**
 * Záložka Liga na stránce U21: kde dorost stojí a co hraje. Zápasy ostatních klubů a statistiky
 * soutěže ukazuje stránka Liga, sem se neopakují. Naše zápasy vypadají jako v Rozpisu áčka.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { MovementLegend } from "@/components/league/movement-legend";
import { TeamName } from "@/components/manager/team-name";
import {
  BadgePreview, DataTable, EntityCell, ErrorBox, ListCard, ListEmpty, ListRow, ScoreChip, SectionLoading,
  type BadgePattern, type DataColumn, type MatchOutcome,
} from "@/components/ui";
import { apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";
import { clubNameInLeague, movementBar, NO_MOVEMENT, type LeagueMovement } from "@/lib/league-options";

interface Standing {
  pos: number;
  team: string;
  teamId: string | null;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  points: number;
  primaryColor?: string;
  secondaryColor?: string;
  badgePattern?: string;
}

export interface LeagueRound {
  round: number;
  scheduledAt: string | null;
  matches: Array<{
    id: string;
    status: string;
    homeTeamId?: string;
    homeName: string;
    homeColor?: string;
    homeSecondary?: string;
    homeBadge?: string;
    homeIsAi?: boolean;
    homeScore: number | null;
    awayTeamId?: string;
    awayName: string;
    awayColor?: string;
    awaySecondary?: string;
    awayBadge?: string;
    awayIsAi?: boolean;
    awayScore: number | null;
  }>;
}

const shortName = (name: string) => clubNameInLeague(name, "u21");
const initialsOf = (name: string) => shortName(name).split(" ").map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();

/** `rounds` načítá stránka, potřebuje je i nejbližší zápas v Kádru. `null` = ještě se načítají. */
export function U21LeagueTab({ teamId, leagueId, u21TeamId, rounds, roundsFailed }: {
  teamId: string;
  leagueId: string | null;
  u21TeamId: string;
  rounds: LeagueRound[] | null;
  roundsFailed: boolean;
}) {
  if (!leagueId) return <ListCard><ListEmpty icon="🏆">U21 zatím nemá přidělenou ligu.</ListEmpty></ListCard>;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
      <StandingsCard teamId={teamId} leagueId={leagueId} u21TeamId={u21TeamId} />
      {roundsFailed ? <ErrorBox message="Rozpis se nepodařilo načíst. Obnov stránku." />
        : rounds ? <OwnMatches rounds={rounds} u21TeamId={u21TeamId} />
          : <SectionLoading />}
    </div>
  );
}

/** Co by klub dostal, kdyby sezóna skončila dnes. `null`, když není co slíbit. */
interface SeasonReward {
  position: number;
  /** Odměna za dnešní místo. */
  amount: number;
  /** Podíl na prémii za minuty hráčů do 18 let, `null` = grémium ji neodhlasovalo. */
  minutesBonus: number | null;
}

/** O co se začne hrát až příští sezónu, `null` = hraje se o to už letos. */
interface NextSeason {
  /** Má soutěž v okrese souseda, do kterého se postupuje nebo sestupuje? */
  movement: boolean;
}

function StandingsCard({ teamId, leagueId, u21TeamId }: { teamId: string; leagueId: string; u21TeamId: string }) {
  const [table, setTable] = useState<{ leagueName: string; standings: Standing[]; movement: LeagueMovement } | null>(null);
  const [reward, setReward] = useState<SeasonReward | null>(null);
  const [nextSeason, setNextSeason] = useState<NextSeason | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    apiFetch<{ leagueName: string; standings: Standing[]; movement?: LeagueMovement }>(`/api/leagues/${leagueId}/standings`)
      .then((r) => setTable({ leagueName: r.leagueName, standings: r.standings ?? [], movement: r.movement ?? NO_MOVEMENT }))
      .catch((e) => { console.error("tabulka U21:", e); setFailed(true); });
  }, [leagueId]);

  useEffect(() => {
    apiFetch<{ seasonReward: SeasonReward | null; nextSeason: NextSeason | null }>(`/api/teams/${teamId}/u21/season-reward`)
      .then((r) => { setReward(r.seasonReward); setNextSeason(r.nextSeason); })
      .catch((e) => console.error("odměna za umístění U21:", e));
  }, [teamId]);

  if (failed) return <ErrorBox message="Tabulku se nepodařilo načíst. Obnov stránku." />;
  if (!table) return <SectionLoading />;
  const { leagueName, standings, movement } = table;

  const columns: DataColumn<Standing>[] = [
    { key: "pos", header: "#", width: "w-10", align: "center", sortValue: (r) => r.pos, firstDir: "asc",
      cell: (r) => <span className={`font-bold ${r.pos === 1 ? "text-gold-700" : "text-muted"}`}>{r.pos}</span> },
    { key: "team", header: "Klub", align: "left", sortValue: (r) => r.team,
      cell: (r) => (
        <EntityCell
          leading={<BadgePreview primary={r.primaryColor || "#2D5F2D"} secondary={r.secondaryColor || "#FFFFFF"}
            pattern={(r.badgePattern as BadgePattern) || "shield"} initials={initialsOf(r.team)} size={24} />}
          name={shortName(r.team)} bold={r.teamId === u21TeamId}
          meta={`${r.wins}-${r.draws}-${r.losses} · ${r.gf}:${r.ga}`} metaMobileOnly />
      ) },
    { key: "played", header: "Z", title: "Zápasy", width: "w-10", sortValue: (r) => r.played, cell: (r) => r.played },
    { key: "wins", header: "V", title: "Výhry", width: "w-10", priority: 2, sortValue: (r) => r.wins, cell: (r) => r.wins },
    { key: "draws", header: "R", title: "Remízy", width: "w-10", priority: 2, sortValue: (r) => r.draws, cell: (r) => r.draws },
    { key: "losses", header: "P", title: "Prohry", width: "w-10", priority: 2, sortValue: (r) => r.losses, cell: (r) => r.losses },
    { key: "gd", header: "Skóre", width: "w-16", priority: 2, sortValue: (r) => r.gf - r.ga, cell: (r) => `${r.gf}:${r.ga}` },
    { key: "points", header: "Body", width: "w-14", emphasis: true, sortValue: (r) => r.points, cell: (r) => r.points },
  ];
  return (
    <ListCard title="Tabulka" count={leagueName} className="min-w-0">
      <DataTable columns={columns} rows={standings} rowKey={(r) => String(r.pos)}
        rowHref={(r) => (r.teamId ? `/tym/${r.teamId}` : undefined)}
        rowTone={(r) => ({ own: r.teamId === u21TeamId, bar: movementBar(r.pos, standings.length, movement) })}
        empty="Tabulka U21 se naplní po prvním odehraném kole." emptyIcon="🏆" />
      {standings.length > 0 && <MovementLegend movement={movement} />}
      <div className="p-3 border-t border-line-soft space-y-3">
        {reward && (
          <p className="text-sm">
            {reward.amount > 0 && <>Dnešní {reward.position}. místo vynese na konci sezóny <strong>{formatKc(reward.amount)}</strong>. </>}
            {reward.minutesBonus !== null && <>Za minuty hráčů do 18 let zatím <strong>{formatKc(reward.minutesBonus)}</strong>.</>}
          </p>
        )}
        {nextSeason && (
          <p className="text-sm">
            {nextSeason.movement
              ? "Od příští sezóny se postupuje a sestupuje podle téhle tabulky a za umístění dostane klub odměnu."
              : "Od příští sezóny dostane klub za umístění odměnu."}
          </p>
        )}
        <Link href={`/liga?liga=${leagueId}&tab=statistiky`} className="btn btn-secondary btn-md w-full sm:w-auto">Statistiky a ostatní zápasy</Link>
      </div>
    </ListCard>
  );
}

interface OwnMatch {
  id: string;
  round: number;
  scheduledAt: string | null;
  isHome: boolean;
  opponent: { id?: string; name: string; isAi: boolean; color?: string; secondary?: string; badge?: string };
  /** Branky z našeho pohledu, u neodehraného zápasu `null`. */
  goals: { ours: number; theirs: number } | null;
}

function toOwnMatches(rounds: LeagueRound[], u21TeamId: string): OwnMatch[] {
  return rounds.flatMap((r) => r.matches
    .filter((m) => m.homeTeamId === u21TeamId || m.awayTeamId === u21TeamId)
    .map((m) => {
      const isHome = m.homeTeamId === u21TeamId;
      const played = m.status === "simulated" && m.homeScore != null && m.awayScore != null;
      return {
        id: m.id, round: r.round, scheduledAt: r.scheduledAt, isHome,
        opponent: isHome
          ? { id: m.awayTeamId, name: m.awayName, isAi: m.awayIsAi === true, color: m.awayColor, secondary: m.awaySecondary, badge: m.awayBadge }
          : { id: m.homeTeamId, name: m.homeName, isAi: m.homeIsAi === true, color: m.homeColor, secondary: m.homeSecondary, badge: m.homeBadge },
        goals: played ? { ours: isHome ? m.homeScore! : m.awayScore!, theirs: isHome ? m.awayScore! : m.homeScore! } : null,
      };
    }))
    .sort((a, b) => a.round - b.round);
}

function OwnMatches({ rounds, u21TeamId }: { rounds: LeagueRound[]; u21TeamId: string }) {
  const matches = toOwnMatches(rounds, u21TeamId);
  const upcoming = matches.filter((m) => !m.goals);
  const played = matches.filter((m) => m.goals).reverse();
  if (matches.length === 0) {
    return <ListCard><ListEmpty icon="📅">Zatím žádné zápasy. Rozpis se objeví, až se losuje soutěž.</ListEmpty></ListCard>;
  }
  return (
    <div className="space-y-3 min-w-0">
      {upcoming.length > 0 && (
        <ListCard title="Nadcházející" count={upcoming.length}>{upcoming.map((m) => <OwnMatchRow key={m.id} match={m} />)}</ListCard>
      )}
      {played.length > 0 && (
        <ListCard title="Odehrané" count={played.length}>{played.map((m) => <OwnMatchRow key={m.id} match={m} />)}</ListCard>
      )}
    </div>
  );
}

function OwnMatchRow({ match: m }: { match: OwnMatch }) {
  const when = m.scheduledAt ? new Date(m.scheduledAt) : null;
  const day = when?.toLocaleDateString("cs", { day: "numeric", month: "numeric" });
  const time = when?.toLocaleTimeString("cs", { hour: "2-digit", minute: "2-digit" });
  const outcome: MatchOutcome | null = m.goals && (m.goals.ours > m.goals.theirs ? "W" : m.goals.ours < m.goals.theirs ? "L" : "D");
  return (
    <ListRow href={m.goals ? `/zapas/${m.id}` : m.opponent.id && `/tym/${m.opponent.id}`}
      leading={<BadgePreview primary={m.opponent.color || "#2D5F2D"} secondary={m.opponent.secondary || "#FFFFFF"}
        pattern={(m.opponent.badge as BadgePattern) || "shield"} initials={initialsOf(m.opponent.name)} size={32} />}
      title={<TeamName name={shortName(m.opponent.name)} isAi={m.opponent.isAi} wrap />}
      meta={[`${m.round}. kolo`, m.isHome ? "doma" : "venku", m.goals ? day : day && `${day} ${time}`].filter(Boolean).join(" · ")}
      trailing={m.goals && outcome ? <ScoreChip result={outcome}>{m.isHome ? `${m.goals.ours}:${m.goals.theirs}` : `${m.goals.theirs}:${m.goals.ours}`}</ScoreChip> : undefined} />
  );
}
