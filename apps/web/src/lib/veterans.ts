/** Liga veteránů: tvary dat z API (apps/api/src/veterans/view.ts) a drobnosti pro stránky /veterani. */

import type { PlayerPosition } from "@okresni-masina/shared";
import type { Eleven } from "@/components/players/eleven-card";
import { plural } from "./plural";

export const VETERAN_COLOR = "#5A3E22";

export interface VeteranRules {
  minAge: number; squadSize: number; fee: number; favor: number; youthPct: number; youthPctMax: number;
}

export type CupStatus = "nomination" | "playing" | "finished";

/** `name` je jméno výběru („Zlatá stezka“), `league` liga, za kterou hraje. */
export interface SquadRef { squadId: string; leagueId: string; name: string; league: string; color: string }

export interface VeteranMatch {
  id: string; group: number; round: number; kickoffAt: string; status: "scheduled" | "simulated";
  home: SquadRef; away: SquadRef; homeScore: number | null; awayScore: number | null;
}

/** Zápasy výběru mojí ligy v Rozpisu a na domovské stránce. */
export interface SquadSchedule { squadId: string; matches: VeteranMatch[] }

/** Jedna sezóna hráče za výběr veteránů, na jeho profilu. */
export interface PlayerVeteranSeason { season: number; squadId: string; squad: string; apps: number; goals: number }

export interface VeteranTableRow {
  squadId: string; leagueId: string; name: string; league: string; color: string; place: number;
  played: number; wins: number; draws: number; losses: number; gf: number; ga: number; points: number;
  /** Posledních pět výsledků, nejnovější první. */
  form: Array<"W" | "D" | "L">;
}

export interface SquadPlayer {
  playerId: string; name: string; clubId: string; club: string; position: PlayerPosition; age: number; rating: number; condition: number;
  reserve: boolean; going: boolean; reason: "refused" | "injured" | "busy" | null; release: "asked" | "released" | "refused";
  canDecide: boolean; apps: number; goals: number; assists: number; yellow: number; red: number; avg: number | null;
  /** Průměrná známka z posledních zápasů za klub, null = nehrál. */
  clubMark: number | null;
}

/** Hráč ve statistikách soutěže. */
export interface VeteranStat {
  playerId: string; name: string; clubId: string; club: string; squadId: string; squad: string; position: PlayerPosition; age: number; rating: number;
  apps: number; goals: number; assists: number; yellow: number; red: number; saves: number; cleanSheets: number; avg: number | null;
}

export interface MySquad extends SquadRef {
  group: number;
  players: SquadPlayer[];
  /** Kdo by teď nastoupil. null = nominace ještě nevyšla, nebo má výběr odehráno. */
  eleven: Eleven | null;
  club: {
    starts: number; money: number; prize: number; favor: number; teaching: { pct: number; names: string[] };
    veterans: Array<{ playerId: string; name: string; position: PlayerPosition; age: number; rating: number }>;
  };
}

export interface VeteranOverview {
  rules: VeteranRules;
  cup: { id: string; status: CupStatus; nominationEndsAt: string; rounds: number } | null;
  groups: Array<{ number: number; prize: { winner: number; runnerUp: number }; table: VeteranTableRow[] }>;
  matches: VeteranMatch[];
  mine: MySquad | null;
}

/** Stránka jednoho výběru. */
export interface SquadDetail extends SquadRef {
  group: number; grouped: boolean; finished: boolean; nominationEndsAt: string;
  row: VeteranTableRow; players: SquadPlayer[]; eleven: Eleven | null; matches: VeteranMatch[];
}

const at = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("cs", { timeZone: "Europe/Prague", ...options });

/** „so 13. 3.“ */
export const dayOf = (iso: string) => at(iso, { weekday: "short", day: "numeric", month: "numeric" });
export const timeOf = (iso: string) => at(iso, { hour: "2-digit", minute: "2-digit" });
/** „v 15:30“, „ve 20:00“ */
const hourOf = (iso: string) => `${/^(1[2-4]|2\d)/.test(timeOf(iso)) ? "ve" : "v"} ${timeOf(iso)}`;
/** „so 13. 3. v 15:30“, „čt 7. 1. ve 20:00“ */
export const whenOf = (iso: string) => `${dayOf(iso)} ${hourOf(iso)}`;
/** Zkratka do znaku: „Zlatá stezka“ ZS, „Vlkové z Kvítkova“ VK, „Koněspřežka“ KO. */
export function squadInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => w.length > 1);
  return (words.length > 1 ? words.map((w) => w[0]).join("") : words[0] ?? name).slice(0, 2).toUpperCase();
}

export const matchesCount = (n: number) => `${n} ${plural(n, "zápas", "zápasy", "zápasů")}`;
export const goalsCount = (n: number) => `${n} ${plural(n, "gól", "góly", "gólů")}`;
export const yearsOld = (age: number) => `${age} let`;

export const POSITION_NAME: Record<PlayerPosition, string> = { GK: "brankář", DEF: "obránce", MID: "záložník", FWD: "útočník" };

/** „7,3“ */
export const markOf = (avg: number | null) => (avg === null ? "-" : avg.toLocaleString("cs", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

/** Od kolika zápasů se hráč počítá do žebříčku známek: aspoň polovina toho, co odehrál nejvytíženější. */
export const minAppsForMark = (players: readonly VeteranStat[]) => Math.max(1, Math.ceil(Math.max(0, ...players.map((p) => p.apps)) / 2));

/** Žebříček. Nula do něj nepatří, při shodě je výš ten, kdo na to potřeboval míň zápasů. */
export function rankStats(players: readonly VeteranStat[], value: (p: VeteranStat) => number): VeteranStat[] {
  return players.filter((p) => value(p) > 0).sort((a, b) => value(b) - value(a) || a.apps - b.apps || (b.avg ?? 0) - (a.avg ?? 0) || a.name.localeCompare(b.name, "cs"));
}
