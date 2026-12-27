/**
 * Výzva k zapnutí upozornění na Přehledu (web: components/push/push-prompt.tsx).
 *
 * Komu se ukáže, ví databáze podle účtu, ne prohlížeč: odklepnutí na mobilu tak platí
 * i na tabletu. Výzva skončí napořád, když ji hráč odklepne, když si upozornění kdekoli zapne,
 * nebo když na ni nereaguje MAX_SHOWN_DAYS různých dní. Zapnout je pak jde v Nastavení.
 */

export const MAX_SHOWN_DAYS = 3;

export const PUSH_PROMPT_ANSWERS = ["dismissed", "enabled"] as const;
export type PushPromptAnswer = (typeof PUSH_PROMPT_ANSWERS)[number];

export function isPushPromptAnswer(value: unknown): value is PushPromptAnswer {
  return PUSH_PROMPT_ANSWERS.some((answer) => answer === value);
}

/** Uloží, že hráč na výzvu odpověděl. Platí první odpověď, další už nic nemění. */
export async function answerPushPrompt(db: D1Database, userId: string, answer: PushPromptAnswer, now: Date): Promise<void> {
  await db.prepare(
    `INSERT INTO push_prompts (user_id, answer, answered_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (user_id) DO UPDATE SET answer = excluded.answer, answered_at = excluded.answered_at
      WHERE push_prompts.answer IS NULL`,
  ).bind(userId, answer, now.toISOString()).run();
}

/**
 * Má se výzva hráči teď ukázat? Zobrazení se rovnou započítá, víc zobrazení za den je jeden den.
 * Kdo má u svého klubu uložený odběr z jiného zařízení, ten o upozorněních ví a výzvu nedostane.
 */
export async function claimPushPrompt(db: D1Database, userId: string, day: string): Promise<boolean> {
  const claimed = await db.prepare(
    `INSERT INTO push_prompts (user_id, shown_days, last_shown_day)
     SELECT ?1, 1, ?2
      WHERE NOT EXISTS (
        SELECT 1 FROM push_subscriptions s JOIN teams t ON t.id = s.team_id WHERE t.user_id = ?1)
     ON CONFLICT (user_id) DO UPDATE SET
       shown_days = push_prompts.shown_days + (push_prompts.last_shown_day IS NOT excluded.last_shown_day),
       last_shown_day = excluded.last_shown_day
      WHERE push_prompts.answer IS NULL
        AND (push_prompts.shown_days < ?3 OR push_prompts.last_shown_day = excluded.last_shown_day)`,
  ).bind(userId, day, MAX_SHOWN_DAYS).run();
  return claimed.meta.changes > 0;
}
