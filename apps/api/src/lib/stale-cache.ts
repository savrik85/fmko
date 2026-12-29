/**
 * Odpověď uložená v KV i s časem výpočtu, aby šla při potížích ukázat poslední známá verze.
 *
 * 28. 12. 2026 v 18:10 přišlo na úvodní stránku přes 300 požadavků za minutu (roboti Facebooku
 * po spuštění reklamy). Seznam okresů se počítal pro každého znovu, D1 asi na 15 vteřin hlásila
 * „DB is overloaded“ a úvodní stránka i registrace vracely chybu.
 *
 * - do `freshForMs` se vrací uložená verze, databáze se neptá,
 * - do `backgroundForMs` se vrátí uložená verze hned a nová se spočítá na pozadí,
 * - starší se počítá znovu a čeká se na ni; když výpočet selže, vrátí se poslední známá verze.
 *
 * Výpočet, který si chybu části dat nahradil náhradní hodnotou, to ohlásí přes `markIncomplete`.
 * Neúplná verze se neukládá a přednost má poslední úplná.
 *
 * Jen pro veřejná data stejná pro všechny. KV čte z místní kopie až minutu, po smazání klíče
 * proto může vzdálený návštěvník starou verzi chvíli ještě vidět.
 */

import { logger } from "./logger";

const M = "stale-cache";

/** Jak dlouho v KV drží poslední známá verze. */
const KEEP_S = 24 * 60 * 60;
/** Jeden běžící Worker nespustí nový výpočet téhož klíče častěji. */
const REFRESH_GAP_MS = 10_000;

interface StoredAnswer<T> {
  /** Čas výpočtu (ms). */
  at: number;
  data: T;
}

export interface LoadProgress {
  /** Část dat se nenačetla a výsledek ji má jen odhadnutou. */
  markIncomplete(): void;
}

export interface ReadThroughOptions<T> {
  kv: KVNamespace;
  key: string;
  freshForMs: number;
  backgroundForMs: number;
  load: (progress: LoadProgress) => Promise<T>;
  /** Nechá práci doběhnout po odeslání odpovědi. Bez něj se na nový výpočet čeká. */
  waitUntil?: (task: Promise<unknown>) => void;
  now?: () => number;
}

/** Kdy tenhle Worker naposled začal počítat který klíč. */
const refreshStartedAt = new Map<string, number>();

/** Jen pro testy. */
export function forgetRefreshes(): void {
  refreshStartedAt.clear();
}

export async function readThroughCache<T>(options: ReadThroughOptions<T>): Promise<T> {
  const { kv, key, freshForMs, backgroundForMs, load, waitUntil } = options;
  const now = options.now ?? Date.now;
  const stored = await kv.get<StoredAnswer<T>>(key, "json")
    .catch((e) => { logger.warn({ module: M }, `čtení ${key}`, e); return null; });
  const age = stored ? now() - stored.at : Infinity;
  if (stored && age < freshForMs) return stored.data;

  const refresh = async (): Promise<T> => {
    refreshStartedAt.set(key, now());
    let complete = true;
    const data = await load({ markIncomplete: () => { complete = false; } });
    if (!complete) {
      logger.warn({ module: M }, `${key}: výsledek je neúplný, neukládá se`);
      return stored ? stored.data : data;
    }
    await kv.put(key, JSON.stringify({ at: now(), data } satisfies StoredAnswer<T>), { expirationTtl: KEEP_S })
      .catch((e) => logger.warn({ module: M }, `zápis ${key}`, e));
    return data;
  };
  if (!stored) return refresh();

  // Vlna návštěv: novou verzi už někdo počítá, ostatní dostanou tu uloženou.
  if (now() - (refreshStartedAt.get(key) ?? -Infinity) < REFRESH_GAP_MS) return stored.data;

  const refreshOrKeep = () => refresh().catch((e) => {
    logger.warn({ module: M }, `${key}: nový výpočet selhal, zůstává verze stará ${Math.round(age / 1000)} s`, e);
    return stored.data;
  });
  if (waitUntil && age < backgroundForMs) {
    waitUntil(refreshOrKeep());
    return stored.data;
  }
  return refreshOrKeep();
}

/** `waitUntil` požadavku. Mimo Worker (testy) chybí a výpočet se pak dělá hned. */
export function requestWaitUntil(c: { executionCtx: { waitUntil(task: Promise<unknown>): void } }): ReadThroughOptions<unknown>["waitUntil"] {
  try {
    const ctx = c.executionCtx;
    return (task) => ctx.waitUntil(task);
  } catch (e) {
    logger.debug({ module: M }, `požadavek běží bez executionCtx: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}
