/**
 * Kdy se hraje ligové kolo: U21 v 17:00 a áčka v 18:00 pražského času, celý rok.
 *
 * Do 12/2026 hrálo všechno v 18:00: v pondělí a ve čtvrtek 49 zápasů za sebou. Sestavu U21
 * staví hra a u obrazovky v tu dobu nikdo být nemusí, proto hraje o hodinu dřív.
 *
 * Cloudflare umí crony jen v UTC, takže 18:00 v Praze padá v létě na 16:00 UTC a v zimě
 * na 17:00 UTC. V plánu jsou proto všechny hodiny a rozhoduje skutečná pražská hodina. Dřív
 * byly crony jen v 16:xx UTC a kolo se bere podle data (kolo z toho dne je splatné), takže
 * se v zimě hrálo v 17:00, hodinu před časem v rozpisu, a sestava uložená mezi 17. a 18.
 * hodinou platila až na další kolo. Áčko se proto v 17:00 nesmí ani zařadit (`MatchTickScope`).
 */

import { logger } from "./logger";

const MATCH_HOUR_PRAGUE = 18;
export const U21_MATCH_HOUR_PRAGUE = 17;

/** Zápasové crony v UTC. 16:xx hraje v létě áčka a v zimě U21, 15:xx jen U21 v létě, 17:xx jen áčka v zimě. */
export const MATCH_CRONS = ["0 15 * * *", "5 15 * * *", "0 16 * * *", "5 16 * * *", "0 17 * * *", "5 17 * * *"];
/** Dohrání zaseklých kol dvacet minut po výkopu, stejné hodiny jako zápasové crony. */
export const RECOVERY_CRONS = ["20 15 * * *", "20 16 * * *", "20 17 * * *"];
/** Bez známé pražské hodiny se hraje postaru jen v 16:xx UTC, ať kolo radši proběhne o hodinu dřív než vůbec. */
const FALLBACK_MATCH_CRONS = ["0 16 * * *", "5 16 * * *"];
const FALLBACK_RECOVERY_CRON = "20 16 * * *";
/**
 * Hlídač kola (queue/round-watch.ts): každých deset minut od 17:08 do večera. Hodiny jsou
 * v UTC a pokrývají letní i zimní čas; mimo kolo nemá co dělat a skončí po pár dotazech.
 */
export const ROUND_WATCH_CRON = "8,18,28,38,48,58 15-20 * * *";

/** Hodina v Praze (0–23), nebo `null`, když převod časové zóny selže. */
export function pragueHour(at: Date = new Date()): number | null {
  try {
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "numeric", hour12: false }).format(at),
    );
    return Number.isFinite(hour) ? hour % 24 : null;
  } catch (e) {
    logger.warn({ module: "match-tick-schedule" }, "pražská hodina se nespočítala", e);
    return null;
  }
}

/**
 * Výkop v 18:00 pražského času daného dne (YYYY-MM-DD) jako ISO v UTC. Přáteláky mají v
 * `matches.created_at` napevno 16:00 UTC, hrají se ale s ligovým kolem, takže v zimě
 * Rozpis i Zápas ukazovaly 17:00. Bez známé pražské hodiny vrátí 16:00 UTC jako dřív.
 */
export function pragueKickoffIso(day: string, hourInPrague: number = MATCH_HOUR_PRAGUE): string {
  const noon = new Date(`${day}T12:00:00.000Z`);
  if (Number.isNaN(noon.getTime())) return `${day}T16:00:00.000Z`;
  const hourAtNoon = pragueHour(noon);
  if (hourAtNoon === null) return `${day}T16:00:00.000Z`;
  const offsetHours = hourAtNoon - 12;
  return new Date(noon.getTime() + (hourInPrague - 12 - offsetHours) * 3_600_000).toISOString();
}

/** Výkop kola U21 v den daného okamžiku. */
export function u21KickoffAt(day: Date): Date {
  return new Date(pragueKickoffIso(day.toISOString().slice(0, 10), U21_MATCH_HOUR_PRAGUE));
}

/** Kolo U21 se hraje den po kole áčka. */
export function u21KickoffAfter(seniorKickoff: string): Date {
  return u21KickoffAt(new Date(Date.parse(seniorKickoff) + 86_400_000));
}

/** Pohár se hraje v poledne v Praze (index.ts pouští kolo ve 12:xx). */
export const CUP_HOUR_PRAGUE = 12;

/**
 * Výkop pohárového zápasu. Kola se dřív ukládala na 16:00 UTC, takže Rozpis ukazoval
 * 17:00/18:00, kdy bylo dávno dohráno. Platí i pro už uložená kola: bere se jen den.
 */
export function cupKickoffIso(scheduledAt: string | null | undefined): string | null {
  if (!scheduledAt) return null;
  return pragueKickoffIso(scheduledAt.slice(0, 10), CUP_HOUR_PRAGUE);
}

/** Co smí tick hrát: `u21` jen ligy U21, `all` všechno včetně přáteláků, turnaje a údržby lig. */
export type MatchTickScope = "u21" | "all";

/** Co hraje tenhle cron, nebo `null`, když nic. Ruční spuštění (bez cronu) hraje vždy všechno. */
export function matchTickScope(cron: string | undefined, hourInPrague: number | null): MatchTickScope | null {
  if (!cron) return "all";
  if (hourInPrague == null) return FALLBACK_MATCH_CRONS.includes(cron) ? "all" : null;
  if (!MATCH_CRONS.includes(cron)) return null;
  if (hourInPrague === U21_MATCH_HOUR_PRAGUE) return "u21";
  return hourInPrague === MATCH_HOUR_PRAGUE ? "all" : null;
}

/** Dohrání zaseklých kol dvacet minut po výkopu, tedy v 17:20 a v 18:20 pražského času. */
export function isRoundRecoveryTickNow(cron: string | undefined, hourInPrague: number | null): boolean {
  if (!cron) return false;
  if (hourInPrague == null) return cron === FALLBACK_RECOVERY_CRON;
  return RECOVERY_CRONS.includes(cron) && (hourInPrague === U21_MATCH_HOUR_PRAGUE || hourInPrague === MATCH_HOUR_PRAGUE);
}

/**
 * Druhý zápasový cron (:05) je jen pojistka pro případ, že první (:00) kola nezařadil.
 * Smí proto řadit jen ligy, jejichž dnešní kolo ještě nikdo nezamkl, a žádnou údržbu.
 * Dřív poslal celou dávku podruhé do instance s běžícími koly (pád 2026-11-09).
 */
export function isMatchTickRetry(cron: string | undefined): boolean {
  return !!cron && cron.startsWith("5 ");
}
