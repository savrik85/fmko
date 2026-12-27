/**
 * Přepínač poskytovatele AI textů.
 *
 * Důvod vzniku: testing dostal vlastní crony (2026-08-17) a sdílí s produkcí
 * hodnotu `GEMINI_API_KEY`. Bez přepínače by testovací prostředí ujídalo
 * produkční kvótu každý den.
 *
 * Hodnoty:
 *   "gemini"     — výchozí, produkční chování (model `GEMINI_TEXT_MODEL` z news/gemini-helper.ts)
 *   "workers-ai" — Cloudflare Workers AI (etapa B, zatím jen pro testing)
 *   "off"        — negenerovat nic; generátory dostanou prázdný klíč a samy
 *                  se přeskočí (všechny mají `if (!apiKey) return` větev)
 *
 * DEFAULT JE "gemini" — když klíč v KV chybí, chová se všechno přesně jako dosud.
 * Produkce tak zůstává nedotčená, dokud ji někdo výslovně nepřepne.
 */

import { cleanDashes } from "./dashes";
import { logger } from "./logger";

export type AiProvider = "gemini" | "workers-ai" | "off";

export const AI_PROVIDER_KEY = "ai_provider";

/**
 * SMS hráčů a zaměstnanců přes Claude Sonnet (lib/claude-text.ts): "on" zapne, cokoli jiného nechá SMS na Gemini.
 * Zvlášť od `ai_provider`, protože se týká jen SMS. Ten určuje zálohu (na testingu Workers AI) a všechno
 * ostatní: hlasovky, články i čtení fotek. Jeho "off" vypne i Claude.
 */
export const CLAUDE_SMS_KEY = "claude_sms";

export async function readClaudeSms(kv: KVNamespace | undefined): Promise<boolean> {
  if (!kv) return false;
  const raw = await kv.get(CLAUDE_SMS_KEY).catch((e) => {
    logger.warn({ module: "ai-provider" }, "čtení claude_sms z KV selhalo, SMS píše Gemini", e);
    return null;
  });
  return raw === "on";
}

export async function readAiProvider(kv: KVNamespace | undefined): Promise<AiProvider> {
  if (!kv) return "gemini";
  const raw = await kv.get(AI_PROVIDER_KEY).catch((e) => {
    logger.warn({ module: "ai-provider" }, "čtení ai_provider z KV selhalo", e);
    return null;
  });
  if (raw === "workers-ai" || raw === "off") return raw;
  return "gemini";
}

/**
 * Je generování textu vůbec zapnuté?
 *
 * Přepínač `ai_provider` dosud platil jen pro crony a frontu — `applyAiProvider`
 * se volá ve `scheduled` handleru, ne ve `fetch`. Cokoli, co model volá
 * z HTTP požadavku (chat s hráči, kabina), tak jelo i na testingu a ujídalo
 * produkční kvótu. Tahle funkce to dá zkontrolovat i tam.
 */
export async function isAiEnabled(
  env: { CACHE_KV?: KVNamespace; GEMINI_API_KEY?: string },
): Promise<boolean> {
  const provider = await readAiProvider(env.CACHE_KV);
  if (provider === "off") return false;
  if (provider === "gemini" && !env.GEMINI_API_KEY) return false;
  return true;
}

/**
 * Model pro Workers AI.
 *
 * Vybraný 2026-08-17 srovnáním na českém zápasovém promptu:
 *   - llama-4-scout      → správné skloňování ("nad Rapidem Tvrzice"), čistý výstup ✅
 *   - llama-3.3-70b      → chybná shoda ("přidala Petr Kraus"), text zdvojený,
 *                          přilepená meta-poznámka „názvy jsou výmysly" ❌
 *   - mistral-small-3.1  → použitelná čeština, ale rozbitá struktura odstavce
 *   - gpt-oss-120b, glm-5.2, gemma-4 → reasoning modely, celý budget spotřebují
 *                          na vnitřní úvahu a vrátí prázdný obsah ❌
 */
export const WORKERS_AI_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

export interface AiContext {
  provider: AiProvider;
  ai?: Ai;
  geminiApiKey?: string;
  /** Vyplněný jen se zapnutým přepínačem `claude_sms`. */
  claudeApiKey?: string;
  /** Základ AI Gateway; když chybí, jde se na Google přímo. */
  gatewayUrl?: string;
}

export interface GenerateOpts {
  maxTokens?: number;
  temperature?: number;
  /** Vynutit JSON výstup (jen Gemini). */
  json?: boolean;
  /** Gemini safetySettings — plachty kotle bývají provokativní. */
  safetySettings?: unknown[];
  module?: string;
  /** SMS hráčů a zaměstnanců: když je zapnutý Claude, zkusí se první, záloha je `provider`. */
  preferClaude?: boolean;
  /**
   * Časový limit volání. Po něm se vrátí null jako při výpadku modelu. Důležité tam, kde
   * odpověď běží ve `waitUntil` po odeslané odpovědi: worker ji po ~30 s ukončí bez chyby
   * a nic by nevrátilo stav, který volající mezitím nastavil (třeba „píše…“ v telefonu).
   */
  timeoutMs?: number;
}

