/** Výběr ligy: každá liga áček má k sobě svou U21, hráč přepíná ligu a vedle toho áčka/U21. */

export type LeagueSquad = "senior" | "u21";

/** Liga áček tak, jak ji vrací `GET /api/leagues`. */
export interface LeagueOption {
  id: string;
  name: string;
  district: string;
  level: string;
  team_count: number;
  season_number?: number;
  u21_league_id?: string | null;
}

/** Ligy vlastního klubu (`GET /api/leagues?teamId=`). */
export interface OwnLeagues {
  leagueId: string | null;
  u21TeamId: string | null;
  u21LeagueId: string | null;
}

export interface LeagueSelection {
  league: LeagueOption;
  squad: LeagueSquad;
}

/** Kam se z ligy letos jde. */
export interface LeagueMovement {
  promotion: boolean;
  relegation: boolean;
}

export const NO_MOVEMENT: LeagueMovement = { promotion: false, relegation: false };

export interface DistrictLeagues {
  district: string;
  leagues: LeagueOption[];
}

export function findLeague(leagues: LeagueOption[], leagueId: string | null | undefined): LeagueSelection | null {
  if (!leagueId) return null;
  for (const league of leagues) {
    if (league.id === leagueId) return { league, squad: "senior" };
    if (league.u21_league_id === leagueId) return { league, squad: "u21" };
  }
  return null;
}

/** Id ligy áček, nebo její U21. `null`, když liga U21 nemá. */
export function leagueIdFor(league: LeagueOption, squad: LeagueSquad): string | null {
  return squad === "u21" ? league.u21_league_id ?? null : league.id;
}

export function ownLeagueId(own: OwnLeagues, squad: LeagueSquad): string | null {
  return squad === "u21" ? own.u21LeagueId : own.leagueId;
}

/**
 * Kam vede tlačítko áčka/U21: z vlastní ligy na vlastní ligu druhého týmu, z cizí na její dvojici.
 * Klub může hrát s áčkem jinou soutěž než s U21.
 */
export function counterpartLeagueId(selection: LeagueSelection, own: OwnLeagues): string | null {
  const { league, squad } = selection;
  const other: LeagueSquad = squad === "u21" ? "senior" : "u21";
  const isOwn = leagueIdFor(league, squad) === ownLeagueId(own, squad);
  return (isOwn ? ownLeagueId(own, other) : null) ?? leagueIdFor(league, other);
}

/** Proužek v tabulce: první dva postupují, poslední dva sestupují. */
export function movementBar(pos: number, teams: number, movement: LeagueMovement): "up" | "down" | undefined {
  if (movement.promotion && pos <= 2) return "up";
  if (movement.relegation && pos >= teams - 1) return "down";
  return undefined;
}

/** Název U21 se skládá z názvu ligy áček: přejmenovaná liga (sponzor) tak má stejné jméno i u U21. */
export function leagueTitle({ league, squad }: LeagueSelection): string {
  return squad === "u21" ? `${league.name} U21` : league.name;
}

/** „AC Jitona Spůle U21“ → „AC Jitona Spůle“: v lize U21 je přípona u každého klubu zbytečná. */
export function clubNameInLeague(name: string, squad: LeagueSquad): string {
  return squad === "u21" ? name.replace(/ U21$/, "") : name;
}

/** Ligy po okresech: vlastní okres první, ostatní podle abecedy. Uvnitř okresu drží pořadí z API (od nejvyšší). */
export function groupByDistrict(leagues: LeagueOption[], squad: LeagueSquad, ownDistrict: string | null): DistrictLeagues[] {
  const groups = new Map<string, LeagueOption[]>();
  for (const league of leagues) {
    if (!leagueIdFor(league, squad)) continue;
    groups.set(league.district, [...(groups.get(league.district) ?? []), league]);
  }
  return [...groups.entries()]
    .map(([district, list]) => ({ district, leagues: list }))
    .sort((a, b) => Number(b.district === ownDistrict) - Number(a.district === ownDistrict)
      || a.district.localeCompare(b.district, "cs"));
}
