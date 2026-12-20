/**
 * Pořadí ligové tabulky drží sdílený balík (packages/shared/src/standings-order.ts), ať ho má
 * API i web stejné. Tady je navíc jen převod řádku z databáze.
 */
import type { RankedMatch } from "@okresni-masina/shared";

export { leaguePositions, sortStandings, type RankedMatch, type RankedRow } from "@okresni-masina/shared";

/** Řádek zápasu z databáze (sloupce tabulky matches) na vstup řazení. */
export function toRankedMatch(m: Record<string, unknown>): RankedMatch {
  return {
    homeTeamId: m.home_team_id as string,
    awayTeamId: m.away_team_id as string,
    homeScore: m.home_score as number,
    awayScore: m.away_score as number,
  };
}
