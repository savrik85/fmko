import type { ChatReaction, ChatReactionGroup } from "@okresni-masina/shared";

/** Čím klub na zprávu reagoval, null = ničím. */
export function ownReaction(groups: ChatReactionGroup[] | undefined, teamId: string | null): ChatReaction | null {
  return groups?.find((g) => g.teams.some((t) => t.id === teamId))?.emoji ?? null;
}

/** Reakce po klepnutí, než odpoví server: vlastní stará zmizí, nová se přidá na konec. */
export function withOwnReaction(groups: ChatReactionGroup[], teamId: string, emoji: ChatReaction | null): ChatReactionGroup[] {
  const others = groups
    .map((g) => ({ ...g, teams: g.teams.filter((t) => t.id !== teamId) }))
    .filter((g) => g.teams.length > 0 || g.emoji === emoji);
  if (emoji === null) return others;
  const own = { id: teamId, name: null, managerName: null };
  if (!others.some((g) => g.emoji === emoji)) return [...others, { emoji, teams: [own] }];
  return others.map((g) => (g.emoji === emoji ? { ...g, teams: [...g.teams, own] } : g));
}

/** Jsou pod zprávou pořád tytéž reakce? Pravidelné načítání chatu jinak nic nepřekresluje. */
export function sameReactions(a: ChatReactionGroup[] | undefined, b: ChatReactionGroup[] | undefined): boolean {
  const key = (groups: ChatReactionGroup[] = []) => groups.map((g) => `${g.emoji}:${g.teams.map((t) => t.id).join(",")}`).join("|");
  return key(a) === key(b);
}