/** Workers AI binding neumí AbortSignal: po limitu se na výsledek přestane čekat. */
async function withTimeout<T>(work: Promise<T>, ms: number | undefined, onTimeout: () => void): Promise<T | null> {
  if (!ms) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => { onTimeout(); resolve(null); }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Vygeneruje text vybraným poskytovatelem. Vrací čistý text nebo null.
 *
 * Kontrakt je schválně stejný jako u původního `callGemini`, aby se volající
 * místa dala přepojit beze změny jejich chybových větví.
 */
export async function generateText(
  ctx: AiContext,
  prompt: string,
  opts: GenerateOpts = {},
): Promise<string | null> {
  const mod = opts.module ?? "ai";

  if (ctx.provider === "off") return null;

  // ── Claude pro SMS, při jakémkoli selhání pokračuje vybraný poskytovatel níž ──
  let fallbackTimeoutMs = opts.timeoutMs;
  if (opts.preferClaude && ctx.claudeApiKey) {
    const { callClaude, CLAUDE_MIN_MS, CLAUDE_TIMEOUT_MS } = await import("./claude-text");
    const started = Date.now();
    // Nejvýš polovina limitu, ať na zálohu zbude čas. Celé ms, zlomek SDK odmítne.
    const claudeTimeoutMs = Math.min(CLAUDE_TIMEOUT_MS, Math.floor((opts.timeoutMs ?? Number.POSITIVE_INFINITY) / 2));
    if (claudeTimeoutMs >= CLAUDE_MIN_MS) {
      const text = await callClaude(ctx.claudeApiKey, prompt, {
        maxOutputTokens: opts.maxTokens, module: mod, timeoutMs: claudeTimeoutMs,
      });
      if (text) return text;
      logger.warn({ module: mod }, "claude neodpověděl, SMS píše záložní model");
      if (opts.timeoutMs) fallbackTimeoutMs = Math.max(1, opts.timeoutMs - (Date.now() - started));
    }
  }

  if (ctx.provider === "workers-ai") {
    if (!ctx.ai) {
      logger.warn({ module: mod }, "provider=workers-ai, ale binding AI chybí, negeneruji");
      return null;
    }
    const res = await withTimeout((ctx.ai as unknown as {
      run: (model: string, input: unknown) => Promise<{ response?: unknown }>;
    })
      .run(WORKERS_AI_MODEL, {
        messages: [{ role: "user", content: prompt }],
        max_tokens: opts.maxTokens ?? 2048,
        temperature: opts.temperature ?? 0.6,
      })
      .catch((e) => {
        logger.warn({ module: mod }, "workers-ai run selhal", e);
        return null;
      }), fallbackTimeoutMs, () => logger.warn({ module: mod }, `workers-ai neodpověděl do ${fallbackTimeoutMs} ms`));

    // `response` bývá string, ale u promptu, na který model odpoví JSONem,
    // přijde rovnou hotový objekt. Dokud se tu volalo `.trim()` natvrdo,
    // spadlo to na TypeError a volající to viděl jako výpadek modelu: chat
    // s hráči tak na testingu mlčel, protože odpověď hráče se posílá jako
    // JSON, kdežto úvodní zpráva jako prostý text.
    const raw = res?.response;
    const text = typeof raw === "string"
      ? raw.trim()
      : raw != null && typeof raw === "object"
        ? JSON.stringify(raw)
        : "";
    if (!text) logger.warn({ module: mod }, "workers-ai vrátil prázdnou odpověď");
    // Dlouhé pomlčky pryč hned tady, ať se nedostanou do článků ani do SMS (lib/dashes.ts).
    return text ? cleanDashes(text) : null;
  }

  // ── Gemini (default) ──
  if (!ctx.geminiApiKey) return null;
  const { callGemini } = await import("../news/gemini-helper");
  return callGemini(ctx.geminiApiKey, prompt, {
    maxOutputTokens: opts.maxTokens,
    temperature: opts.temperature,
    json: opts.json,
    safetySettings: opts.safetySettings,
    module: mod,
    gatewayUrl: ctx.gatewayUrl,
    timeoutMs: fallbackTimeoutMs,
  });
}

/** Sestaví kontext z env — jedno místo, ať to volající neskládají ručně. */
export async function aiContextFromEnv(env: {
  CACHE_KV?: KVNamespace;
  GEMINI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  AI?: Ai;
  AI_GATEWAY_URL?: string;
}): Promise<AiContext> {
  const [provider, claudeSms] = await Promise.all([
    readAiProvider(env.CACHE_KV),
    env.ANTHROPIC_API_KEY ? readClaudeSms(env.CACHE_KV) : false,
  ]);
  return {
    provider,
    ai: env.AI,
    geminiApiKey: env.GEMINI_API_KEY,
    claudeApiKey: claudeSms ? env.ANTHROPIC_API_KEY : undefined,
    gatewayUrl: env.AI_GATEWAY_URL,
  };
}

/**
 * Vrátí kopii env upravenou podle přepínače.
 *
 * Pro "off" vyprázdní GEMINI_API_KEY — generátory pak spadnou do své existující
 * skip větve. Tím se nemusí sahat do dvanácti generátorů, což je přesně to,
 * co u produkčně běžícího kódu nechceme dělat kvůli testovacímu prostředí.
 */
export async function applyAiProvider<T extends { CACHE_KV?: KVNamespace; GEMINI_API_KEY?: string }>(
  env: T,
): Promise<{ env: T; provider: AiProvider }> {
  const provider = await readAiProvider(env.CACHE_KV);
  if (provider === "off") {
    return { env: { ...env, GEMINI_API_KEY: "" }, provider };
  }
  return { env, provider };
}
