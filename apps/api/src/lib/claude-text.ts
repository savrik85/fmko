/**
 * SMS hráčů a zaměstnanců přes Claude Sonnet 5.6 (oficiální SDK). Gemini je záloha, viz `generateText`.
 *
 * Rozhodnutí 27. 12. 2026: platí se z kreditů tarifu, nejvýš 50 $ měsíčně (limit workspace Prales).
 * Po vyčerpání Claude vrací 400 a SMS až do konce měsíce píše Gemini. Naslepo na 30 skutečných
 * zadáních měl Sonnet chybu ve 3 a 6 SMS podle hodnotitele, Gemini 3.8 Flash v 8 a 7 a sedmnáctkrát
 * levnější Haiku 5.5 ve 20: pletl si dny i to, kdo co řekl. Proto Haiku ne, i když by stačil na víc zpráv.
 */

import Anthropic from "@anthropic-ai/sdk";
import { cleanDashes } from "./dashes";
import { recordClaudeFailure, recordClaudeUsage } from "./gemini-usage";
import { logger } from "./logger";

export const CLAUDE_TEXT_MODEL = "claude-sonnet-5-6";

/**
 * Do stropu se počítá i přemýšlení (v měření v průměru ~400 tokenů i s odpovědí). Délku SMS
 * hlídá zadání a ořez u volajícího, strop je jen pojistka.
 */
const MIN_OUTPUT_TOKENS = 4096;

/** Nejdelší změřená odpověď trvala 5,4 s. Po limitu píše Gemini. */
export const CLAUDE_TIMEOUT_MS = 12_000;
/** S kratším časem by to většinou nestihl (polovina odpovědí trvá přes 3 s): jde se rovnou na Gemini. */
export const CLAUDE_MIN_MS = 4_000;

export interface ClaudeOpts {
  maxOutputTokens?: number;
  module?: string;
  timeoutMs?: number;
}

/** Text od Claude, nebo null při jakémkoli selhání (volající pak zkusí Gemini). */
export async function callClaude(apiKey: string, prompt: string, opts: ClaudeOpts = {}): Promise<string | null> {
  const mod = opts.module ?? "claude";
  // Bez opakování: druhý pokus dělá Gemini, čas na odpověď hráče je omezený.
  const client = new Anthropic({ apiKey, maxRetries: 0, timeout: opts.timeoutMs ?? CLAUDE_TIMEOUT_MS });
  try {
    // `temperature` se neposílá, Sonnet 5.6 na jinou než výchozí hodnotu vrací 400.
    const message = await client.messages.create({
      model: CLAUDE_TEXT_MODEL,
      max_tokens: Math.max(opts.maxOutputTokens ?? 0, MIN_OUTPUT_TOKENS),
      thinking: { type: "adaptive" },
      output_config: { effort: "low" },
      messages: [{ role: "user", content: prompt }],
    });
    await recordClaudeUsage(CLAUDE_TEXT_MODEL, message.usage);
    if (message.stop_reason !== "end_turn") {
      logger.warn({ module: mod }, `claude nedokončil odpověď (${message.stop_reason}), text zahozen`);
      return null;
    }
    const text = message.content.map((block) => (block.type === "text" ? block.text : "")).join("").trim();
    if (!text) logger.warn({ module: mod }, "claude vrátil prázdnou odpověď");
    // Dlouhé pomlčky pryč hned tady, stejně jako u Gemini (lib/dashes.ts).
    return text ? cleanDashes(text) : null;
  } catch (e) {
    const status = e instanceof Anthropic.APIError ? e.status : undefined;
    const reason = e instanceof Error ? e.message : String(e);
    logger.warn({ module: mod }, `claude http ${status ?? "bez odpovědi"}: ${reason.slice(0, 200)}`);
    await recordClaudeFailure(CLAUDE_TEXT_MODEL, status, reason);
    return null;
  }
}
