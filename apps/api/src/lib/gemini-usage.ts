/**
 * Spotřeba Gemini v korunách a hlídání kreditu.
 *
 * Google zůstatek předplaceného kreditu strojově nedává (je vidět jen v AI Studiu, Billing),
 * a když dojde, každé volání vrátí 402. 21. 12. 2026 se tak ~6 hodin negenerovalo nic
 * a hráči neodpovídali na SMS, než si toho někdo všiml. Proto:
 *
 *  - každé volání jde přes `geminiFetch`, které z odpovědi (`usageMetadata`) sečte tokeny
 *    do `gemini_usage_daily` a admin je vidí po dnech v korunách,
 *  - při 402 dostanou admini hned oznámení s pushem (nejvýš jednou za CREDIT_ALERT_EVERY_S),
 *  - hlídač provozu hlásí došlý kredit, dokud po chybě nepřijde úspěšné volání.
 *
 * Kam zapisovat, se nastaví jednou na vstupu workeru (`configureGeminiUsage`), stejně jako
 * AI Gateway v news/gemini-helper.ts: volající dostávají jen API klíč, ne env.
 * Bez nastavení (testy, skripty) se jen volá Gemini a nic se nezapisuje.
 */

import type { Bindings } from "../index";
import { logger } from "./logger";

const M = "gemini-usage";

/** Ceník Google (Paid tier, Standard) v USD za milion tokenů, od data (pražský den). */
interface Price {
  from: string;
  inputUsd: number;
  /** Výstup včetně přemýšlení, u hlasového modelu zvuk. */
  outputUsd: number;
}

/**
 * Podle aistudio.google.com/docs/pricing (přečteno 21. 12. 2026). Od 1. 1. 2027 Google
 * ceny obou modelů zdvojnásobí. Nový model bez ceníku se počítá v tokenech, Kč chybí.
 */
export const GEMINI_PRICES: Record<string, Price[]> = {
  "gemini-3.8-flash": [
    { from: "2026-01-01", inputUsd: 0.75, outputUsd: 3.75 },
    { from: "2027-01-01", inputUsd: 1.5, outputUsd: 7.5 },
  ],
  "gemini-3.8-flash-tts": [
    { from: "2026-01-01", inputUsd: 0.5, outputUsd: 9 },
    { from: "2027-01-01", inputUsd: 1, outputUsd: 18 },
  ],
  // platform.claude.com (27. 12. 2026). Platí se z kreditů tarifu.
  "claude-sonnet-5-6": [
    { from: "2026-01-01", inputUsd: 2, outputUsd: 10 },
  ],
};

/** Jak model v adminu pojmenovat: k čemu ho hra používá. */
export const GEMINI_MODEL_LABELS: Record<string, string> = {
  "gemini-3.8-flash": "texty",
  "gemini-3.8-flash-tts": "hlasovky",
  "claude-sonnet-5-6": "SMS hráčů a zaměstnanců",
};

/** Claude má v tabulce vlastní řádky, ale jiný účet: jeho chyby ani úspěchy neříkají nic o kreditu Gemini. */
const isClaude = (model: string) => model.startsWith("claude-");

/** Kurz ČNB 21. 12. 2026 (22,875 Kč). Kredit se platí v korunách, odhad stačí. */
export const USD_CZK = 22.9;

/** Oznámení o došlém kreditu nejvýš jednou za 6 hodin, i když chyby chodí dál. */
const CREDIT_ALERT_EVERY_S = 6 * 3600;
const CREDIT_ALERT_KEY = "gemini_credit_alert_sent";

/** Claude: hra jede dál přes Gemini, stačí připomenout jednou za den. */
const CLAUDE_ALERT_EVERY_S = 24 * 3600;
const CLAUDE_ALERT_KEY = "claude_alert_sent";

/** Den v pražském čase (YYYY-MM-DD). */
export function pragueDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Cena modelu platná v daný den, null pro model bez ceníku. */
export function priceFor(model: string, day: string): Price | null {
  const steps = GEMINI_PRICES[model];
  if (!steps) return null;
  let current: Price | null = null;
  for (const step of steps) if (step.from <= day) current = step;
  return current;
}

