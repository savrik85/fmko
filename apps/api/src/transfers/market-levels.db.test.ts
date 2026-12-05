/**
 * Týdenní přepočet tržních hodnot z přestupů mezi manažery: AI kluby, výměny, dary a obchody
 * propojených klubů se nepočítají, změna je nejvýš o 10 % a při málu obchodů se nemění nic.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { currentMarketLevels, DEFAULT_MARKET_LEVELS, marketValue, setMarketLevels } from "@okresni-masina/shared";
import { applyMarketLevels, MARKET_LEVELS_KEY, refreshMarketLevels, resetMarketLevelsCache } from "./market-levels";

let miniflare: Miniflare;
let db: D1Database;
const store = new Map<string, string>();
const kv = {
  get: async (key: string, type?: string) => { const v = store.get(key); return v === undefined ? null : type === "json" ? JSON.parse(v) : v; },
  put: async (key: string, value: string) => { store.set(key, value); },
};
const env = () => ({ DB: db, CACHE_KV: kv }) as never;
const now = new Date("2026-12-14T06:00:00.000Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

beforeAll(async () => {
  miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await miniflare.getD1Database("DB");
  for (const sql of [
    "CREATE TABLE teams (id TEXT PRIMARY KEY, user_id TEXT, parent_team_id TEXT)",
    "CREATE TABLE club_links (team_id TEXT PRIMARY KEY, group_id TEXT)",
    "CREATE TABLE transfer_offers (id TEXT PRIMARY KEY, player_id TEXT, from_team_id TEXT, to_team_id TEXT, offer_amount INTEGER, counter_amount INTEGER, offer_type TEXT, status TEXT, resolved_at TEXT, rating_at_sale INTEGER, age_at_sale INTEGER, position_at_sale TEXT)",
    "CREATE TABLE transfer_offer_events (id TEXT, offer_id TEXT, event_type TEXT, amount INTEGER, created_at TEXT)",
    "CREATE TABLE transfer_offer_swap_players (offer_id TEXT, player_id TEXT)",
  ]) await db.prepare(sql).run();
}, 30_000);

afterAll(async () => { await miniflare.dispose(); });
afterEach(() => setMarketLevels(DEFAULT_MARKET_LEVELS));

beforeEach(async () => {
  store.clear();
  resetMarketLevelsCache();
  for (const t of ["teams", "club_links", "transfer_offers", "transfer_offer_events", "transfer_offer_swap_players"]) await db.prepare(`DELETE FROM ${t}`).run();
  await db.batch([
    db.prepare("INSERT INTO teams VALUES ('a', 'user-a', NULL), ('b', 'user-b', NULL), ('cpu', 'ai', NULL)"),
  ]);
  store.set(MARKET_LEVELS_KEY, JSON.stringify({ ...DEFAULT_MARKET_LEVELS, updatedAt: daysAgo(7) }));
});

let nextId = 0;
/** Prodej hráče 27 let (nebo mladšího) za násobek tržní hodnoty. Bez určení pokaždé mezi jinými dvěma kluby. */
async function sale(ratio: number, options: { age?: number; seller?: string; buyer?: string; days?: number; price?: number; swap?: boolean; linked?: boolean } = {}) {
  const id = `p${++nextId}`;
  const age = options.age ?? 27;
  const seller = options.seller ?? `s-${id}`;
  const buyer = options.buyer ?? `b-${id}`;
  for (const team of [seller, buyer]) await db.prepare("INSERT OR IGNORE INTO teams VALUES (?, 'user', NULL)").bind(team).run();
  if (options.linked) await db.prepare("INSERT INTO club_links VALUES (?, ?), (?, ?)").bind(seller, id, buyer, id).run();
  await db.prepare("INSERT INTO transfer_offers VALUES (?, ?, ?, ?, ?, NULL, 'transfer', 'accepted', ?, 50, ?, 'MID')")
    .bind(`o-${id}`, id, buyer, seller, options.price ?? Math.round(marketValue(50, age, "MID") * ratio), daysAgo(options.days ?? 5), age).run();
  if (options.swap) await db.prepare("INSERT INTO transfer_offer_swap_players VALUES (?, 'x')").bind(`o-${id}`).run();
  return id;
}
const sales = async (count: number, ratio: number, options = {}) => { for (let i = 0; i < count; i++) await sale(ratio, options); };
const stored = () => JSON.parse(store.get(MARKET_LEVELS_KEY)!) as typeof DEFAULT_MARKET_LEVELS & { updatedAt: string };

