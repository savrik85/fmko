/**
 * Kdy a kde 3D stadion stojí: roční období, denní světlo, jinovatka a obec za plotem.
 *
 * Scéna dřív ukazovala věčné letní poledne se stejnou vesnicí za všemi stadiony. U zápasu
 * se světlo řídí časem výkopu a výškou slunce nad Prachaticemi, takže se v prosinci v 18:00
 * hraje potmě a v červnu za světla. Prohlídka stadionu je vždycky ve dne, aby si každý mohl
 * prohlédnout, co postavil; večer a noc si hráč přepne sám.
 */

import type { TimeOfDay } from "./constants";

export type SceneSeason = "spring" | "summer" | "autumn" | "winter";
/** Vzhled krajiny: roční období, nebo sněhová pokrývka. */
export type SceneryLook = SceneSeason | "snow";

export type SettlementSize = "hamlet" | "village" | "town" | "small_city" | "city";
export interface Settlement {
  size: SettlementSize;
  population: number | null;
}
export const DEFAULT_SETTLEMENT: Settlement = { size: "village", population: null };

/** Výsledek na tabuli za tribunou. */
export interface ScoreboardResult {
  homeScore: number;
  awayScore: number;
  homeName: string;
  awayName: string;
}

export interface SceneSetting {
  season: SceneSeason;
  initialTimeOfDay: TimeOfDay;
  /** Mráz bez sněhu: krajina je ojíněná. */
  frost: boolean;
}

/** Část odpovědi `GET /teams/:id/stadium`, podle které se scéna zasadí do času a místa. */
export interface StadiumSceneData {
  gameDate?: string | null;
  settlement?: { size: string; population: number | null } | null;
  lastHomeMatch?: ScoreboardResult | null;
  currentWeather?: string | null;
  currentTemperature?: number | null;
  facilities?: Record<string, number>;
}

const LATITUDE_DEG = 49.01;
const LONGITUDE_DEG = 14.0;
const DAY_MS = 86_400_000;
/** Slunce výš než tohle = den, níž než záporná hodnota = noc, mezi tím svítání a soumrak. */
const TWILIGHT_DEG = 6;

/** Začátky období jako měsíc × 100 + den. Podle toho, jak krajina na Prachaticku vypadá, ne podle rovnodennosti. */
const SEASON_STARTS: Array<[number, SceneSeason]> = [
  [316, "spring"],
  [601, "summer"],
  [916, "autumn"],
  [1116, "winter"],
];

export function seasonForDate(date: Date): SceneSeason {
  const day = (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  let season: SceneSeason = "winter";
  for (const [start, name] of SEASON_STARTS) if (day >= start) season = name;
  return season;
}

/** Výška slunce nad obzorem ve stupních (bez časové rovnice, přesnost na čtvrt hodiny stačí). */
export function sunAltitude(date: Date): number {
  const rad = Math.PI / 180;
  const dayOfYear = Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / DAY_MS);
  const declination = 23.44 * rad * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
  const solarHour = date.getUTCHours() + date.getUTCMinutes() / 60 + LONGITUDE_DEG / 15;
  const hourAngle = (solarHour - 12) * 15 * rad;
  const lat = LATITUDE_DEG * rad;
  return Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle)) / rad;
}

/** Denní světlo v daný čas. Klub bez umělého osvětlení by v noci nebyl vidět, zůstane u něj soumrak. */
export function timeOfDayAt(date: Date, lightingLevel: number): TimeOfDay {
  const altitude = sunAltitude(date);
  if (altitude > TWILIGHT_DEG) return "day";
  if (altitude > -TWILIGHT_DEG || lightingLevel <= 0) return "sunset";
  return "night";
}

/** Časy z databáze mají tvar „2026-08-01T16:02:16Z“ i „2026-08-01 16:02:16“ (UTC bez značky, tu Safari nepřečte). */
function parseUtc(value: string | null | undefined): Date | null {
  if (!value) return null;
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  const zoned = /(Z|[+-]\d\d:?\d\d)$/.test(iso) || !iso.includes("T") ? iso : `${iso}Z`;
  const date = new Date(zoned);
  return Number.isNaN(date.getTime()) ? null : date;
}

function settingAt(date: Date, weather: string | null | undefined, temperature: number | null | undefined, lightingLevel: number): SceneSetting {
  return {
    season: seasonForDate(date),
    initialTimeOfDay: timeOfDayAt(date, lightingLevel),
    frost: typeof temperature === "number" && temperature <= 0 && weather !== "snow" && weather !== "rain",
  };
}

/** Prohlídka stadionu: roční období podle dne ve hře, vždycky za denního světla. */
export function stadiumSceneProps(data: StadiumSceneData, now: Date = new Date()): SceneSetting & {
  settlement: Settlement;
  lastMatch: ScoreboardResult | null;
} {
  const { season, frost } = settingAt(parseUtc(data.gameDate) ?? now, data.currentWeather, data.currentTemperature, 0);
  return {
    season,
    frost,
    initialTimeOfDay: "day",
    settlement: toSettlement(data.settlement),
    lastMatch: data.lastHomeMatch ?? null,
  };
}

/** Stadion v čase výkopu. */
export function matchSceneProps(
  match: { kickoffAt?: string | null; weather?: string | null; temperature?: number | null },
  lightingLevel: number,
): SceneSetting {
  return settingAt(parseUtc(match.kickoffAt) ?? new Date(), match.weather, match.temperature, lightingLevel);
}

const SETTLEMENT_SIZES: SettlementSize[] = ["hamlet", "village", "town", "small_city", "city"];

export function toSettlement(value: { size: string; population: number | null } | null | undefined): Settlement {
  const size = SETTLEMENT_SIZES.find((known) => known === value?.size);
  return size ? { size, population: value?.population ?? null } : DEFAULT_SETTLEMENT;
}
