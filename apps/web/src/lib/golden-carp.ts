/** Vánoční turnaj O zlatého kapra: tvary dat ze serveru a společné popisky stránky /kapr. */

import type { FixtureCrest } from "@/components/match/fixture-row";
import type { HallEvent, HallSquad, Kick } from "@/components/match/hall/scenes";
import type { HallKit, HallVenue } from "@/components/match/hall/types";

export const CARP_COLOR = "#0F3D4C";
export const CARP_GOLD = "#E0A526";

export type HallStyle = "passing" | "counter" | "press";
export type FirstFourShare = 33 | 45 | 60;
export type TimeoutRule = "two_goals" | "pressure";
export type Evening = "home" | "one_beer" | "pub";
export type ScoutTask = "players" | "opponent";

export type FinalPlace =
  | "winner" | "final" | "third" | "fourth" | "qf" | "r16" | "salad_winner" | "salad_final" | "salad_third" | "salad_fourth" | "salad_qf" | "salad_r16";

export interface CarpClub { teamId: string; name: string; isAi: boolean; crest: FixtureCrest }

export interface CarpMatch {
  id: string; bracket: "group" | "carp" | "salad"; stage: "group" | "r16" | "qf" | "scale" | "sf" | "third" | "final"; group: string | null; day: string; kickoffAt: string;
  venue: string; venueKey: HallVenue; quirk: string; home: CarpClub; away: CarpClub; status: "scheduled" | "done";
  homeScore: number | null; awayScore: number | null; homePens: number | null; awayPens: number | null; winnerTeamId: string | null;
}

/** Styl a střídání zvlášť pro polední a večerní zápas, zbytek platí pro oba. */
export interface CarpPlan { style: HallStyle | null; share: FirstFourShare; secondStyle: HallStyle | null; secondShare: FirstFourShare; timeoutRule: TimeoutRule; flyingKeeper: boolean; evening: Evening }

export interface CarpPlayer {
  id: string; name: string; age: number; position: string; hall: number; keeper: number; rating: number; legs: number; matches: number; goals: number; assists: number;
}

export interface CarpRoster { keeper: string; fours: [string[], string[], string[]]; bench: string[] }

export interface CarpGroup {
  code: string; name: string; venue: string; quirk: string;
  rows: Array<Partial<CarpClub> & { teamId: string; position: number; played: number; goalsFor: number; goalsAgainst: number; points: number; toCarp: boolean }>;
}

export interface CarpOverview {
  carp: null | {
    id: string; year: number; status: "registration" | "drawing" | "groups" | "knockout" | "finished" | "cancelled"; deadlineAt: string; firstDay: string; restDay: string;
    finalDay: string; entryFee: number; teamCount: number;
    prizes: { sponsor: string; fromSponsor: number; total: number; scale: number; places: Array<{ place: FinalPlace; clubs: number; prize: number }> };
    winner: CarpClub | null; saladWinner: CarpClub | null; fate: "river" | "dinner" | "bathtub" | null; mascotName: string | null;
  };
  now: string;
  today: string;
  me: null | {
    status: "invited" | "registered" | "declined"; inField: boolean; alive: boolean; convId: string | null; substitute: number; group: string | null; finalPlace: FinalPlace | null;
    plan: CarpPlan; ownRoster: boolean;
    /** Dnešní zápasy se zrovna odehrávají, nastavení je na tu chvíli zamčené. */
    playing: boolean;
  };
  /** `eveningRoster` null = večer hrají stejní hráči jako v poledne. */
  squad: null | { roster: CarpRoster | null; eveningRoster: CarpRoster | null; players: CarpPlayer[] };
  scouts: Array<{ id: string; name: string; level: string; task: ScoutTask | null; daysWorked: number }>;
  incident: null | { text: string; until: string };
  entrants: CarpClub[];
  groups: CarpGroup[];
  matches: CarpMatch[];
  awards: Array<{ key: string; name: string; what: string; playerId: string; playerName: string; teamName: string; value: number }>;
  scorers: Array<{ player_id: string; name: string; team_id: string; team: string; goals: number; assists: number; matches: number }>;
}

