/**
 * Souhlas s měřením používání hry (PostHog). Volba patří účtu, drží ji klíč `analyticsConsent`
 * ve `users.ui_prefs` i s datem a verzí textu, aby šlo doložit, kdy a s čím hráč souhlasil.
 *
 * Lišta se ptá jen nových hráčů (rozhodnutí 2026-12-29): účtů založených od CONSENT_REQUIRED_SINCE.
 * Starším účtům běží měření jako dřív, dokud si ho v Nastavení nevypnou. Kdyby se měla lišta
 * ukázat i jim, stačí posunout to datum do minulosti.
 */

import { logger } from "./logger";

/**
 * Od kdy se nových účtů ptáme (UTC). Schválně kousek po nasazení: kdo měl účet dřív, lištu
 * nikdy vidět nesmí (rozhodnutí 2026-12-30).
 */
export const CONSENT_REQUIRED_SINCE = "2026-12-30 03:00:00";

/** Verze textu lišty. Při změně účelu nebo rozsahu měření zvýšit. */
export const CONSENT_VERSION = 1;

export type AnalyticsChoice = "granted" | "denied";
/** `ask` = nový účet bez volby, `legacy` = starší účet bez volby. */
export type AccountConsent = AnalyticsChoice | "ask" | "legacy";

export function isAnalyticsChoice(value: unknown): value is AnalyticsChoice {
  return value === "granted" || value === "denied";
}

export function accountConsent(choice: unknown, createdAt: string | null, since: string = CONSENT_REQUIRED_SINCE): AccountConsent {
  if (isAnalyticsChoice(choice)) return choice;
  // V databázi je datum jako „2026-12-30 08:00:00“ i „2026-12-30T08:00:00Z“.
  // Nový účet má datum vždycky, bez data může být jen starý.
  return createdAt && createdAt.slice(0, 19).replace("T", " ") >= since ? "ask" : "legacy";
}

/** Volba z celého JSONu předvoleb (přihlášení už řádek účtu načtený má). */
export function choiceFromPrefs(raw: unknown): AnalyticsChoice | null {
  if (typeof raw !== "string") return null;
  try {
    const choice = (JSON.parse(raw) as { analyticsConsent?: { choice?: unknown } } | null)?.analyticsConsent?.choice;
    return isAnalyticsChoice(choice) ? choice : null;
  } catch (e) {
    logger.warn({ module: "analytics-consent" }, "users.ui_prefs není platný JSON, bere se jako bez volby", e);
    return null;
  }
}

/** Sloupce, ze kterých se souhlas počítá. Poškozený JSON předvoleb se bere jako účet bez volby. */
export const CONSENT_COLUMNS =
  "created_at, CASE WHEN json_valid(ui_prefs) THEN json_extract(ui_prefs, '$.analyticsConsent.choice') END AS consent_choice";

export interface ConsentRow { created_at: string | null; consent_choice: string | null }

/** Uloží volbu a nechá ostatní předvolby být. Vrací false, když účet neexistuje. */
export async function saveAnalyticsChoice(db: D1Database, userId: string, choice: AnalyticsChoice, now: Date): Promise<boolean> {
  const record = JSON.stringify({ choice, at: now.toISOString(), version: CONSENT_VERSION });
  const res = await db.prepare(
    `UPDATE users SET ui_prefs = json_set(
        CASE WHEN json_valid(ui_prefs) AND json_type(ui_prefs) = 'object' THEN ui_prefs ELSE '{}' END,
        '$.analyticsConsent', json(?))
      WHERE id = ?`,
  ).bind(record, userId).run();
  return (res.meta?.changes ?? 0) > 0;
}
