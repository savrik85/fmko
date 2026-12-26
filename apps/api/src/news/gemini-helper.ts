/**
 * Sdílený helper pro volání Gemini (model `GEMINI_TEXT_MODEL`).
 * Vrací čistý text (thinking parts odfiltrovány) nebo null při chybě.
 *
 * ── AI Gateway ──────────────────────────────────────────────────────────────
 * Když je nastavená proměnná `AI_GATEWAY_URL`, jde volání přes Cloudflare
 * AI Gateway místo přímo na Google. Dá to přehled o počtu requestů a tokenů
 * per prostředí, cachování, rate limiting a analytiku — Gemini je jediná externí
 * placená závislost projektu a dosud o ní nebylo vidět vůbec nic.
 *
 * Bez té proměnné se volá přímo, tedy přesně jako dosud. Produkce se tím pádem
 * nezmění, dokud se proměnná výslovně nenastaví.
 */

import { cleanDashes } from "../lib/dashes";
import { geminiFetch } from "../lib/gemini-usage";
import { logger } from "../lib/logger";

const GEMINI_HOST = "https://generativelanguage.googleapis.com";
/**
 * Model pro všechny texty. Gemini 2.5 Flash Google novým účtům už nedává
 * („no longer available to new users“), proto od přechodu na nový klíč
 * 2026-10-24 běží 3.8 Flash.
 *
 * Pozor: 3.8 přemýšlí vždycky, viz GEMINI_THINKING, a přemýšlení se počítá do
 * `maxOutputTokens`. Viz GEMINI_MIN_OUTPUT_TOKENS a geminiResponseText.
 */
export const GEMINI_TEXT_MODEL = "gemini-3.8-flash";

/**
 * Nejmenší přemýšlení, jaké 3.8 Flash umí. Úplně vypnout nejde: zná jen `low`, `medium`
 * (výchozí) a `high`, `minimal` vrací chybu a starší `thinkingBudget: 0` bere jen u jednoduchých
 * zadání (aistudio.google.com/docs/thinking, přečteno 26. 12. 2026). Přemýšlení se platí jako výstup.
 */
export const GEMINI_THINKING = { thinkingLevel: "low" } as const;
const GEMINI_PATH = `/v1beta/models/${GEMINI_TEXT_MODEL}:generateContent`;

/**
 * Nejnižší strop výstupu, který se modelu pošle. Do stropu se počítá i přemýšlení, které
 * u 3.8 vypnout nejde: se stropem 200 tokenů model myslel ~110 až ~190 tokenů
 * a na SMS zbylo pár slov („Trenére, to“, „Čau tren“, prod 24. 10. až 2. 12.). Délku textu
 * proto hlídá zadání (počet znaků, vět) a ořez u volajícího, strop je jen pojistka proti
 * nekonečné odpovědi.
 */
export const GEMINI_MIN_OUTPUT_TOKENS = 2048;

/** Strop výstupu pro volání Gemini: požadovaný, ale nikdy pod GEMINI_MIN_OUTPUT_TOKENS. */
export function geminiOutputTokens(requested?: number): number {
  return Math.max(requested ?? GEMINI_MIN_OUTPUT_TOKENS, GEMINI_MIN_OUTPUT_TOKENS);
}

/** Tvar odpovědi `generateContent`, který čteme. */
export interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  usageMetadata?: { thoughtsTokenCount?: number; candidatesTokenCount?: number };
}

/**
 * Text z odpovědi Gemini (bez částí s přemýšlením), nebo null.
 *
 * Null i tehdy, když model neskončil sám (`finishReason` jiný než STOP: MAX_TOKENS,
 * SAFETY, RECITATION…). Text je pak useknutý a dřív odcházel jako hotový: hráči posílali
 * SMS useknuté uprostřed slova a chorály končily po pár slovech. Volající null bere jako
 * „model nevrátil odpověď“ a jde svou chybovou větví (zkusit znovu, nebo nic neposlat).
 */
