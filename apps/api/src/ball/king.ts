/** Král plesu: kdo večer něco předvedl a kdo vyhrál hlasování trenérů. */

import type { SceneEffect, ScenePerson } from "../events/district-event";
import { createRng } from "../generators/rng";
import { seedFromString } from "../lib/seed";

export const KING_CANDIDATES_MAX = 6;
/** Z méně kandidátů se nevolí. */
export const KING_CANDIDATES_MIN = 2;

export interface KingCandidate {
  playerId: string;
  teamId: string;
  name: string;
  /** Čím se večer předvedl (první věta scény). */
  note: string;
  score: number;
}

/** Za samotné vystoupení ve scéně, k tomu velikost následků. */
const SCENE_SCORE = 10;

function firstSentence(text: string): string {
  return (/^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text).slice(0, 160).trim();
}

export function rankCandidates(
  scenes: Array<{ text: string; people: ScenePerson[]; effects: SceneEffect[] }>,
  eligible: Map<string, { teamId: string; name: string }>,
): KingCandidate[] {
  const found = new Map<string, KingCandidate & { best: number }>();
  for (const scene of scenes) {
    for (const person of scene.people) {
      const player = person.kind === "player" ? eligible.get(person.id) : undefined;
      if (!player) continue;
      const points = SCENE_SCORE + scene.effects.filter((e) => e.playerId === person.id).reduce((sum, e) => sum + Math.abs(e.value), 0);
      const known = found.get(person.id);
      if (!known) found.set(person.id, { playerId: person.id, ...player, note: firstSentence(scene.text), score: points, best: points });
      else {
        known.score += points;
        if (points > known.best) { known.best = points; known.note = firstSentence(scene.text); }
      }
    }
  }
  const clubs = new Set<string>();
  return [...found.values()]
    .sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId))
    .filter((c) => !clubs.has(c.teamId) && clubs.add(c.teamId))
    .slice(0, KING_CANDIDATES_MAX)
    .map(({ best: _best, ...candidate }) => candidate);
}

/** `votes` jsou id zvolených hráčů. Shodu rozhodne los podle akce, takže opakovaný běh korunuje téhož. */
export function pickKing(candidates: KingCandidate[], votes: string[], eventId: string): KingCandidate | null {
  if (!candidates.length) return null;
  const count = (c: KingCandidate) => votes.filter((id) => id === c.playerId).length;
  const most = Math.max(...candidates.map(count));
  if (most === 0) return [...candidates].sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId))[0];
  const tied = candidates.filter((c) => count(c) === most).sort((a, b) => a.playerId.localeCompare(b.playerId));
  return tied[createRng(seedFromString(eventId)).int(0, tied.length - 1)];
}
