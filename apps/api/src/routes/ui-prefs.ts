/**
 * Předvolby zobrazení účtu (sloupec users.ui_prefs, JSON). Patří účtu, ne prohlížeči,
 * takže platí na mobilu i na počítači. Výchozí pohled záznamu zápasu (Plánek 2D, nebo Video 3D)
 * zimní vzhled rozhraní (zapnuto, nebo vypnuto) a uložené filtry hledání hráčů. Další předvolby se přidají jako další klíče JSONu.
 */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { getSession, getTokenFromRequest } from "../auth/session";
import { logger } from "../lib/logger";
import { MAX_PRESET_NAME, MAX_SEARCH_PRESETS, parseSearchPresets, type SearchPreset } from "../lib/search-presets";

const M = "ui-prefs";

export type ReplayView = "2d" | "3d";

export interface UiPrefs {
  /** Jak se záznam zápasu otevře: Plánek (2D), nebo rovnou Video (3D). */
  replayView: ReplayView;
  /** Zimní barvy a výzdoba rozhraní (prosinec až únor). Kdo je nevypnul, má je zapnuté. */
  winterTheme: boolean;
  /** Uložené filtry v Přestupech → Hledání, v pořadí, jak je hráč ukládal. */
  searchPresets: SearchPreset[];
}

export const DEFAULT_UI_PREFS: UiPrefs = { replayView: "2d", winterTheme: true, searchPresets: [] };

function isReplayView(value: unknown): value is ReplayView {
  return value === "2d" || value === "3d";
}

/**
 * Uložený JSON z users.ui_prefs. Poškozený nebo jiný než objekt se zaloguje a bere se jako prázdný:
 * hráč pak dostane výchozí předvolby a další uložení záznam přepíše.
 */
function storedPrefs(raw: string | null, userId: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    logger.warn({ module: M }, `users.ui_prefs uživatele ${userId} není objekt, platí výchozí`);
  } catch (e) {
    logger.warn({ module: M }, `users.ui_prefs uživatele ${userId} není platný JSON, platí výchozí`, e);
  }
  return {};
}

/** Předvolby z uloženého JSONu; co chybí nebo nedává smysl, má výchozí hodnotu. */
export function uiPrefsFrom(stored: Record<string, unknown>): UiPrefs {
  return {
    replayView: isReplayView(stored.replayView) ? stored.replayView : DEFAULT_UI_PREFS.replayView,
    winterTheme: typeof stored.winterTheme === "boolean" ? stored.winterTheme : DEFAULT_UI_PREFS.winterTheme,
    searchPresets: parseSearchPresets(stored.searchPresets) ?? DEFAULT_UI_PREFS.searchPresets,
  };
}

async function loadStored(db: D1Database, userId: string): Promise<Record<string, unknown> | null> {
  const row = await db.prepare("SELECT ui_prefs FROM users WHERE id = ?").bind(userId).first<{ ui_prefs: string | null }>();
  return row ? storedPrefs(row.ui_prefs, userId) : null;
}

const uiPrefsRouter = new Hono<{ Bindings: Bindings }>();

/** GET /api/me/ui-prefs — předvolby zobrazení přihlášeného účtu. */
uiPrefsRouter.get("/me/ui-prefs", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const stored = await loadStored(c.env.DB, session.userId);
  if (!stored) return c.json({ error: "Účet nenalezen" }, 404);
  return c.json(uiPrefsFrom(stored));
});

/** PUT /api/me/ui-prefs — uloží poslané předvolby (jednu nebo víc); ostatní klíče uloženého JSONu zůstanou. */
uiPrefsRouter.put("/me/ui-prefs", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  let body: { replayView?: unknown; winterTheme?: unknown; searchPresets?: unknown } | null;
  try {
    body = await c.req.json();
  } catch (e) {
    logger.warn({ module: M }, "parse ui-prefs body", e);
    return c.json({ error: "Neplatné tělo požadavku" }, 400);
  }
  const change: Partial<UiPrefs> = {};
  if (body?.replayView !== undefined) {
    if (!isReplayView(body.replayView)) return c.json({ error: "Vyber Plánek, nebo Video" }, 400);
    change.replayView = body.replayView;
  }
  if (body?.winterTheme !== undefined) {
    if (typeof body.winterTheme !== "boolean") return c.json({ error: "Zimní vzhled jde jen zapnout, nebo vypnout" }, 400);
    change.winterTheme = body.winterTheme;
  }
  if (body?.searchPresets !== undefined) {
    const searchPresets = parseSearchPresets(body.searchPresets);
    if (!searchPresets) {
      return c.json({ error: `Filtr musí mít vlastní název do ${MAX_PRESET_NAME} znaků a uložit jde nejvýš ${MAX_SEARCH_PRESETS} filtrů` }, 400);
    }
    change.searchPresets = searchPresets;
  }
  if (Object.keys(change).length === 0) return c.json({ error: "Chybí předvolba k uložení" }, 400);

  const stored = await loadStored(c.env.DB, session.userId);
  if (!stored) return c.json({ error: "Účet nenalezen" }, 404);
  const next = { ...stored, ...change };
  await c.env.DB.prepare("UPDATE users SET ui_prefs = ? WHERE id = ?").bind(JSON.stringify(next), session.userId).run();
  return c.json(uiPrefsFrom(next));
});

export { uiPrefsRouter };