/** Čísla hráče v jednom zápase. */
export interface CarpLine { id: string; name: string; keeper: boolean; minutes: number; goals: number; assists: number; shots: number; suspensions: number; saves: number; conceded: number }

export interface CarpSide {
  score: number; style: HallStyle; shots: number; saves: number;
  /** Kdo se dostal na palubovku, první je brankář. Chybí jen po dobu nasazení, než se obnoví i server. */
  players?: CarpLine[];
  fours: Array<{ legs: number; players: Array<{ id: string; name: string; legs: number | null }> }>;
}

/** Kdo a v čem hraje a co je slyšet z tribuny (po minutách). */
export interface CarpShow { kits: { home: HallKit; away: HallKit }; home: HallSquad; away: HallSquad; crowd: string[] }

/** Zápas i se záznamem. Před odehráním a po kontumaci jsou `state` a `show` null. */
export interface CarpRecord {
  now: string;
  match: CarpMatch;
  side: "home" | "away" | null;
  /** Trenér svůj zápas ještě neviděl: stránka se nejdřív zeptá, jestli ho chce sledovat, nebo přeskočit. */
  unseen: boolean;
  forfeit: "home" | "away" | "both" | null;
  state: null | { home: CarpSide; away: CarpSide; shootout: { home: number; away: number; kicks: Kick[] } | null };
  events: HallEvent[];
  show: CarpShow | null;
}

export const STYLES: Record<HallStyle, { label: string; hint: string; beats: string }> = {
  passing: { label: "Klepaná", hint: "technika a přihrávky", beats: "přehraje zalezlé" },
  counter: { label: "Zalezlí", hint: "vzadu a na brejky", beats: "přehraje nátlak" },
  press: { label: "Nátlak", hint: "bere nejvíc sil", beats: "přehraje klepanou" },
};
/** Kolik času dostane první, druhá a třetí čtveřice. */
export const SHARES: Record<FirstFourShare, { label: string; hint: string }> = {
  33: { label: "Všechny stejně", hint: "každá třetinu času" }, 45: { label: "Víc první", hint: "45, 35 a 20 % času" }, 60: { label: "Hlavně první", hint: "60, 30 a 10 % času" },
};
export const TIMEOUTS: Record<TimeoutRule, string> = { two_goals: "Po dvou gólech v řadě", pressure: "Když nás tlačí" };
export const EVENINGS: Record<Evening, { label: string; hint: string }> = {
  home: { label: "Domů", hint: "nejvíc sil do rána" }, one_beer: { label: "Na jedno", hint: "trochu lepší nálada" }, pub: { label: "Do hospody", hint: "skvělá nálada, těžké nohy" },
};
export const STAGES: Record<CarpMatch["stage"], string> = { group: "Skupina", r16: "Osmifinále", qf: "Čtvrtfinále", scale: "O kapří šupinu", sf: "Semifinále", third: "O 3. místo", final: "Finále" };
export const BRACKETS = { carp: "Zlatý kapr", salad: "Bramborový salát" } as const;

const WEEKDAY = ["ne", "po", "út", "st", "čt", "pá", "so"];

/** „ne 27. 12." z data YYYY-MM-DD. */
export function carpDay(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  return `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`;
}

/** „27. 12." bez dne v týdnu, do záhlaví. */
export function carpDate(ymd: string): string {
  return carpDay(ymd).slice(3);
}

export function carpTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("cs", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Prague" });
}

export function legsTone(legs: number): "ok" | "warn" | "danger" {
  return legs >= 60 ? "ok" : legs >= 35 ? "warn" : "danger";
}

/** Nohy soupeře slovy: přesné číslo trenér u cizího týmu nevidí. */
export function legsWord(legs: number): string {
  return legs >= 70 ? "svěží" : legs >= 45 ? "trochu unavená" : legs >= 25 ? "unavená" : "bez šťávy";
}

export function matchTitle(m: CarpMatch): string {
  return m.bracket === "group" ? `Skupina ${m.group}` : `${BRACKETS[m.bracket]}, ${STAGES[m.stage].toLowerCase()}`;
}
