import { cache } from "react";
import type { MapVillage } from "@/components/map/DistrictMap";

/** Data veřejné stránky okresu, viz API `routes/public-district.ts`. */
export type DistrictClub = MapVillage["clubs"][number] & {
  villageId: string;
  /** Adresa klubového webu; kluby počítačových trenérů odkaz nemají. */
  site: string | null;
};

export interface DistrictTableRow {
  clubId: string; pos: number; played: number; wins: number; draws: number; losses: number; gf: number; ga: number; points: number; form: Array<"W" | "D" | "L">;
}

export interface DistrictRound {
  number: number;
  at: string;
  matches: Array<{ homeId: string; awayId: string; homeScore: number | null; awayScore: number | null; attendance: number | null }>;
}

export interface DistrictLeague {
  id: string;
  name: string;
  level: string;
  table: DistrictTableRow[];
  movement: { promotion: boolean; relegation: boolean };
  lastRound: DistrictRound | null;
  nextRound: DistrictRound | null;
  scorers: Array<{ playerId: string; name: string; clubId: string; goals: number; appearances: number }>;
}

export interface DistrictPageData {
  name: string;
  slug: string;
  managers: number;
  founderFree: boolean;
  full: boolean;
  /** Zavřel ho správce, liga tedy nemusí být plná. */
  closed: boolean;
  freeSlots: number | null;
  season: number | null;
  villages: Array<{ id: string; name: string; population: number; lat: number; lng: number; flavor_facts: string | null; registration_locked: number }>;
  clubs: DistrictClub[];
  leagues: DistrictLeague[];
  news: Array<{ headline: string; excerpt: string | null; type: string; league: string; at: string }>;
  others: Array<{ name: string; slug: string }>;
}

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

/**
 * Okres pro stránku, její titulek i náhled odkazu. `null` = takový okres ve hře není (404).
 * Výpadek API vyhodí chybu: kdyby se tvářil jako 404, vyhledávače by stránku vyřadily.
 */
export const fetchDistrict = cache(async (slug: string): Promise<DistrictPageData | null> => {
  const r = await fetch(`${API}/api/public/district/${encodeURIComponent(slug)}`, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Okres ${slug} se nenačetl: ${r.status}`);
  return (await r.json()) as DistrictPageData;
});
