/** Statistiky turnaje O zlatého kapra: tvar dat ze serveru a žebříčky, které se z nich skládají. */

export interface StatPlayer {
  id: string; name: string; age: number; position: string; weight: number | null; teamId: string; matches: number; minutes: number;
  goals: number; assists: number; shots: number; posts: number; slips: number; suspensions: number;
  saves: number; conceded: number; cleanSheets: number; kicks: number; kicksScored: number;
}

export interface StatTeam {
  teamId: string; played: number; wins: number; draws: number; losses: number; goalsFor: number; goalsAgainst: number;
  shots: number; saves: number; posts: number; suspensions: number; cleanSheets: number; winStreak: number;
  flyingKeeper: number; emptyNetFor: number; emptyNetAgainst: number; playersUsed: number; scorers: number;
}

export type RecordKey = "biggest_win" | "most_goals" | "comeback" | "player_goals" | "keeper_saves" | "most_suspensions";

export interface CarpStats {
  totals: { matches: number; goals: number; shots: number; saves: number; posts: number; slips: number; suspensions: number; injuries: number; emptyNet: number; draws: number; shootouts: number };
  players: StatPlayer[];
  teams: StatTeam[];
  records: Array<{ key: RecordKey; matchId: string; value: number; playerId: string | null; score: string | null }>;
  goalsByMinute: number[];
  venues: Array<{ name: string; matches: number; goals: number }>;
}

/** Hráč v profilu: jeden ročník turnaje. */
export interface PlayerCarp {
  year: number; teamId: string; teamName: string | null; matches: number; minutes: number; goals: number; assists: number; saves: number; conceded: number; awards: string[];
}

export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : 0);
/** „4,2“ */
export const decimal = (n: number) => n.toLocaleString("cs", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const points = (p: StatPlayer) => p.goals + p.assists;
export const saveRate = (p: StatPlayer) => percent(p.saves, p.saves + p.conceded);
export const isKeeper = (p: StatPlayer) => p.saves + p.conceded + p.cleanSheets > 0;

/** Kolik zápasů už odehrál tým, který jich má nejvíc. Podle toho roste, od kolika se hráč do podílových žebříčků počítá. */
export const roundsPlayed = (teams: StatTeam[]) => Math.max(0, ...teams.map((t) => t.played));
export const minShots = (rounds: number) => rounds + 2;
export const minGoals = (rounds: number) => Math.max(2, Math.ceil(rounds / 2));
/** Na konci turnaje vyjde sedm zápasů, stejně jako u ceny pro nejlepšího brankáře. */
export const minKeeperMatches = (rounds: number) => Math.max(1, Math.ceil(rounds * 0.7));

/** Žebříček hráčů. Shodu řeší stejně jako ceny na konci turnaje: víc nahrávek, pak míň zápasů. Nula do žebříčku nepatří. */
export function rankPlayers(players: StatPlayer[], value: (p: StatPlayer) => number, direction: "high" | "low" = "high"): StatPlayer[] {
  const sign = direction === "high" ? 1 : -1;
  return players.filter((p) => direction === "low" || value(p) > 0)
    .sort((a, b) => sign * (value(b) - value(a)) || b.assists - a.assists || a.matches - b.matches || a.id.localeCompare(b.id));
}

export function rankTeams(teams: StatTeam[], value: (t: StatTeam) => number, direction: "high" | "low" = "high"): StatTeam[] {
  const sign = direction === "high" ? 1 : -1;
  return teams.filter((t) => t.played > 0 && (direction === "low" || value(t) > 0)).sort((a, b) => sign * (value(b) - value(a)) || b.wins - a.wins || a.teamId.localeCompare(b.teamId));
}

/** Kolikátý tým je. Kdo má stejně, dělí se o místo. */
export function placeOf(teams: StatTeam[], teamId: string, value: (t: StatTeam) => number, direction: "high" | "low" = "high"): number {
  const own = teams.find((t) => t.teamId === teamId);
  if (!own) return 0;
  return 1 + teams.filter((t) => (direction === "high" ? value(t) > value(own) : value(t) < value(own))).length;
}
