/**
 * O zlatého kapra: kolik je hodin. Na produkci a testingu vždycky skutečný čas.
 *
 * Turnaj trvá pět dní, takže se na localhostu zkouší s posunutými hodinami: server spuštěný
 * s `wrangler dev --var CARP_TEST_CLOCK:1` přičte posun z CACHE_KV. Přepínač se nikde
 * v konfiguraci nenastavuje, bez něj se KV vůbec nečte.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";

export const CLOCK_OFFSET_KEY = "carp_test_clock_offset_ms";

export async function carpNow(env: Partial<Pick<Bindings, "CACHE_KV" | "CARP_TEST_CLOCK">>): Promise<Date> {
  const real = Date.now();
  if (env.CARP_TEST_CLOCK !== "1" || !env.CACHE_KV) return new Date(real);
  const offset = Number(await env.CACHE_KV.get(CLOCK_OFFSET_KEY).catch((e) => {
    logger.warn({ module: "golden-carp" }, "posun testovacích hodin", e);
    return null;
  }));
  return new Date(real + (Number.isFinite(offset) ? offset : 0));
}
