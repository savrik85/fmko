/**
 * Ochrana registrace proti robotům: Cloudflare Turnstile. Web od Cloudflare dostane jednorázový
 * token a server si ho tady ověří. Samotné políčko na webu nechrání nic, poslat jde cokoli.
 *
 * Zapnutá je, jen když jsou nastavené oba klíče: veřejný `TURNSTILE_SITE_KEY` (wrangler.toml)
 * a tajný `TURNSTILE_SECRET_KEY` (secret). Web se na veřejný klíč ptá serveru, takže se ochrana
 * vypíná i zapíná na jednom místě a bez nového sestavení webu.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";

const M = "human-check";
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 5000;
/** Delší token Cloudflare nevydává. */
const MAX_TOKEN_LENGTH = 2048;
/** Tyhle chyby nejsou vina návštěvníka: špatně nastavený klíč nebo výpadek na straně Cloudflare. */
const OUR_FAULT = new Set(["missing-input-secret", "invalid-input-secret", "bad-request", "internal-error"]);

/** `refused` = token neprošel, `unavailable` = ověření teď nejde provést. */
export type HumanCheckResult = "ok" | "refused" | "unavailable";

/** Veřejný klíč pro web, nebo null, když je ochrana vypnutá. */
export function humanCheckSiteKey(env: Bindings): string | null {
  if (env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY) return env.TURNSTILE_SITE_KEY;
  if (env.TURNSTILE_SITE_KEY || env.TURNSTILE_SECRET_KEY) logger.error({ module: M }, "ochrana proti robotům je vypnutá, chybí jeden z klíčů");
  return null;
}

export async function checkHuman(env: Bindings, token: unknown, address?: string): Promise<HumanCheckResult> {
  if (!humanCheckSiteKey(env)) return "ok";
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_LENGTH) return "refused";
  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: address }),
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    const result = await res.json<{ success?: boolean; "error-codes"?: string[] }>();
    if (result.success === true) return "ok";
    const codes = result["error-codes"] ?? [];
    if (!res.ok || codes.some((code) => OUR_FAULT.has(code))) {
      logger.error({ module: M }, `ověření u Cloudflare selhalo (${res.status}): ${codes.join(", ")}`);
      return "unavailable";
    }
    logger.info({ module: M }, `registrace odmítnutá: ${codes.join(", ")}`);
    return "refused";
  } catch (e) {
    logger.error({ module: M }, "ověření u Cloudflare neodpovědělo", e);
    return "unavailable";
  }
}