/** Koruny za tokeny jednoho dne, null pro model bez ceníku. */
export function costCzk(model: string, day: string, inputTokens: number, outputTokens: number): number | null {
  const price = priceFor(model, day);
  if (!price) return null;
  return ((inputTokens * price.inputUsd + outputTokens * price.outputUsd) / 1_000_000) * USD_CZK;
}

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  toolUsePromptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
}

/** Účtované tokeny z odpovědi: přemýšlení se platí jako výstup. */
export function billedTokens(usage: GeminiUsageMetadata | undefined): { input: number; output: number } {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    input: n(usage?.promptTokenCount) + n(usage?.toolUsePromptTokenCount),
    output: n(usage?.candidatesTokenCount) + n(usage?.thoughtsTokenCount),
  };
}

let sink: Bindings | null = null;

/** Nastaví, kam se spotřeba zapisuje. Volá se na vstupu workeru (fetch, cron, fronta). */
export function configureGeminiUsage(env: Bindings | undefined): void {
  sink = env?.DB ? env : null;
}

interface UsageDelta {
  calls?: number;
  input?: number;
  output?: number;
  failed?: number;
  creditErrors?: number;
  okAt?: string;
  creditErrorAt?: string;
}

async function addUsage(db: D1Database, day: string, model: string, d: UsageDelta): Promise<void> {
  await db.prepare(
    `INSERT INTO gemini_usage_daily
       (day, model, calls, input_tokens, output_tokens, failed_calls, credit_errors, last_ok_at, last_credit_error_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (day, model) DO UPDATE SET
       calls = calls + excluded.calls,
       input_tokens = input_tokens + excluded.input_tokens,
       output_tokens = output_tokens + excluded.output_tokens,
       failed_calls = failed_calls + excluded.failed_calls,
       credit_errors = credit_errors + excluded.credit_errors,
       last_ok_at = COALESCE(excluded.last_ok_at, last_ok_at),
       last_credit_error_at = COALESCE(excluded.last_credit_error_at, last_credit_error_at)`,
  ).bind(
    day, model, d.calls ?? 0, d.input ?? 0, d.output ?? 0, d.failed ?? 0, d.creditErrors ?? 0,
    d.okAt ?? null, d.creditErrorAt ?? null,
  ).run();
}

/** Admini dostanou hned oznámení s pushem, nejvýš jednou za CREDIT_ALERT_EVERY_S. */
async function alertCreditDepleted(env: Bindings): Promise<void> {
  if (await env.CACHE_KV.get(CREDIT_ALERT_KEY)) return;
  await env.CACHE_KV.put(CREDIT_ALERT_KEY, new Date().toISOString(), { expirationTtl: CREDIT_ALERT_EVERY_S });
  const { notifyAdmins } = await import("./notify-admins");
  await notifyAdmins(
    env,
    "💸 Gemini: došel kredit",
    "Hráči neodpovídají na SMS a hra negeneruje texty. Dobij kredit v AI Studiu (projekt Prales). Zaplacené SMS hráči dopíšou, až kredit naskočí.",
    "/admin",
  );
  logger.warn({ module: M }, "Gemini vrací 402, adminům odešlo oznámení o došlém kreditu");
}

/** Zapíše spotřebu z jedné odpovědi Gemini. Nikdy nevyhodí: měření nesmí shodit generování. */
export async function recordGeminiResponse(res: Response, model: string, now = new Date()): Promise<void> {
  const env = sink;
  if (!env) return;
  const day = pragueDay(now);
  try {
    if (res.ok) {
      const json = await res.clone().json() as { usageMetadata?: GeminiUsageMetadata } | null;
      const { input, output } = billedTokens(json?.usageMetadata);
      await addUsage(env.DB, day, model, { calls: 1, input, output, okAt: now.toISOString() });
      return;
    }
    if (res.status === 402) {
      await addUsage(env.DB, day, model, { creditErrors: 1, creditErrorAt: now.toISOString() });
      await alertCreditDepleted(env);
      return;
    }
    await addUsage(env.DB, day, model, { failed: 1 });
  } catch (e) {
    logger.warn({ module: M }, `záznam spotřeby Gemini (${model}, HTTP ${res.status})`, e);
  }
}