describe("týdenní přepočet tržních hodnot", () => {
  it("lidé platí o 5 % víc: starší zdraží o 5 %, mladí zůstanou", async () => {
    await sales(20, 1.05);
    await refreshMarketLevels(env(), now);
    expect(stored().senior / DEFAULT_MARKET_LEVELS.senior).toBeCloseTo(1.05, 1);
    expect(stored().young).toBe(DEFAULT_MARKET_LEVELS.young);
    expect(currentMarketLevels().senior).toBe(stored().senior);
  });

  it("za týden se cena pohne nejvýš o 10 %", async () => {
    await sales(20, 3);
    await sales(10, 0.3, { age: 19 });
    await refreshMarketLevels(env(), now);
    expect(stored().senior / DEFAULT_MARKET_LEVELS.senior).toBeCloseTo(1.1, 5);
    expect(stored().young / DEFAULT_MARKET_LEVELS.young).toBeCloseTo(0.9, 5);
  });

  it("AI kluby, výměny, dary, propojené kluby a staré obchody se nepočítají", async () => {
    await sales(20, 2, { seller: "cpu" });
    await sales(20, 2, { buyer: "cpu" });
    await sales(20, 2, { swap: true });
    await sales(20, 0.05);
    await sales(20, 2, { linked: true });
    await sales(20, 2, { days: 50 });
    await refreshMarketLevels(env(), now);
    expect(stored().senior).toBe(DEFAULT_MARKET_LEVELS.senior);
  });

  it("přeprodávání mezi dvěma kluby ceny ani nejvyšší cenu nezvedne", async () => {
    await sales(10, 3, { seller: "a", buyer: "b", price: 900_000 });
    await sales(10, 3, { seller: "b", buyer: "a", price: 900_000 });
    await refreshMarketLevels(env(), now);
    expect(stored()).toMatchObject(DEFAULT_MARKET_LEVELS);
  });

  it("málo obchodů cenu nezmění", async () => {
    await sales(5, 2);
    await refreshMarketLevels(env(), now);
    expect(stored().senior).toBe(DEFAULT_MARKET_LEVELS.senior);
  });

  it("starší přestupy bez hodnocení ze dne prodeje se vynechají", async () => {
    await sales(20, 2);
    await db.prepare("UPDATE transfer_offers SET rating_at_sale = NULL").run();
    await refreshMarketLevels(env(), now);
    expect(stored().senior).toBe(DEFAULT_MARKET_LEVELS.senior);
  });

  it("jeden přestřelený přestup nejvyšší cenu nezvedne, dva ano", async () => {
    await sale(1, { age: 19, price: 900_000 });
    await refreshMarketLevels(env(), now);
    expect(stored().topSale).toBe(DEFAULT_MARKET_LEVELS.topSale);
    await sale(1, { age: 19, price: 340_000 });
    await refreshMarketLevels(env(), new Date(now.getTime() + 7 * 86_400_000));
    expect(stored().topSale).toBe(340_000);
  });

  it("přepočítá se jednou týdně, první běh jen založí výchozí hodnoty", async () => {
    await sales(20, 1.05);
    store.set(MARKET_LEVELS_KEY, JSON.stringify({ ...DEFAULT_MARKET_LEVELS, updatedAt: daysAgo(3) }));
    expect(await refreshMarketLevels(env(), now)).toBe(false);
    store.clear();
    await refreshMarketLevels(env(), now);
    expect(stored()).toMatchObject(DEFAULT_MARKET_LEVELS);
  });

  it("uložené ceny se načtou do výpočtu", async () => {
    store.set(MARKET_LEVELS_KEY, JSON.stringify({ ...DEFAULT_MARKET_LEVELS, senior: 2, updatedAt: daysAgo(1) }));
    await applyMarketLevels(env());
    expect(currentMarketLevels().senior).toBe(2);
  });
});
