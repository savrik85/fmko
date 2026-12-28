/**
 * Přání trenéra k sestavě U21 na webu. Jedenáctku počítá stejná funkce, podle které ji
 * před zápasem skládá hra (packages/shared/src/auto-lineup.ts), takže karta ukáže výsledek ještě před uložením.
 */

import { MAX_MUST_PLAY, previewAutoEleven, type LineupSlot, type U21Priority } from "@okresni-masina/shared";

export type U21Absence = "injury" | "suspension" | "leave" | "excuse";

export interface U21SquadMember {
  id: string;
  firstName: string;
  lastName: string;
  age: number;
  position: string;
  rating: number;
  /** Proč v příštím zápase nenastoupí, null = může. */
  absence: U21Absence | null;
  /** Jaký díl zápasů za poslední čtyři týdny odehrál, 0 až 1. */
  recentShare: number;
}

export interface U21LineupChoice {
  /** null = formaci vybere hra podle hráčů. */
  formation: string | null;
  mustPlay: string[];
  /** Na výsledek hrají nejlepší, při „chances“ ten, kdo hrál hodně, pustí ty, kdo seděli. */
  priority: U21Priority;
}

export interface U21LineupView extends U21LineupChoice {
  usualFormation: string | null;
  match: { scheduledAt: string; opponent: string } | null;
  squad: U21SquadMember[];
}

export type ChosenStatus =
  | { kind: "starts"; slot: LineupSlot; moved: boolean }
  | { kind: "out"; absence: U21Absence }
  | null;

const ROWS: Array<{ slot: LineupSlot; label: string }> = [
  { slot: "GK", label: "Brankář" }, { slot: "DEF", label: "Obrana" }, { slot: "MID", label: "Záloha" }, { slot: "FWD", label: "Útok" },
];

/** Formace, jedenáctka a osud vybraných v příštím zápase. Bez zápasu v rozpisu nic netvrdí. */
export function lineupOutlook(view: U21LineupView, choice: U21LineupChoice): {
  formation: string | null;
  /** `chance` = nastoupí jen díky „Šanci všem“, na výsledek by nehrál. */
  rows: Array<{ label: string; players: Array<{ player: U21SquadMember; chance: boolean }> }>;
  chosen: Array<{ player: U21SquadMember; status: ChosenStatus }>;
} {
  const squad = view.squad.map((p) => ({ ...p, available: !p.absence }));
  const recentShare = Object.fromEntries(view.squad.map((p) => [p.id, p.recentShare]));
  const elevenFor = (priority: U21Priority) => previewAutoEleven(squad, view.usualFormation, { ...choice, priority, recentShare });
  const eleven = view.match ? elevenFor(choice.priority) : null;
  const best = new Set(eleven && choice.priority === "chances" ? elevenFor("result").picks.map((p) => p.playerId) : eleven?.picks.map((p) => p.playerId));
  const slots = new Map(eleven?.picks.map((p) => [p.playerId, p.matchPosition]));
  const statusOf = (player: U21SquadMember): ChosenStatus => {
    if (!eleven) return null;
    if (player.absence) return { kind: "out", absence: player.absence };
    const slot = slots.get(player.id);
    return slot ? { kind: "starts", slot, moved: slot !== player.position } : null;
  };
  return {
    formation: eleven?.formation ?? null,
    rows: eleven ? ROWS.map(({ slot, label }) => ({
      label, players: view.squad.filter((p) => slots.get(p.id) === slot).map((player) => ({ player, chance: !best.has(player.id) })),
    })) : [],
    chosen: choice.mustPlay.flatMap((id) => {
      const player = view.squad.find((p) => p.id === id);
      return player ? [{ player, status: statusOf(player) }] : [];
    }),
  };
}

export const ABSENCE_LABEL: Record<U21Absence, string> = {
  injury: "zranění", suspension: "stopka", leave: "volno", excuse: "omluvenka",
};

/** Jeden řádek na zabalenou kartu: co je uložené a kdo z vybraných teď nemůže. */
export function lineupSummary({ formation, mustPlay, priority, squad }: U21LineupView): string {
  const names = mustPlay.flatMap((id) => {
    const player = squad.find((p) => p.id === id);
    if (!player) return [];
    const shared = squad.some((p) => p.id !== id && p.lastName === player.lastName);
    const name = shared ? `${player.firstName} ${player.lastName}` : player.lastName;
    return [player.absence ? `${name} (${ABSENCE_LABEL[player.absence]})` : name];
  });
  const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} a ${names.at(-1)}`;
  return [priority === "chances" && "Šanci dostanou všichni.", formation && `Formace ${formation}.`, list && `Musí hrát ${list}.`].filter(Boolean).join(" ")
    || "Skládá ji hra. Můžeš určit, kdo musí hrát.";
}

/** Přidá, nebo odebere hráče. Brankář může být jen jeden, nový vystřídá toho dřívějšího. */
export function toggleMustPlay(squad: readonly U21SquadMember[], mustPlay: string[], id: string): string[] {
  if (mustPlay.includes(id)) return mustPlay.filter((other) => other !== id);
  const goalkeepers = new Set(squad.filter((p) => p.position === "GK").map((p) => p.id));
  const kept = goalkeepers.has(id) ? mustPlay.filter((other) => !goalkeepers.has(other)) : mustPlay;
  return kept.length >= MAX_MUST_PLAY ? mustPlay : [...kept, id];
}