/** Zapíše spotřebu jedné odpovědi Claude. Nikdy nevyhodí. */
export async function recordClaudeUsage(
  model: string, usage: { input_tokens: number; output_tokens: number }, now = new Date(),
): Promise<void> {
  if (!sink) return;
  await addUsage(sink.DB, pragueDay(now), model, {
    calls: 1, input: usage.input_tokens, output: usage.output_tokens, okAt: now.toISOString(),
  }).catch((e) => logger.warn({ module: M }, `záznam spotřeby Claude (${model})`, e));
}

/** Došlé kredity i vyčerpaný limit workspace vrací Claude jako 400, liší se jen textem. */
const CLAUDE_OUT_OF_CREDIT = /credit balance is too low|API usage limits/i;

/**
 * Zapíše neúspěšné volání Claude. Když došly kredity nebo klíč přestal platit, dá vědět
 * adminům: SMS jedou dál přes placené Gemini a jinak by si toho nikdo nevšiml. Nikdy nevyhodí.
 */
export async function recordClaudeFailure(
  model: string, status: number | undefined, reason: string, now = new Date(),
): Promise<void> {
  const env = sink;
  if (!env) return;
  const outOfCredit = CLAUDE_OUT_OF_CREDIT.test(reason);
  try {
    await addUsage(env.DB, pragueDay(now), model, outOfCredit
      ? { creditErrors: 1, creditErrorAt: now.toISOString() }
      : { failed: 1 });
    if (!outOfCredit && status !== 401 && status !== 403) return;
    // Vyčerpaný strop trvá do konce měsíce (počítá se v UTC), stačí ho ohlásit jednou. Neplatný klíč se připomíná denně.
    const alertKey = outOfCredit ? `claude_limit_alert:${now.toISOString().slice(0, 7)}` : CLAUDE_ALERT_KEY;
    if (await env.CACHE_KV.get(alertKey)) return;
    await env.CACHE_KV.put(alertKey, now.toISOString(), { expirationTtl: outOfCredit ? 32 * 24 * 3600 : CLAUDE_ALERT_EVERY_S });
    const { notifyAdmins } = await import("./notify-admins");
    await notifyAdmins(
      env,
      outOfCredit ? "💸 Claude: vyčerpaný měsíční strop" : "🔑 Claude: klíč neplatí",
      `SMS hráčů a zaměstnanců teď píše záložní Gemini. ${outOfCredit
        ? "Strop se obnovuje prvního v měsíci, stav je v Claude Console, workspace Prales."
        : "Zkontroluj klíč v Claude Console, workspace Prales."}`,
      "/admin",
    );
  } catch (e) {
    logger.warn({ module: M }, `záznam chyby Claude (${model}, HTTP ${status ?? "?"})`, e);
  }
}

/** `fetch` na Gemini, který odpověď započítá do spotřeby. Chyby sítě jdou volajícímu jako dřív. */
export async function geminiFetch(model: string, url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  await recordGeminiResponse(res, model);
  return res;
}

/** Kredit je pryč: poslední 402 je novější než poslední úspěšné volání. */
export async function geminiCreditOut(db: D1Database): Promise<{ since: string } | null> {
  const row = await db.prepare(
    `SELECT MAX(last_credit_error_at) AS err, MAX(last_ok_at) AS ok
       FROM gemini_usage_daily WHERE day >= ? AND model NOT LIKE 'claude-%'`,
  ).bind(pragueDay(new Date(Date.now() - 3 * 86_400_000))).first<{ err: string | null; ok: string | null }>();
  if (!row?.err) return null;
  if (row.ok && row.ok > row.err) return null;
  return { since: row.err };
}

