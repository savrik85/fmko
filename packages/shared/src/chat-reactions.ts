/** Smajlíci, kterými jde reagovat na zprávu ve společném chatu. Server jiné nepřijme. */
export const CHAT_REACTIONS = ["👍", "😂", "❤️", "😮", "😢", "👎"] as const;

export type ChatReaction = (typeof CHAT_REACTIONS)[number];

export function isChatReaction(value: unknown): value is ChatReaction {
  return typeof value === "string" && (CHAT_REACTIONS as readonly string[]).includes(value);
}

/** Jeden smajlík pod zprávou a kdo ho dal, od prvního k poslednímu. */
export interface ChatReactionGroup {
  emoji: ChatReaction;
  teams: Array<{ id: string; name: string | null; managerName: string | null }>;
}
