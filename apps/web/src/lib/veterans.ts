/** Liga veteránů: tvary dat z API (apps/api/src/veterans/view.ts) a drobnosti pro stránky /veterani. */

import type { AutoLineupPick, PlayerPosition } from "@okresni-masina/shared";
import { plural } from "./plural";

export const VETERAN_COLOR = "#5A3E22";

export interface VeteranRules {
  minAge: number; squadSize: number; maxPerClub: number; minKeepers: number; maxReserves: number;
  fee: number; favor: number; youthPct: number; youthPctMax: number; winner: { club: number; coach: number };
}

export type CupStatus = "voting" | "nomination" | "playing" | "finished";

/** `name` je jméno výběru („Zlatá stezka“), `league` liga, za kterou hraje. */
export interface SquadRef { squadId: string; leagueId: string; name: string; league: string; color: string }

export interface VeteranMatch {
  id: string; group: number; round: number; kickoffAt: string; status: "scheduled" | "simulated";
  home: SquadRef; away: SquadRef; homeScore: number | null; awayScore: number | null;
}

/** Zápasy výběru mojí ligy v Rozpisu a na domovské stránce. */
export interface SquadSchedule { squadId: string; matches: VeteranMatch[] }

/** Jedna sezóna hráče za výběr veteránů, na jeho profilu. */
export interface PlayerVeteranSeason { season: number; squad: string; apps: number; goals: number }

export interface VeteranTableRow {
  squadId: string; leagueId: string; name: string; league: string; color: string; place: number;
  played: number; wins: number; draws: number; losses: number; gf: number; ga: number; points: number;
}

export interface SquadPlayer {
  playerId: string; name: string; clubId: string; club: string; position: PlayerPosition; age: number;
  reserve: boolean; going: boolean; reason: "refused" | "injured" | "busy" | null; release: "asked" | "released" | "refused";
  canDecide: boolean; apps: number; goals: number;
}

export interface VeteranCandidate { teamId: string; club: string; manager: string | null; reputation: number; votes: number | null }

export interface MySquad extends SquadRef {
  group: number;
  coach: { teamId: string; club: string; manager: string | null } | null;
  isCoach: boolean;
  canTakeOver: boolean;
  /** Místní názvy, ze kterých si vedoucí může vybrat. Ostatním prázdné. */
  nameIdeas: string[];
  nominated: boolean;
  election: { open: boolean; standing: boolean; myVote: string | null; candidates: VeteranCandidate[] };
  players: SquadPlayer[];
  club: {
    starts: number; money: number; prize: number; favor: number; teaching: { pct: number; names: string[] };
    veterans: Array<{ playerId: string; name: string; position: PlayerPosition; age: number; rating: number }>;
  };
}

export interface VeteranOverview {
  rules: VeteranRules;
  cup: { id: string; status: CupStatus; votingEndsAt: string; nominationEndsAt: string; rounds: number } | null;
  groups: Array<{ number: number; prize: { winner: number; runnerUp: number }; table: VeteranTableRow[] }>;
  matches: VeteranMatch[];
  scorers: Array<{ playerId: string; name: string; clubId: string; club: string; squad: string; goals: number; apps: number }>;
  mine: MySquad | null;
}

export interface CoachPlayer {
  playerId: string; name: string; clubId: string; club: string; position: PlayerPosition; age: number; rating: number;
  condition: number; injured: boolean; refused: boolean;
}

export interface VeteranLineup { formation: string; tactic: string; hardness: string; starters: AutoLineupPick[] }

export interface CoachView {
  squad: SquadRef & { group: number };
  rules: VeteranRules;
  status: CupStatus;
  nominationEndsAt: string;
  saved: boolean;
  players: CoachPlayer[];
  order: string[];
  suggestion: string[];
  going: string[];
  lineup: VeteranLineup | null;
  autoLineup: { formation: string; starters: AutoLineupPick[] };
  nextMatch: VeteranMatch | null;
}

/** Nominaci a sestavu vedoucí mění, dokud jeho výběr ještě čeká zápas. */
export const canCoach = (view: Pick<CoachView, "status" | "nextMatch">) => view.status === "nomination" || (view.status === "playing" && !!view.nextMatch);

const at = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("cs", { timeZone: "Europe/Prague", ...options });

/** „so 13. 3.“ */
export const dayOf = (iso: string) => at(iso, { weekday: "short", day: "numeric", month: "numeric" });
export const timeOf = (iso: string) => at(iso, { hour: "2-digit", minute: "2-digit" });
/** „so 13. 3. v 15:30“, „čt 7. 1. ve 20:00“ */
export function whenOf(iso: string): string {
  const time = timeOf(iso);
  return `${dayOf(iso)} ${/^(1[2-4]|2\d)/.test(time) ? "ve" : "v"} ${time}`;
}

/** Zkratka do znaku: „Zlatá stezka“ ZS, „Vlkové z Kvítkova“ VK, „Koněspřežka“ KO. */
export function squadInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => w.length > 1);
  return (words.length > 1 ? words.map((w) => w[0]).join("") : words[0] ?? name).slice(0, 2).toUpperCase();
}

export const matchesCount = (n: number) => `${n} ${plural(n, "zápas", "zápasy", "zápasů")}`;
export const goalsCount = (n: number) => `${n} ${plural(n, "gól", "góly", "gólů")}`;
export const yearsOld = (age: number) => `${age} let`;

export const POSITION_NAME: Record<PlayerPosition, string> = { GK: "brankář", DEF: "obránce", MID: "záložník", FWD: "útočník" };
