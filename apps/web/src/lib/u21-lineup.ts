/**
 * Přání trenéra k sestavě U21 na webu. Jedenáctku počítá stejná funkce, podle které ji
 * před zápasem skládá hra (packages/shared/src/auto-lineup.ts), takže karta ukáže výsledek ještě před uložením.
 */

import { MAX_MUST_PLAY, previewAutoEleven, type LineupSlot } from "@okresni-masina/shared";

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
}

export interface U21LineupChoice {
  /** null = formaci vybere hra podle hráčů. */
  formation: string | null;
  mustPlay: string[];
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

/** Formace a osud vybraných v příštím zápase. Bez zápasu v rozpisu nic netvrdí. */
export function lineupOutlook(view: U21LineupView, choice: U21LineupChoice): {
  formation: string | null;
  chosen: Array<{ player: U21SquadMember; status: ChosenStatus }>;
} {
  const eleven = view.match
    ? previewAutoEleven(view.squad.map((p) => ({ ...p, available: !p.absence })), view.usualFormation, choice)
    : null;
  const slots = new Map(eleven?.picks.map((p) => [p.playerId, p.matchPosition]));
  const statusOf = (player: U21SquadMember): ChosenStatus => {
    if (!eleven) return null;
    if (player.absence) return { kind: "out", absence: player.absence };
    const slot = slots.get(player.id);
    return slot ? { kind: "starts", slot, moved: slot !== player.position } : null;
  };
  return {
    formation: eleven?.formation ?? null,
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
export function lineupSummary({ formation, mustPlay, squad }: U21LineupView): string {
  const names = mustPlay.flatMap((id) => {
    const player = squad.find((p) => p.id === id);
    if (!player) return [];
    const shared = squad.some((p) => p.id !== id && p.lastName === player.lastName);
    const name = shared ? `${player.firstName} ${player.lastName}` : player.lastName;
    return [player.absence ? `${name} (${ABSENCE_LABEL[player.absence]})` : name];
  });
  const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} a ${names.at(-1)}`;
  return [formation && `Formace ${formation}.`, list && `Musí hrát ${list}.`].filter(Boolean).join(" ")
    || "Skládá ji hra. Můžeš určit, kdo musí hrát.";
}

/** Přidá, nebo odebere hráče. Brankář může být jen jeden, nový vystřídá toho dřívějšího. */
export function toggleMustPlay(squad: readonly U21SquadMember[], mustPlay: string[], id: string): string[] {
  if (mustPlay.includes(id)) return mustPlay.filter((other) => other !== id);
  const goalkeepers = new Set(squad.filter((p) => p.position === "GK").map((p) => p.id));
  const kept = goalkeepers.has(id) ? mustPlay.filter((other) => !goalkeepers.has(other)) : mustPlay;
  return kept.length >= MAX_MUST_PLAY ? mustPlay : [...kept, id];
}