export interface GeminiUsageDay {
  day: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Null, když v ten den běžel model bez ceníku. */
  czk: number | null;
  failedCalls: number;
  creditErrors: number;
  /** SMS přes Claude, v součtech výš nejsou (jiný účet). */
  claudeCalls: number;
  claudeCzk: number;
  /** Volání Claude, za která musel zaskočit Gemini. */
  claudeErrors: number;
}

export interface GeminiUsageReport {
  usdCzk: number;
  /** Od nejnovějšího, dny bez volání chybí. */
  days: GeminiUsageDay[];
  creditOutSince: string | null;
  lastOkAt: string | null;
  /** Nejbližší změna ceníku do 31 dní (Google 1. 1. 2027 zdražuje). `factor`: nová cena výstupu ku dnešní. */
  priceChange: {
    from: string;
    models: Array<{ model: string; label: string; inputUsd: number; outputUsd: number; factor: number | null }>;
  } | null;
}

/** Přehled pro admin: spotřeba po dnech za posledních `days` dní. */
export async function loadGeminiUsage(db: D1Database, days: number, now = new Date()): Promise<GeminiUsageReport> {
  const fromDay = pragueDay(new Date(now.getTime() - (days - 1) * 86_400_000));
  const rows = await db.prepare(
    `SELECT day, model, calls, input_tokens, output_tokens, failed_calls, credit_errors, last_ok_at
       FROM gemini_usage_daily WHERE day >= ? ORDER BY day DESC`,
  ).bind(fromDay).all<{
    day: string; model: string; calls: number; input_tokens: number; output_tokens: number;
    failed_calls: number; credit_errors: number; last_ok_at: string | null;
  }>();

  const byDay = new Map<string, GeminiUsageDay>();
  let lastOkAt: string | null = null;
  for (const r of rows.results) {
    const d = byDay.get(r.day) ?? { day: r.day, calls: 0, inputTokens: 0, outputTokens: 0, czk: 0, failedCalls: 0, creditErrors: 0, claudeCalls: 0, claudeCzk: 0, claudeErrors: 0 };
    byDay.set(r.day, d);
    const czk = costCzk(r.model, r.day, r.input_tokens, r.output_tokens);
    if (isClaude(r.model)) {
      d.claudeCalls += r.calls;
      d.claudeCzk += czk ?? 0;
      d.claudeErrors += r.failed_calls + r.credit_errors;
      continue;
    }
    d.calls += r.calls;
    d.inputTokens += r.input_tokens;
    d.outputTokens += r.output_tokens;
    d.czk = d.czk === null || czk === null ? null : d.czk + czk;
    d.failedCalls += r.failed_calls;
    d.creditErrors += r.credit_errors;
    if (r.last_ok_at && (!lastOkAt || r.last_ok_at > lastOkAt)) lastOkAt = r.last_ok_at;
  }

  const today = pragueDay(now);
  const horizon = pragueDay(new Date(now.getTime() + 31 * 86_400_000));
  const upcoming = Object.entries(GEMINI_PRICES)
    .flatMap(([model, steps]) => steps.filter((s) => s.from > today && s.from <= horizon).map((s) => ({ model, ...s })))
    .sort((a, b) => a.from.localeCompare(b.from));
  const nextFrom = upcoming[0]?.from;

  const creditOut = await geminiCreditOut(db);
  return {
    usdCzk: USD_CZK,
    days: [...byDay.values()],
    creditOutSince: creditOut?.since ?? null,
    lastOkAt,
    priceChange: nextFrom
      ? {
        from: nextFrom,
        models: upcoming.filter((u) => u.from === nextFrom).map(({ model, inputUsd, outputUsd }) => {
          const current = priceFor(model, today);
          return {
            model, label: GEMINI_MODEL_LABELS[model] ?? model, inputUsd, outputUsd,
            factor: current ? Math.round((outputUsd / current.outputUsd) * 10) / 10 : null,
          };
        }),
      }
      : null,
  };
}
