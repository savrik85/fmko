/**
 * Noční záloha produkční DB: cron Workeru v 1:20 UTC spustí GitHub workflow „Záloha produkční DB“.
 *
 * Proč ne plánovač GitHubu: naplánované běhy GitHub zpožďuje o 5–12 hodin a export se smí
 * dělat jen v nočním okně (22–02 UTC), jinak zamkne databázi hráčům. V prosinci 2026 tak
 * dvě noci po sobě (8. a 9. 12.) žádný běh okno netrefil a záloha se nevytvořila.
 * Spuštění přes API (workflow_dispatch) GitHub pustí hned. Plánované běhy ve workflow zůstávají
 * jako pojistka; kdo přijde druhý, zjistí, že záloha noci už v R2 je, a skončí.
 */

import { logger } from "./logger";

const M = "backup-trigger";
const DISPATCH_URL = "https://api.github.com/repos/savrik85/fmko/actions/workflows/backup-prod-db.yml/dispatches";

export type BackupTriggerResult = "dispatched" | "no-token" | "failed";

/** Spustí workflow zálohy. Nikdy nehází, výsledek vrací a zaloguje. */
export async function triggerNightlyBackup(
  token: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<BackupTriggerResult> {
  if (!token) {
    logger.error({ module: M }, "chybí secret GITHUB_BACKUP_TOKEN, noční záloha se nespustila");
    return "no-token";
  }
  try {
    const res = await fetcher(DISPATCH_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "prales-api",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main", inputs: { nocni: "true" } }),
    });
    if (res.status === 204) {
      logger.info({ module: M }, "workflow zálohy spuštěný");
      return "dispatched";
    }
    const text = await res.text().catch((e) => { logger.warn({ module: M }, "odpověď GitHubu nejde přečíst", e); return ""; });
    logger.error({ module: M }, `GitHub spuštění zálohy odmítl: HTTP ${res.status} ${text.slice(0, 300)}`);
    return "failed";
  } catch (e) {
    logger.error({ module: M }, "spuštění zálohy na GitHubu selhalo", e);
    return "failed";
  }
}
