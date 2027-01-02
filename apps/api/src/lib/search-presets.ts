/**
 * Uložené filtry hledání hráčů (Přestupy → Hledání). Patří účtu, drží se v users.ui_prefs
 * pod klíčem `searchPresets`. Tady je jen kontrola tvaru: co neprojde, neuloží se ani nevrátí.
 */

export const MAX_SEARCH_PRESETS = 10;
export const MAX_PRESET_NAME = 30;
const MAX_QUERY = 60;
const MAX_LEAGUES = 200;
const MAX_LEAGUE_ID = 64;
const POSITIONS = ["all", "GK", "DEF", "MID", "FWD"] as const;
const SORTS = ["rating", "age", "wage", "name"] as const;

export interface SearchPreset {
  name: string;
  query: string;
  pos: (typeof POSITIONS)[number];
  sort: (typeof SORTS)[number];
  minRating: number;
  ageMin: number;
  ageMax: number;
  /** Moje liga, všechny, nebo vybrané (seznam id). */
  leagues: "mine" | "all" | string[];
}

function isPercent(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 99;
}

function isLeagues(value: unknown): value is SearchPreset["leagues"] {
  if (value === "mine" || value === "all") return true;
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_LEAGUES
    && value.every((id) => typeof id === "string" && id.length > 0 && id.length <= MAX_LEAGUE_ID);
}

/** Jeden filtr jen se známými klíči, nebo null, když nedává smysl. */
function parsePreset(value: unknown): SearchPreset | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const name = typeof v.name === "string" ? v.name.trim() : "";
  const pos = POSITIONS.find((p) => p === v.pos);
  const sort = SORTS.find((s) => s === v.sort);
  if (!name || name.length > MAX_PRESET_NAME || !pos || !sort) return null;
  if (typeof v.query !== "string" || v.query.length > MAX_QUERY) return null;
  if (!isPercent(v.minRating) || !isPercent(v.ageMin) || !isPercent(v.ageMax) || !isLeagues(v.leagues)) return null;
  return { name, query: v.query, pos, sort, minRating: v.minRating, ageMin: v.ageMin, ageMax: v.ageMax, leagues: v.leagues };
}

/** Celý seznam k uložení, nebo null, když je v něm cokoli neplatného, dvakrát stejný název nebo jich je moc. */
export function parseSearchPresets(value: unknown): SearchPreset[] | null {
  if (!Array.isArray(value) || value.length > MAX_SEARCH_PRESETS) return null;
  const presets = value.map(parsePreset);
  if (!presets.every((p) => p !== null)) return null;
  const names = new Set(presets.map((p) => p.name.toLocaleLowerCase("cs")));
  return names.size === presets.length ? presets : null;
}
