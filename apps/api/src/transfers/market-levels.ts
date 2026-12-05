/**
 * Úroveň tržních cen z posledních přestupů. Vzorec `marketValue` (packages/shared) určuje tvar,
 * tady se jednou týdně změří, kolik manažeři opravdu platí, a ceny se tomu přizpůsobí.
 *
 * Počítají se jen přestupy mezi manažery. AI kluby si cenu berou z tržní hodnoty (prodávají asi
 * za 1,5násobek), takže by se s nimi ceny každý týden samy zvedaly. Vynechané jsou i výměny,
 * dary a obchody klubů jednoho majitele.
 */
import { currentMarketLevels, DEFAULT_MARKET_LEVELS, marketValue, setMarketLevels, type MarketLevels } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { logger } from "../lib/logger";

export const MARKET_LEVELS_KEY = "market-levels";

/** Z jak starých přestupů se měří. */
const WINDOW_DAYS = 45;
/** Nejvíc o kolik se cena za týden pohne. */
const MAX_WEEKLY_STEP = 0.1;
/** S menším počtem přestupů medián skáče, cena se nechá být. */
const MIN_SALES = { young: 8, senior: 15 } as const;
/** Cena pod desetinou tržní hodnoty je dar, ne obchod. */
const GIFT_RATIO = 0.1;
const REFRESH_AFTER_MS = 6.5 * 86_400_000;
const CACHE_MS = 10 * 60_000;

type StoredLevels = MarketLevels & { updatedAt: string };
type Env = Pick<Bindings, "DB" | "CACHE_KV">;

let loadedAt = 0;

/** Jen pro testy: zapomene, že už ceny v téhle instanci načtené jsou. */
export function resetMarketLevelsCache(): void {
  loadedAt = 0;
}

/** Načte úroveň cen z KV do výpočtu. Volá se na všech vstupech Workeru, do KV sáhne nejvýš jednou za 10 minut. */
export async function applyMarketLevels(env: Env): Promise<void> {
  if (!env.CACHE_KV || Date.now() - loadedAt < CACHE_MS) return;
  loadedAt = Date.now();
  const stored = await env.CACHE_KV.get(MARKET_LEVELS_KEY, "json").catch((e) => {
    logger.warn({ module: "market-levels" }, "načtení úrovně cen", e);
    return null;
  });
  if (stored && !setMarketLevels(stored)) logger.error({ module: "market-levels" }, "uložená úroveň cen je neplatná, platí předchozí");
}

interface SaleRow { player: string; seller: string; buyer: string; price: number; rating: number; age: number; position: string }

/**
 * Přestupy mezi manažery s hodnocením a věkem, jaké měl hráč při prodeji. Z každé dvojice klubů
 * i z každého hráče jen ten poslední: přeprodáváním mezi dvěma kluby se ceny ve hře zvednout nedají.
 */
async function loadSales(db: D1Database, now: Date): Promise<SaleRow[]> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const rows = await db.prepare(
    `SELECT o.rating_at_sale AS rating, o.age_at_sale AS age, o.position_at_sale AS position, o.player_id AS player,
            COALESCE(seller.parent_team_id, seller.id) AS seller, COALESCE(buyer.parent_team_id, buyer.id) AS buyer,
            COALESCE((SELECT e.amount FROM transfer_offer_events e WHERE e.offer_id = o.id AND e.event_type = 'accept' ORDER BY e.created_at DESC LIMIT 1),
                     o.counter_amount, o.offer_amount) AS price
       FROM transfer_offers o
       JOIN teams seller ON seller.id = o.to_team_id
       JOIN teams buyer ON buyer.id = o.from_team_id
      WHERE o.status = 'accepted' AND o.offer_type = 'transfer' AND o.rating_at_sale IS NOT NULL AND o.age_at_sale IS NOT NULL AND o.position_at_sale IS NOT NULL
        AND seller.user_id != 'ai' AND buyer.user_id != 'ai'
        AND datetime(o.resolved_at) >= datetime(?)
        AND NOT EXISTS (SELECT 1 FROM transfer_offer_swap_players s WHERE s.offer_id = o.id)
        AND NOT EXISTS (
          SELECT 1 FROM club_links a JOIN club_links b ON b.group_id = a.group_id
           WHERE a.team_id = COALESCE(seller.parent_team_id, seller.id) AND b.team_id = COALESCE(buyer.parent_team_id, buyer.id))
      ORDER BY o.resolved_at DESC`,
  ).bind(since).all<SaleRow>();
  const seen = new Set<string>();
  return rows.results.filter((sale) => {
    const pair = [sale.seller, sale.buyer].sort().join("|");
    if (sale.price <= 0 || seen.has(pair) || seen.has(sale.player)) return false;
    seen.add(pair).add(sale.player);
    return true;
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const limitStep = (ratio: number): number => Math.min(1 + MAX_WEEKLY_STEP, Math.max(1 - MAX_WEEKLY_STEP, ratio));

/** Nová úroveň cen podle posledních přestupů mezi manažery. Nic neukládá. */
export async function measureMarketLevels(db: D1Database, now: Date): Promise<{ levels: MarketLevels; young: number; senior: number }> {
  const current = currentMarketLevels();
  const sales = await loadSales(db, now);
  const ratios = { young: [] as number[], senior: [] as number[] };
  for (const sale of sales) {
    const ratio = sale.price / marketValue(sale.rating, sale.age, sale.position);
    if (ratio >= GIFT_RATIO) ratios[sale.age <= 21 ? "young" : "senior"].push(ratio);
  }
  const step = (group: "young" | "senior") => ratios[group].length < MIN_SALES[group] ? 1 : limitStep(median(ratios[group]));
  // Druhý nejdražší přestup: jeden přestřelený nebo domluvený obchod ceny nezvedne.
  const secondHighest = sales.map((s) => s.price).sort((a, b) => b - a)[1] ?? 0;
  const topTarget = Math.max(DEFAULT_MARKET_LEVELS.topSale, secondHighest);
  return {
    levels: {
      young: current.young * step("young"),
      senior: current.senior * step("senior"),
      topSale: Math.round(current.topSale * limitStep(topTarget / current.topSale)),
    },
    young: ratios.young.length,
    senior: ratios.senior.length,
  };
}

/** Jednou týdně přepočítá a uloží úroveň cen. První běh jen založí výchozí hodnoty. Vrací, jestli se přepočítalo. */
export async function refreshMarketLevels(env: Env, now: Date = new Date()): Promise<boolean> {
  if (!env.CACHE_KV) return false;
  const stored = await env.CACHE_KV.get<StoredLevels>(MARKET_LEVELS_KEY, "json");
  const save = async (levels: MarketLevels) => {
    await env.CACHE_KV.put(MARKET_LEVELS_KEY, JSON.stringify({ ...levels, updatedAt: now.toISOString() }));
    setMarketLevels(levels);
  };
  if (!stored) {
    await save(DEFAULT_MARKET_LEVELS);
    return false;
  }
  if (now.getTime() - Date.parse(stored.updatedAt) < REFRESH_AFTER_MS) return false;
  setMarketLevels(stored);
  const before = currentMarketLevels();
  const measured = await measureMarketLevels(env.DB, now);
  await save(measured.levels);
  logger.info({ module: "market-levels" }, `tržní ceny: mladí ×${(measured.levels.young / before.young).toFixed(3)} (${measured.young} přestupů), `
    + `starší ×${(measured.levels.senior / before.senior).toFixed(3)} (${measured.senior}), nejdražší ${measured.levels.topSale} Kč`);
  return true;
}
