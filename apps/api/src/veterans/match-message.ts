/** SMS klubu po zápase výběru: výsledek, jak jeho hráč hrál, co z toho klub má a případné zranění. */

import { money } from "../golden-carp/store";

export interface ReportedPlayer {
  name: string;
  minutes: number;
  goals: number;
  injury: { description: string; days: number } | null;
}

export interface ClubReport {
  squad: string;
  opponent: string;
  ours: number;
  theirs: number;
  players: readonly ReportedPlayer[];
  /** Kolik klubu za starty přišlo. */
  fee: number;
  /** Vybere obrat o tom, co z toho klub má, ať není každou sobotu stejný. */
  seed: number;
}

/** Od kolika minut má smysl psát, jak dlouho kdo hrál. */
const SHORT_CAMEO = 10;
const FULL_MATCH = 88;

const REWARDS: ReadonlyArray<(fee: string) => string> = [
  (fee) => `Klubu přišlo ${fee}, obec je na to hrdá a mladí se mají na tréninku od koho učit.`,
  (fee) => `Na účtu je ${fee}, v obci se o tom mluví a mladí se teď na tréninku víc naučí.`,
  (fee) => `Klub má ${fee} navíc, v obci to ocenili a mladí z toho budou mít lepší trénink.`,
];

const plural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n < 5 ? few : many);
const days = (n: number) => `${n} ${plural(n, "den", "dny", "dní")}`;

function performance(p: ReportedPlayer): string {
  const played = p.minutes >= FULL_MATCH ? "odehrál celý zápas" : p.minutes < SHORT_CAMEO ? "naskočil až na konci" : `odehrál ${p.minutes} minut`;
  const goals = p.goals === 0 ? "" : p.goals === 1 ? " a dal gól" : ` a dal ${p.goals} ${plural(p.goals, "gól", "góly", "gólů")}`;
  return `${p.name} ${played}${goals}.`;
}

export function clubReport(r: ClubReport): string {
  const verb = r.ours > r.theirs ? "vyhrál" : r.ours < r.theirs ? "prohrál" : "remizoval";
  return [
    `Výběr ${r.squad} ${verb} ${r.ours}:${r.theirs} s výběrem ${r.opponent}.`,
    ...r.players.map(performance),
    REWARDS[r.seed % REWARDS.length](money(r.fee)),
    ...r.players.flatMap((p) => (p.injury ? [`${p.name} se zranil: ${p.injury.description}, chybět bude asi ${days(p.injury.days)}.`] : [])),
  ].join(" ");
}
