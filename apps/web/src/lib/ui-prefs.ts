/**
 * Předvolby zobrazení účtu (API /api/me/ui-prefs): výchozí pohled záznamu zápasu, zimní vzhled
 * a uložené filtry hledání hráčů.
 * Zdrojem pravdy je API, takže volba z Nastavení platí na mobilu i na počítači. Prohlížeč si drží
 * poslední známou hodnotu, ať se záznam může rozběhnout hned a nečeká na odpověď.
 */
import { apiFetch } from "@/lib/api";
import type { SearchPreset } from "@/lib/search-presets";
import { isWinterSeason, setWinterThemeEnabled, winterThemeEnabled } from "@/lib/winter-theme";

/** Plánek (2D tracker), nebo Video (3D). */
export type ReplayView = "2d" | "3d";

export const DEFAULT_REPLAY_VIEW: ReplayView = "2d";

const REPLAY_VIEW_CACHE_KEY = "replayView";

interface UiPrefs {
  replayView: ReplayView;
  winterTheme: boolean;
  searchPresets?: SearchPreset[];
}

function isReplayView(value: unknown): value is ReplayView {
  return value === "2d" || value === "3d";
}

/** Poslední známá předvolba v tomhle prohlížeči; null, když tu ještě není nebo úložiště nejde číst. */
export function cachedReplayView(): ReplayView | null {
  try {
    const value = localStorage.getItem(REPLAY_VIEW_CACHE_KEY);
    return isReplayView(value) ? value : null;
  } catch (e) {
    console.warn("Předvolbu záznamu zápasu se nepodařilo přečíst z prohlížeče:", e);
    return null;
  }
}

function cacheReplayView(view: ReplayView): void {
  try {
    localStorage.setItem(REPLAY_VIEW_CACHE_KEY, view);
  } catch (e) {
    console.warn("Předvolbu záznamu zápasu se nepodařilo uložit do prohlížeče:", e);
  }
}

/** Předvolba účtu z API; zapíše se i do prohlížeče pro příští rychlý start. Chyba API se vyhodí. */
export async function fetchReplayView(): Promise<ReplayView> {
  const prefs = await apiFetch<UiPrefs>("/api/me/ui-prefs");
  const view = isReplayView(prefs.replayView) ? prefs.replayView : DEFAULT_REPLAY_VIEW;
  cacheReplayView(view);
  return view;
}

/** Uloží předvolbu účtu. Chyba se vyhodí s hláškou z API, prohlížeč si pak drží původní hodnotu. */
export async function saveReplayView(view: ReplayView): Promise<ReplayView> {
  const prefs = await apiFetch<UiPrefs>("/api/me/ui-prefs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ replayView: view }),
  });
  const saved = isReplayView(prefs.replayView) ? prefs.replayView : view;
  cacheReplayView(saved);
  return saved;
}

/**
 * Srovná zimní vzhled v tomhle prohlížeči s předvolbou účtu, aby vypnutí na jednom zařízení
 * platilo i na ostatních. Mimo zimu se API nevolá. Chyba API se vyhodí, vzhled pak zůstane,
 * jak ho prohlížeč znal.
 */
export async function syncWinterThemeFromAccount(): Promise<void> {
  if (!isWinterSeason(new Date())) return;
  const prefs = await apiFetch<UiPrefs>("/api/me/ui-prefs");
  if (typeof prefs.winterTheme === "boolean" && prefs.winterTheme !== winterThemeEnabled()) {
    setWinterThemeEnabled(prefs.winterTheme);
  }
}

/** Uloží zimní vzhled do účtu a hned ho nasadí nebo sundá. Chyba se vyhodí s hláškou z API. */
export async function saveWinterTheme(enabled: boolean): Promise<boolean> {
  const prefs = await apiFetch<UiPrefs>("/api/me/ui-prefs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ winterTheme: enabled }),
  });
  const saved = typeof prefs.winterTheme === "boolean" ? prefs.winterTheme : enabled;
  setWinterThemeEnabled(saved);
  return saved;
}

/** Uložené filtry hledání hráčů. Chyba API se vyhodí. */
export async function fetchSearchPresets(): Promise<SearchPreset[]> {
  return (await apiFetch<UiPrefs>("/api/me/ui-prefs")).searchPresets ?? [];
}

/** Uloží celý seznam filtrů a vrátí, co se opravdu uložilo. Chyba se vyhodí s hláškou z API. */
export async function saveSearchPresets(searchPresets: SearchPreset[]): Promise<SearchPreset[]> {
  const prefs = await apiFetch<UiPrefs>("/api/me/ui-prefs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ searchPresets }),
  });
  return prefs.searchPresets ?? searchPresets;
}
