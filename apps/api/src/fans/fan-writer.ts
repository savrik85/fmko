/**
 * Dotaz na model pro plachty a chorály, s pojistkou proti výpadku.
 *
 * Denní běh píše celou ligu v jednom běhu fronty a na jednu větu jdou až čtyři dotazy.
 * Kdyby model přestal odpovídat, čekalo by se na každý z nich a běh by Cloudflare utnul
 * dřív, než se zpracuje poslední klub. Po třech mlčeních po sobě se proto dotazy na
 * chvíli vynechají a texty dodá katalog.
 */

import type { AiContext, GenerateOpts } from "../lib/ai-provider";
import { logger } from "../lib/logger";

const CALL_TIMEOUT_MS = 20_000;
const MAX_SILENCES = 3;
const MUTE_MS = 10 * 60_000;

let silences = 0;
let mutedUntil = 0;

/** Pro testy: stav drží modul po celou dobu života isolatu. */
export function resetFanWriter(): void {
  silences = 0;
  mutedUntil = 0;
}

export async function askFanWriter(ctx: AiContext, prompt: string, opts: GenerateOpts, now = Date.now()): Promise<string | null> {
  if (now < mutedUntil) return null;
  const { generateText } = await import("../lib/ai-provider");
  const text = await generateText(ctx, prompt, { ...opts, timeoutMs: CALL_TIMEOUT_MS });
  if (text) {
    silences = 0;
    return text;
  }
  silences++;
  if (silences >= MAX_SILENCES) {
    silences = 0;
    mutedUntil = now + MUTE_MS;
    logger.warn({ module: opts.module ?? "fan-writer" }, `model ${MAX_SILENCES}× po sobě neodpověděl, dalších 10 minut píše katalog`);
  }
  return null;
}
