/** Tabulka skupiny. Pořadí určuje jediné pravidlo hry (`sortStandings`), tady se nic neřadí zvlášť. */

import { sortStandings } from "@okresni-masina/shared";
import type { SquadRow, VeteranMatchRow } from "./store";

export interface TableRow {
  squadId: string;
  leagueId: string;
  name: string;
  /** Liga, za kterou výběr hraje. */
  league: string;
  place: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  points: number;
  /** Posledních pět výsledků, nejnovější první. */
  form: Array<"W" | "D" | "L">;
}

export function groupTable(squads: readonly SquadRow[], matches: readonly VeteranMatchRow[], group: number): TableRow[] {
  const played = matches.filter((m) => m.group_no === group && m.status === "simulated")
    .map((m) => ({ homeTeamId: m.home_squad_id, awayTeamId: m.away_squad_id, homeScore: m.home_score ?? 0, awayScore: m.away_score ?? 0 }));
  const rows = squads.filter((s) => s.group_no === group).map((s) => {
    const own = played.flatMap((m) => (m.homeTeamId === s.id ? [[m.homeScore, m.awayScore]] : m.awayTeamId === s.id ? [[m.awayScore, m.homeScore]] : []));
    const wins = own.filter(([f, a]) => f > a).length;
    const draws = own.filter(([f, a]) => f === a).length;
    return {
      teamId: s.id, leagueId: s.league_id, name: s.name, league: s.league_name, played: own.length, wins, draws, losses: own.length - wins - draws,
      gf: own.reduce((sum, [f]) => sum + f, 0), ga: own.reduce((sum, [, a]) => sum + a, 0), points: wins * 3 + draws,
      // Zápasy chodí z databáze podle výkopu.
      form: own.slice(-5).reverse().map(([f, a]): "W" | "D" | "L" => (f > a ? "W" : f < a ? "L" : "D")),
    };
  });
  return sortStandings(rows, played).map(({ teamId, ...row }, i) => ({ squadId: teamId, ...row, place: i + 1 }));
}

/** Čísla skupin, které v ročníku jsou. */
export function groupNumbers(squads: readonly SquadRow[]): number[] {
  return [...new Set(squads.map((s) => s.group_no))].sort((a, b) => a - b);
}
