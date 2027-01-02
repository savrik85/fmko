/**
 * Uložené filtry hledání hráčů (Přestupy → Hledání). Drží je účet (/api/me/ui-prefs),
 * takže jsou stejné na mobilu i na počítači. Meze hlídá i API (apps/api/src/lib/search-presets.ts).
 */
import type { LeagueScope } from "./search-leagues";

export interface SearchFilters {
  query: string;
  pos: string;
  sort: string;
  minRating: number;
  ageMin: number;
  ageMax: number;
  leagues: LeagueScope;
}

export interface SearchPreset extends SearchFilters { name: string }

export const DEFAULT_SEARCH_FILTERS: SearchFilters = {
  query: "", pos: "all", sort: "rating", minRating: 0, ageMin: 0, ageMax: 99, leagues: "mine",
};

export const MAX_SEARCH_PRESETS = 10;
export const MAX_PRESET_NAME = 30;
/** Delší jméno v hledání API do filtru neuloží. */
export const MAX_SEARCH_QUERY = 60;

function leaguesKey(scope: LeagueScope): string {
  return Array.isArray(scope) ? [...scope].sort().join(",") : scope;
}

function sameFilters(a: SearchFilters, b: SearchFilters): boolean {
  return a.query.trim() === b.query.trim() && a.pos === b.pos && a.sort === b.sort
    && a.minRating === b.minRating && a.ageMin === b.ageMin && a.ageMax === b.ageMax
    && leaguesKey(a.leagues) === leaguesKey(b.leagues);
}

/** Nic není nastavené, není co ukládat. */
export function isDefaultSearch(filters: SearchFilters): boolean {
  return sameFilters(filters, DEFAULT_SEARCH_FILTERS);
}

/** Uložený filtr, který přesně odpovídá tomu, co je teď nastavené. */
export function matchingPreset(presets: SearchPreset[], filters: SearchFilters): SearchPreset | null {
  return presets.find((p) => sameFilters(p, filters)) ?? null;
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase("cs") === b.toLocaleLowerCase("cs");

/** Přidá filtr na konec, stejný název přepíše. Nad strop se nic potichu nezahodí, vrátí se důvod. */
export function addPreset(presets: SearchPreset[], rawName: string, filters: SearchFilters): { presets: SearchPreset[] } | { error: string } {
  const name = rawName.trim();
  if (!name) return { error: "Zadej název filtru." };
  const preset: SearchPreset = { ...filters, query: filters.query.trim(), name };
  if (presets.some((p) => sameName(p.name, name))) {
    return { presets: presets.map((p) => (sameName(p.name, name) ? preset : p)) };
  }
  if (presets.length >= MAX_SEARCH_PRESETS) {
    return { error: `Uložit jde nejvýš ${MAX_SEARCH_PRESETS} filtrů. Některý nejdřív smaž.` };
  }
  return { presets: [...presets, preset] };
}

export function removePreset(presets: SearchPreset[], name: string): SearchPreset[] {
  return presets.filter((p) => p.name !== name);
}