export function geminiResponseText(json: GeminiResponse | null | undefined, mod: string): string | null {
  const candidate = json?.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  const reason = candidate?.finishReason;
  if (reason && reason !== "STOP") {
    const usage = json?.usageMetadata;
    logger.warn(
      { module: mod },
      `gemini nedokončil odpověď (${reason}), useknutý text zahozen: přemýšlení ${usage?.thoughtsTokenCount ?? "?"} tokenů, text ${usage?.candidatesTokenCount ?? "?"} tokenů, „${text.slice(0, 60)}“`,
    );
    return null;
  }
  return text || null;
}

/**
 * Výchozí časový limit volání Gemini. Bez limitu čekal fetch, dokud model neodpověděl,
 * a volání na konci kola (rozhovory, souhrn) tak mohlo vyčerpat čas celé invokace.
 */
export const DEFAULT_GEMINI_TIMEOUT_MS = 60_000;

export interface GeminiOpts {
  maxOutputTokens?: number;
  temperature?: number;
  /** Vynutit JSON výstup (responseMimeType: application/json). */
  json?: boolean;
  /** Volnější filtry — texty plachet kotle bývají provokativní a model by odpověď utnul. */
  safetySettings?: unknown[];
  module?: string;
  /**
   * Základ AI Gateway, např.
   * `https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/google-ai-studio`.
   * Když chybí, volá se Google přímo.
   */
  gatewayUrl?: string;
  /** Časový limit volání; výchozí je DEFAULT_GEMINI_TIMEOUT_MS. */
  timeoutMs?: number;
}

/**
 * Základ gateway nastavený jednou na vstupu workeru (fetch / scheduled / queue).
 *
 * Alternativou by bylo protáhnout URL parametrem přes všechny volající funkce,
 * jenže ty dostávají jen `apiKey` a řetěz sahá hluboko. Modulová proměnná drží
 * po dobu života isolatu a jeden worker má vždy jedno prostředí, takže se nemají
 * jak pomíchat.
 */
let defaultGatewayUrl: string | undefined;

export function configureAiGateway(url?: string): void {
  defaultGatewayUrl = url || undefined;
}

/**
 * Sestaví cíl volání. Přes gateway se klíč posílá hlavičkou `x-goog-api-key`,
 * napřímo jako query parametr `?key=` — Google podporuje obojí, ale gateway
 * query parametr nepropaguje.
 */
function buildTarget(apiKey: string, gatewayUrl?: string): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (gatewayUrl) {
    return { url: `${gatewayUrl.replace(/\/+$/, "")}${GEMINI_PATH}`, headers: { ...headers, "x-goog-api-key": apiKey } };
  }
  return { url: `${GEMINI_HOST}${GEMINI_PATH}?key=${apiKey}`, headers };
}

export async function callGemini(apiKey: string, prompt: string, opts: GeminiOpts = {}): Promise<string | null> {
  const mod = opts.module ?? "gemini";
  const { url, headers } = buildTarget(apiKey, opts.gatewayUrl ?? defaultGatewayUrl);

  const res = await geminiFetch(GEMINI_TEXT_MODEL, url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: geminiOutputTokens(opts.maxOutputTokens),
        temperature: opts.temperature ?? 0.6,
        thinkingConfig: GEMINI_THINKING,
        ...(opts.json ? { responseMimeType: "application/json" } : {}),
      },
      ...(opts.safetySettings ? { safetySettings: opts.safetySettings } : {}),
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS),
  }).catch((e) => { logger.warn({ module: mod }, "gemini fetch failed", e); return null; });

  if (!res || !res.ok) {
    const errBody = res ? await res.text().catch((e) => { logger.warn({ module: mod }, "tělo chybové odpovědi Gemini", e); return ""; }) : "";
    logger.warn({ module: mod }, `gemini http ${res?.status ?? "no-response"}: ${errBody.slice(0, 200)}`);
    return null;
  }

  const json = await res.json().catch((e) => { logger.warn({ module: mod }, "gemini response parse", e); return null; }) as
    | GeminiResponse
    | null;
  if (!json) return null;

  const text = geminiResponseText(json, mod);
  // Dlouhé pomlčky pryč hned tady, ať se nedostanou do článků ani do SMS (lib/dashes.ts).
  return text ? cleanDashes(text) : null;
}
