/**
 * Bazar vybavení a zastavárna.
 *
 * Vybavení nemá identitu kusů — tabulka `equipment` je široká, jeden řádek na tým,
 * kategorie × (level, stav). Obchoduje se tedy ÚROVEŇ KATEGORIE, ne předmět. Prodej
 * srazí kategorii na nulu, nákup ji zvedne na úroveň z inzerátu i s opotřebením.
 *
 * Prodávající vybavení používá dál, dokud se neprodá (žádné escrow) — jinak by nikdo
 * nic nevystavil. Cenou za to je kaskáda podmíněných UPDATE níž: D1 nemá transakce
 * a `batch()` nerollbackuje WHERE, který nechytne řádek, takže se každý vzácný zdroj
 * zabírá zvlášť a kompenzuje ručně.
 */

import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { Bindings } from "../index";
import { tymyDivaka } from "../auth/divak";
import { requireTeamOwnership } from "../auth/middleware";
import { oznaceniInzeratu } from "../incidents/bazar";
import { areClubsLinked, LINKED_CLUBS_ERRORS } from "../competition/club-links";
import { logger } from "../lib/logger";
import { mustSeason } from "../lib/season";
import { sendSystemSMS } from "../messaging/system-sms";
import { createNotification } from "../community/notifications";
import { ensureEquipmentRow, splitEquipmentRow } from "../equipment/equipment-service";
import { handDownGear } from "../services/u21-equipment";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  checkLevelUnlock,
  cumulativeInvestment,
  getBazarPriceBand,
  getBazarPriceCap,
  getLevelDescription,
  getPawnQuote,
  getRepairCost,
  getUpgradeEffectLabel,
  getUpgradeEffectNote,
  REPAIR_THRESHOLD,
  shopCostFromLevel,
  type EquipmentCategory,
} from "../equipment/equipment-generator";

export const equipmentMarketRouter = new Hono<{ Bindings: Bindings }>();

// Ownership explicitně, ne spoléháním na to, že gameRouter má překrývající se pattern.
// Kdo čte tenhle soubor, musí vidět, že je chráněný. (Middleware pouští GET dál — viz
// auth/middleware.ts:34 — proto GET níž záměrně nevrací nic soukromého jako rozpočet.)
equipmentMarketRouter.use("/teams/:teamId/equipment-market", requireTeamOwnership);
equipmentMarketRouter.use("/teams/:teamId/equipment-market/*", requireTeamOwnership);
equipmentMarketRouter.use("/teams/:teamId/equipment/pawn", requireTeamOwnership);

const LISTING_DAYS = 7;
const MODULE = "equipment-market";

/** U21 patří stejnému trenérovi, takže kontrolou vlastnictví projde. Její vybavení ale prodat ani zastavit nejde. */
const rejectU21 = createMiddleware<{ Bindings: Bindings }>(async (c, next) => {
  if (c.req.method !== "POST") return next();
  const team = await c.env.DB.prepare("SELECT team_type AS type FROM teams WHERE id = ?").bind(c.req.param("teamId")).first<{ type: string | null }>();
  return team?.type === "u21" ? c.json({ error: "Vybavení U21 prodat ani zastavit nejde." }, 400) : next();
});
equipmentMarketRouter.use("/teams/:teamId/equipment-market/*", rejectU21);
equipmentMarketRouter.use("/teams/:teamId/equipment/pawn", rejectU21);

/** Kategorie se interpoluje do SQL stringu (široká tabulka), takže whitelist je povinný. */
function isKnownCategory(value: unknown): value is EquipmentCategory {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

interface ListingRow {
  id: string;
  /** NULL = virtuální prodejce z okolního okresu, jméno je v seller_name. */
  team_id: string | null;
  league_id: string;
  category: string;
  level: number;
  condition_at_listing: number;
  price: number;
  status: string;
  expires_at: string | null;
  is_ai_listing: number;
  seller_name: string | null;
  incident_id: string | null;
}

interface BuyerContext {
  budget: number;
  league_id: string | null;
  reputation: number;
  game_date: string | null;
}

/**
 * Má tým zápas dnes nebo zítra?
 *
 * Dodávka (team_van) ovlivňuje absence přes fetchTeamCommuteMod, které se čte dvakrát:
 * v „den před" SMS (daily-tick) a znovu při simulaci zápasu. Kdyby se mezi tím změnila
 * úroveň dodávky, sestava v SMS by nesouhlasila s tou, co reálně nastoupí. Proto se
 * dodávka v zápasovém okně neprodává ani nekupuje.
 */
async function hasImminentMatch(db: D1Database, teamId: string, leagueId: string | null, gameDate: string | null): Promise<boolean> {
  if (!leagueId) return false;
  const base = gameDate ? new Date(gameDate) : new Date();
  if (Number.isNaN(base.getTime())) return false;

  const from = new Date(base); from.setUTCHours(0, 0, 0, 0);
  const to = new Date(base); to.setDate(to.getDate() + 1); to.setUTCHours(23, 59, 59, 999);

  const row = await db.prepare(
    `SELECT sc.id FROM season_calendar sc
      WHERE sc.league_id = ? AND sc.status = 'scheduled' AND sc.scheduled_at BETWEEN ? AND ?
        AND EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id AND (m.home_team_id = ? OR m.away_team_id = ?))
      LIMIT 1`
  ).bind(leagueId, from.toISOString(), to.toISOString(), teamId, teamId).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: MODULE }, "imminent match lookup", e); return null; });

  return !!row;
}

const VAN_LOCK_MESSAGE = "Dodávku nemůžeš prodat ani kupovat v den zápasu, kluci s ní počítají a sestava je už rozeslaná.";

/** Kolik odehraných zápasů a jaká je aktivní sezóna — vstup do kontroly nároku na level. */
async function fetchUnlockContext(db: D1Database, teamId: string): Promise<{ matchesPlayed: number; season: number }> {
  const [matchesRes, seasonRes] = await db.batch([
    db.prepare("SELECT COUNT(*) as cnt FROM matches WHERE (home_team_id = ? OR away_team_id = ?) AND status = 'simulated'").bind(teamId, teamId),
    db.prepare("SELECT number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1"),
  ]);
  return {
    matchesPlayed: (matchesRes.results[0] as { cnt: number } | undefined)?.cnt ?? 0,
    season: mustSeason((seasonRes.results[0] as { number: number } | undefined)?.number),
  };
}

// ── GET /api/teams/:teamId/equipment-market ──────────────────────────────────
// Nabídky z mojí ligy + moje inzeráty + historie prodejů.
// Rozpočet ZÁMĚRNĚ nevrací: requireTeamOwnership pouští GET bez kontroly, takže by
// šlo přečíst cizí rozpočet. Frontend ho stejně má z team-contextu.
equipmentMarketRouter.get("/teams/:teamId/equipment-market", async (c) => {
  const teamId = c.req.param("teamId");
  // Stejný důvod jako u rozpočtu výš: `:teamId` v URL si může kdokoli podvrhnout, takže
  // vlastnictví pro `oznaceniInzeratu` (kradené zboží, incidentId) se ověřuje ze session.
  const divak = (await tymyDivaka(c)).has(teamId) ? teamId : "";

  const me = await c.env.DB.prepare("SELECT league_id, reputation FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null; reputation: number }>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch team for market", e); return null; });
  if (!me) return c.json({ error: "Tým nenalezen" }, 404);

  const equip = await ensureEquipmentRow(c.env.DB, teamId);
  if (!equip) return c.json({ error: "Vybavení se nepodařilo načíst" }, 500);
  const { levels, conditions } = splitEquipmentRow(equip);

  const { matchesPlayed, season } = await fetchUnlockContext(c.env.DB, teamId);

  const [offersRes, mineRes, historyRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      // LEFT JOIN — virtuální prodejci z okolních okresů nemají řádek v teams.
      // Kradené zboží (incidenty) má `incident_id`; čí je, pozná jen okradený klub.
      // incident_status/category/revealed/police_success jdou do `lzeNahlasit` (spec 8, bazar-db.ts).
      `SELECT el.id, el.team_id, el.category, el.level, el.price, el.expires_at, el.created_at,
              el.condition_at_listing, el.is_ai_listing, el.seller_name, el.incident_id, t.name AS team_name,
              ci.team_id AS incident_team_id, ci.status AS incident_status, ci.category AS incident_category,
              ci.culprit_revealed AS incident_revealed, ci.police_success AS incident_police_success
         FROM equipment_listings el
         LEFT JOIN teams t ON el.team_id = t.id
         LEFT JOIN club_incidents ci ON ci.id = el.incident_id
        WHERE el.league_id = ? AND el.status = 'active'
          AND (el.team_id IS NULL OR el.team_id != ?)
        ORDER BY el.created_at DESC`
    ).bind(me.league_id ?? "", teamId),
    c.env.DB.prepare(
      "SELECT id, category, level, price, condition_at_listing, expires_at, created_at FROM equipment_listings WHERE team_id = ? AND status = 'active' ORDER BY created_at DESC"
    ).bind(teamId),
    c.env.DB.prepare(
      `SELECT el.category, el.level, el.status, el.sold_price, el.sold_condition, el.resolved_at, t.name AS buyer_name
         FROM equipment_listings el
         LEFT JOIN teams t ON el.buyer_team_id = t.id
        WHERE el.team_id = ? AND el.status IN ('sold','pawned','expired','withdrawn')
        ORDER BY el.resolved_at DESC LIMIT 20`
    ).bind(teamId),
  ]);

  // Živé stavy prodávajících jedním dotazem — JOIN výš vrací jen rowid, hodnoty musíme
  // vytáhnout z široké tabulky podle názvu sloupce, což se v SQL dělá blbě.
  const sellerIds = [...new Set((offersRes.results as Array<{ team_id: string | null }>)
    .map((r) => r.team_id).filter((id): id is string => !!id))];
  const sellerConditions = new Map<string, Record<string, unknown>>();
  if (sellerIds.length > 0) {
    const rows = await c.env.DB.prepare(
      `SELECT * FROM equipment WHERE team_id IN (${sellerIds.map(() => "?").join(",")})`
    ).bind(...sellerIds).all<Record<string, unknown>>()
      .catch((e) => { logger.warn({ module: MODULE }, "fetch seller equipment", e); return null; });
    for (const row of rows?.results ?? []) sellerConditions.set(row.team_id as string, row);
  }

  // Ozvučení z bazaru spadá pod společný strop zázemí stejně jako z obchodu. Zázemí
  // se načítá, jen když se takové vybavení v bazaru prodává.
  const { equipmentPurchaseAmenity, equipmentRaisesAmenity, loadAmenityInput } = await import("../season/amenity-outlook");
  const amenityInput = (offersRes.results as Array<{ category: string }>).some((r) => equipmentRaisesAmenity(r.category))
    ? await loadAmenityInput(c.env.DB, teamId)
    : null;

  const listings = (offersRes.results as Array<Record<string, unknown>>)
    .filter((row) => isKnownCategory(row.category))
    .map((row) => {
      const category = row.category as string;
      const level = row.level as number;
      const myLevel = levels[category] ?? 0;
      const isAi = !!(row.is_ai_listing as number);
      // Virtuální prodejce nemá řádek vybavení, takže stav zůstává na hodnotě
      // z inzerátu. U reálného klubu se čte živý — vybavení mu mezitím chátrá.
      const sellerRow = row.team_id ? sellerConditions.get(row.team_id as string) : undefined;
      const liveCondition = (sellerRow?.[`${category}_condition`] as number) ?? (row.condition_at_listing as number);
      const unlock = checkLevelUnlock(level, me.reputation, matchesPlayed, season);
      const shopPrice = shopCostFromLevel(category, myLevel, level);
      const amenity = myLevel < level
        ? equipmentPurchaseAmenity(category, level, liveCondition, levels, conditions, amenityInput)
        : null;

      let blockReason: string | null = null;
      if (myLevel >= level) blockReason = `Tohle už máš, úroveň ${myLevel}`;
      else if (unlock.locked) blockReason = unlock.reason ?? "Zatím na to nemáš nárok";

      const incidentId = (row.incident_id as string | null) ?? null;
      const incident = incidentId ? {
        status: row.incident_status as string,
        category: row.incident_category as string,
        odhalen: !!(row.incident_revealed as number),
        policieVysledek: (row.incident_police_success as number | null) ?? null,
      } : null;

      return {
        id: row.id as string,
        teamId: (row.team_id as string | null) ?? null,
        teamName: (row.team_name as string | null) ?? (row.seller_name as string | null) ?? "Klub z okolí",
        isAiListing: isAi,
        category,
        categoryLabel: CATEGORY_LABELS[category],
        level,
        levelDescription: getLevelDescription(category, level),
        effect: getUpgradeEffectLabel(category, level),
        effectNote: getUpgradeEffectNote(category, level),
        condition: liveCondition,
        conditionAtListing: row.condition_at_listing as number,
        price: row.price as number,
        expiresAt: row.expires_at as string,
        myLevel,
        shopPrice,
        savings: shopPrice - (row.price as number),
        repairCostAfterBuy: liveCondition < REPAIR_THRESHOLD ? getRepairCost(category, level, liveCondition) : 0,
        canBuy: blockReason === null,
        blockReason,
        lockDetail: unlock.locked ? unlock.detail : null,
        // Co koupě v tomhle stavu přidá spokojenosti po domácím zápase (jen ozvučení).
        ...(amenity ? { amenity } : {}),
        ...oznaceniInzeratu({
          teamId: (row.team_id as string | null) ?? null, isAiListing: isAi,
          incidentId, incidentTeamId: (row.incident_team_id as string | null) ?? null,
          category, level, incident,
        }, divak),
      };
    });

  const myListings = (mineRes.results as Array<Record<string, unknown>>).map((row) => {
    const category = row.category as string;
    return {
      id: row.id as string,
      category,
      categoryLabel: CATEGORY_LABELS[category] ?? category,
      level: row.level as number,
      price: row.price as number,
      condition: (equip[`${category}_condition`] as number) ?? (row.condition_at_listing as number),
      conditionAtListing: row.condition_at_listing as number,
      expiresAt: row.expires_at as string,
    };
  });

  const history = (historyRes.results as Array<Record<string, unknown>>).map((row) => ({
    category: row.category as string,
    categoryLabel: CATEGORY_LABELS[row.category as string] ?? (row.category as string),
    level: row.level as number,
    status: row.status as string,
    soldPrice: (row.sold_price as number) ?? null,
    soldCondition: (row.sold_condition as number) ?? null,
    resolvedAt: (row.resolved_at as string) ?? null,
    buyerName: (row.buyer_name as string) ?? null,
  }));

  return c.json({ listings, myListings, history });
});

// ── POST /api/teams/:teamId/equipment-market/list ────────────────────────────
equipmentMarketRouter.post("/teams/:teamId/equipment-market/list", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ category?: string; price?: number }>().catch(() => ({}) as { category?: string; price?: number });

  if (!isKnownCategory(body.category)) return c.json({ error: "Neznámá kategorie vybavení" }, 400);
  const category = body.category;

  if (!Number.isInteger(body.price) || (body.price as number) <= 0) {
    return c.json({ error: "Cena musí být celé kladné číslo" }, 400);
  }
  const price = body.price as number;

  const team = await c.env.DB.prepare("SELECT league_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null }>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch team for listing", e); return null; });
  if (!team) return c.json({ error: "Tým nenalezen" }, 404);
  if (!team.league_id) return c.json({ error: "Tvůj tým zatím není zařazený do ligy" }, 400);

  const equip = await ensureEquipmentRow(c.env.DB, teamId);
  if (!equip) return c.json({ error: "Vybavení se nepodařilo načíst" }, 500);

  const level = (equip[category] as number) ?? 0;
  if (level <= 0) return c.json({ error: `${CATEGORY_LABELS[category]} nemáš, není co prodávat` }, 400);
  const condition = (equip[`${category}_condition`] as number) ?? 50;

  if (category === "team_van") {
    const teamClock = await c.env.DB.prepare("SELECT game_date FROM teams WHERE id = ?")
      .bind(teamId).first<{ game_date: string | null }>()
      .catch((e) => { logger.warn({ module: MODULE }, "fetch game_date for van listing guard", e); return null; });
    if (await hasImminentMatch(c.env.DB, teamId, team.league_id, teamClock?.game_date ?? null)) {
      return c.json({ error: VAN_LOCK_MESSAGE }, 400);
    }
  }

  // Horní strop: jeden a půl ceny nového vybavení. Bez něj šla přes inzerát za nesmyslnou
  // cenu přelít libovolná částka mezi kluby (kupec, který chce poslat peníze, se najde).
  const cap = getBazarPriceCap(category, level);
  if (price > cap) {
    return c.json({
      error: `Nejvýš ${cap.toLocaleString("cs")} Kč. Víc než jeden a půl ceny nového vybavení bazar nevezme.`,
    }, 400);
  }

  // Spodní mez musí zůstat: zastavárna je jediné místo, kde peníze vznikají.
  // Kdyby šlo vystavit pod její výkup, dá se levně koupit, hned zastavit a vyrobit
  // peníze z ničeho. Proto se mez rovná právě tomu, co zastavárna dá při stavu 100 %.
  const band = getBazarPriceBand(category, level, condition);
  if (price < band.min) {
    return c.json({
      error: `Míň než ${band.min.toLocaleString("cs")} Kč nedává smysl, tolik za to dá zastavárna.`,
      band,
    }, 400);
  }

  // REÁLNÝ čas, ne herní — schválně, shodně s transfer_listings (game.ts) a s tím,
  // jak inzeráty expiruje daily-tick. Herní čas se mezi ligami rozchází kvůli
  // game_clock.offset_days, takže by inzeráty expirovaly hned nebo nikdy.
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + LISTING_DAYS);

  const listingId = crypto.randomUUID();
  try {
    await c.env.DB.prepare(
      "INSERT INTO equipment_listings (id, team_id, league_id, category, level, condition_at_listing, price, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(listingId, teamId, team.league_id, category, level, condition, price, expiresAt.toISOString()).run();
  } catch (e) {
    // Partial unique index — druhý aktivní inzerát na stejnou kategorii neprojde.
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("UNIQUE")) return c.json({ error: `${CATEGORY_LABELS[category]} už v bazaru máš` }, 409);
    logger.error({ module: MODULE }, `insert listing failed team=${teamId} cat=${category}`, e);
    return c.json({ error: "Inzerát se nepodařilo vytvořit" }, 500);
  }

  return c.json({ ok: true, listingId, price, expiresAt: expiresAt.toISOString() });
});

// ── DELETE /api/teams/:teamId/equipment-market/:listingId ────────────────────
equipmentMarketRouter.delete("/teams/:teamId/equipment-market/:listingId", async (c) => {
  const teamId = c.req.param("teamId");
  const listingId = c.req.param("listingId");

  const res = await c.env.DB.prepare(
    "UPDATE equipment_listings SET status = 'withdrawn', resolved_at = ? WHERE id = ? AND team_id = ? AND status = 'active'"
  ).bind(new Date().toISOString(), listingId, teamId).run()
    .catch((e) => { logger.warn({ module: MODULE }, "withdraw listing", e); return null; });

  if (!res || res.meta.changes === 0) return c.json({ error: "Nabídka už není aktivní" }, 409);
  return c.json({ ok: true });
});

// ── POST /api/teams/:teamId/equipment/pawn ───────────────────────────────────
equipmentMarketRouter.post("/teams/:teamId/equipment/pawn", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ category?: string }>().catch(() => ({}) as { category?: string });

  if (!isKnownCategory(body.category)) return c.json({ error: "Neznámá kategorie vybavení" }, 400);
  const category = body.category;

  const equip = await ensureEquipmentRow(c.env.DB, teamId);
  if (!equip) return c.json({ error: "Vybavení se nepodařilo načíst" }, 500);

  const level = (equip[category] as number) ?? 0;
  if (level <= 0) return c.json({ error: `${CATEGORY_LABELS[category]} nemáš, není co prodávat` }, 400);
  const condition = (equip[`${category}_condition`] as number) ?? 50;

  // Vystavené vybavení se nezastavuje potichu — zastavárna dá vždycky míň než
  // spodní mez bazaru, takže by hráč nepozorovaně prodělal. Ať to nejdřív stáhne.
  const listed = await c.env.DB.prepare(
    "SELECT price FROM equipment_listings WHERE team_id = ? AND category = ? AND status = 'active'"
  ).bind(teamId, category).first<{ price: number }>()
    .catch((e) => { logger.warn({ module: MODULE }, "check active listing before pawn", e); return null; });
  if (listed) {
    return c.json({
      error: `${CATEGORY_LABELS[category]} máš v bazaru za ${listed.price.toLocaleString("cs")} Kč. Zastavárna dá jen ${getPawnQuote(category, level, condition).toLocaleString("cs")} Kč, nejdřív stáhni inzerát.`,
    }, 400);
  }

  const team = await c.env.DB.prepare("SELECT league_id, game_date FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null; game_date: string | null }>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch team for pawn", e); return null; });

  if (category === "team_van" && await hasImminentMatch(c.env.DB, teamId, team?.league_id ?? null, team?.game_date ?? null)) {
    return c.json({ error: VAN_LOCK_MESSAGE }, 400);
  }

  const payout = getPawnQuote(category, level, condition);

  // Guard na level I stav: dvojklik projde jen jednou a mezi zobrazenou kvótou
  // a zápisem nesmí zasáhnout noční degradace, jinak by vyplacená částka nesouhlasila.
  const taken = await c.env.DB.prepare(
    `UPDATE equipment SET ${category} = 0, ${category}_condition = 50
      WHERE team_id = ? AND ${category} = ? AND ${category}_condition = ?`
  ).bind(teamId, level, condition).run()
    .catch((e) => { logger.error({ module: MODULE }, `pawn take failed team=${teamId} cat=${category}`, e); return null; });

  if (!taken || taken.meta.changes === 0) {
    return c.json({ error: "Stav vybavení se mezitím změnil, načti stránku znovu" }, 409);
  }

  // Zboží je odebrané, teprve teď se platí. Opačné pořadí by při souběhu vyplatilo dvakrát.
  const { recordTransaction } = await import("../season/finance-processor");
  const gameDate = team?.game_date ?? new Date().toISOString();
  const balanceAfter = await recordTransaction(
    c.env.DB, teamId, "equipment_pawn", payout,
    `Zastavárna: ${CATEGORY_LABELS[category]} (úroveň ${level}, stav ${condition} %)`, gameDate,
  );

  await c.env.DB.batch([
    // Historie „co jsem prodal" — pawned řádky nikdy nebyly aktivní, proto expires_at NULL.
    c.env.DB.prepare(
      "INSERT INTO equipment_listings (id, team_id, league_id, category, level, condition_at_listing, price, status, sold_price, sold_condition, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pawned', ?, ?, ?)"
    ).bind(crypto.randomUUID(), teamId, team?.league_id ?? "", category, level, condition, payout, payout, condition, new Date().toISOString()),
    // Inzerát na tuhle kategorii už nemá krytí.
    c.env.DB.prepare(
      "UPDATE equipment_listings SET status = 'withdrawn', resolved_at = ? WHERE team_id = ? AND category = ? AND status = 'active'"
    ).bind(new Date().toISOString(), teamId, category),
  ]).catch((e) => logger.warn({ module: MODULE }, "pawn bookkeeping", e));

  return c.json({ ok: true, category, level, payout, balanceAfter });
});

// ── POST /api/teams/:teamId/equipment-market/:listingId/nahlasit ─────────────
// Okradený klub nahlásí inzerát se svým kradeným zbožím policii (incidenty, spec 8).
equipmentMarketRouter.post("/teams/:teamId/equipment-market/:listingId/nahlasit", async (c) => {
  const { nahlasKradeneZbozi } = await import("../incidents/bazar-db");
  const v = await nahlasKradeneZbozi(c.env, c.req.param("teamId"), c.req.param("listingId"));
  return v.ok ? c.json(v) : c.json({ error: v.chyba }, v.kod);
});

// ── POST /api/teams/:teamId/equipment-market/:listingId/buy ──────────────────
equipmentMarketRouter.post("/teams/:teamId/equipment-market/:listingId/buy", async (c) => {
  const teamId = c.req.param("teamId");
  const listingId = c.req.param("listingId");
  const now = new Date().toISOString();

  const listing = await c.env.DB.prepare(
    "SELECT id, team_id, league_id, category, level, condition_at_listing, price, status, expires_at, is_ai_listing, seller_name, incident_id FROM equipment_listings WHERE id = ?"
  ).bind(listingId).first<ListingRow>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch listing for buy", e); return null; });

  if (!listing) return c.json({ error: "Nabídka neexistuje" }, 404);
  if (listing.status !== "active") return c.json({ error: "Nabídka už není aktivní" }, 409);
  if (listing.expires_at && listing.expires_at < now) return c.json({ error: "Nabídka vypršela" }, 409);
  if (listing.team_id === teamId) return c.json({ error: "Vlastní nabídku koupit nemůžeš" }, 400);
  // Kluby se stejným majitelem si přes bazar peníze neposílají, stejně jako přes přestupy.
  if (listing.team_id && await areClubsLinked(c.env.DB, teamId, listing.team_id)) {
    return c.json({ error: LINKED_CLUBS_ERRORS.bazaar }, 403);
  }

  // Kategorie jde z DB rovnou do SQL stringu — whitelist podruhé, nezávisle na vstupu z requestu.
  if (!isKnownCategory(listing.category)) {
    logger.error({ module: MODULE }, `listing ${listingId} má neznámou kategorii "${listing.category}"`);
    return c.json({ error: "Poškozený záznam nabídky" }, 500);
  }
  const category = listing.category;
  // Starší inzerát mohl vzniknout, než strop ceny platil.
  if (listing.price > getBazarPriceCap(category, listing.level)) {
    return c.json({ error: "Cena je nad stropem bazaru, tenhle inzerát koupit nejde." }, 400);
  }

  const buyer = await c.env.DB.prepare("SELECT budget, league_id, reputation, game_date FROM teams WHERE id = ?")
    .bind(teamId).first<BuyerContext>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch buyer", e); return null; });
  if (!buyer) return c.json({ error: "Tým nenalezen" }, 404);
  if (buyer.league_id !== listing.league_id) return c.json({ error: "Nabídka je z jiné ligy" }, 403);

  const buyerEquip = await ensureEquipmentRow(c.env.DB, teamId);
  if (!buyerEquip) return c.json({ error: "Vybavení se nepodařilo načíst" }, 500);
  const myLevel = (buyerEquip[category] as number) ?? 0;
  const myCondition = (buyerEquip[`${category}_condition`] as number) ?? 50;
  if (myLevel >= listing.level) {
    return c.json({ error: `${CATEGORY_LABELS[category]} už máš na úrovni ${myLevel}` }, 400);
  }

  const { matchesPlayed, season } = await fetchUnlockContext(c.env.DB, teamId);
  const unlock = checkLevelUnlock(listing.level, buyer.reputation, matchesPlayed, season);
  if (unlock.locked) {
    return c.json({ error: unlock.reason ?? "Na tuhle úroveň zatím nemáš nárok", lockDetail: unlock.detail, lockHint: unlock.hint }, 400);
  }

  if (category === "team_van") {
    if (await hasImminentMatch(c.env.DB, teamId, buyer.league_id, buyer.game_date)) {
      return c.json({ error: VAN_LOCK_MESSAGE }, 400);
    }
  }

  // Virtuální prodejce z okolního okresu nemá řádek v teams ani v equipment —
  // nemá se komu co odebírat a nemá kdo dostat peníze. Ty ze hry prostě odejdou,
  // stejně jako při nákupu virtuálního hráče na přestupovém trhu.
  const isVirtualSeller = !listing.team_id;
  let sellerCondition = listing.condition_at_listing;

  if (!isVirtualSeller) {
    const seller = await c.env.DB.prepare("SELECT * FROM equipment WHERE team_id = ?")
      .bind(listing.team_id).first<Record<string, unknown>>()
      .catch((e) => { logger.warn({ module: MODULE }, "fetch seller equipment", e); return null; });
    const sellerLevel = (seller?.[category] as number) ?? 0;
    sellerCondition = (seller?.[`${category}_condition`] as number) ?? listing.condition_at_listing;

    if (sellerLevel !== listing.level) {
      await c.env.DB.prepare("UPDATE equipment_listings SET status = 'withdrawn', resolved_at = ? WHERE id = ? AND status = 'active'")
        .bind(now, listingId).run().catch((e) => logger.warn({ module: MODULE }, "auto-withdraw stale listing", e));
      return c.json({ error: "Prodávající vybavení mezitím změnil, nabídka byla stažena" }, 409);
    }
  }

  if (buyer.budget < listing.price) return c.json({ error: "Nedostatek peněz" }, 400);

  // ── P1: zabrat inzerát. Jediný vítěz mezi souběžnými kupci. ───────────────
  const claimed = await c.env.DB.prepare(
    "UPDATE equipment_listings SET status = 'sold', buyer_team_id = ?, sold_price = ?, sold_condition = ?, resolved_at = ? WHERE id = ? AND status = 'active'"
  ).bind(teamId, listing.price, sellerCondition, now, listingId).run()
    .catch((e) => { logger.error({ module: MODULE }, `P1 claim failed listing=${listingId}`, e); return null; });

  if (!claimed || claimed.meta.changes === 0) {
    return c.json({ error: "Nabídku právě koupil někdo jiný" }, 409);
  }
  // Od téhle chvíle je každý další neúspěch potřeba kompenzovat.
  const rollbackListing = async () => {
    await c.env.DB.prepare(
      "UPDATE equipment_listings SET status = 'active', buyer_team_id = NULL, sold_price = NULL, sold_condition = NULL, resolved_at = NULL WHERE id = ?"
    ).bind(listingId).run().catch((e) => logger.error({ module: MODULE }, `rollback P1 failed listing=${listingId}`, e));
  };

  // ── P2: odebrat prodávajícímu. Prohraje proti zastavárně i upgradu. ───────
  // U virtuálního prodejce se přeskakuje — žádné vybavení v databázi nemá.
  if (!isVirtualSeller) {
    const removed = await c.env.DB.prepare(
      `UPDATE equipment SET ${category} = 0, ${category}_condition = 50 WHERE team_id = ? AND ${category} = ?`
    ).bind(listing.team_id, listing.level).run()
      .catch((e) => { logger.error({ module: MODULE }, `P2 remove failed listing=${listingId}`, e); return null; });

    if (!removed || removed.meta.changes === 0) {
      await rollbackListing();
      return c.json({ error: "Prodávající vybavení mezitím prodal jinam" }, 409);
    }
  }
  const rollbackSeller = async () => {
    if (isVirtualSeller) return;
    await c.env.DB.prepare(
      `UPDATE equipment SET ${category} = ?, ${category}_condition = ? WHERE team_id = ? AND ${category} = 0`
    ).bind(listing.level, sellerCondition, listing.team_id).run()
      .catch((e) => logger.error({ module: MODULE }, `rollback P2 failed listing=${listingId}`, e));
  };

  // ── P3: přidat kupujícímu. Guard proti upgradu z jiného tabu. ─────────────
  const granted = await c.env.DB.prepare(
    `UPDATE equipment SET ${category} = ?, ${category}_condition = ? WHERE team_id = ? AND ${category} < ?`
  ).bind(listing.level, sellerCondition, teamId, listing.level).run()
    .catch((e) => { logger.error({ module: MODULE }, `P3 grant failed listing=${listingId}`, e); return null; });

  if (!granted || granted.meta.changes === 0) {
    await rollbackSeller();
    await rollbackListing();
    return c.json({ error: "Mezitím sis tuhle úroveň pořídil sám" }, 409);
  }
  const rollbackBuyer = async () => {
    await c.env.DB.prepare(
      `UPDATE equipment SET ${category} = ?, ${category}_condition = ? WHERE team_id = ?`
    ).bind(myLevel, myCondition, teamId).run()
      .catch((e) => logger.error({ module: MODULE }, `rollback P3 failed listing=${listingId}`, e));
  };

  // ── P4: strhnout peníze. recordTransaction tu nejde — dělá nepodmíněné +=, ─
  // takže dva souběžné nákupy by rozpočet srazily do mínusu.
  const debited = await c.env.DB.prepare(
    "UPDATE teams SET budget = budget - ? WHERE id = ? AND budget >= ? RETURNING budget"
  ).bind(listing.price, teamId, listing.price).first<{ budget: number }>()
    .catch((e) => { logger.error({ module: MODULE }, `P4 debit failed listing=${listingId}`, e); return null; });

  if (!debited) {
    await rollbackBuyer();
    await rollbackSeller();
    await rollbackListing();
    return c.json({ error: "Nedostatek peněz" }, 400);
  }

  // ── P5: nepodmíněné dopisy. Nemůžou half-failnout, jdou v jednom batchi. ──
  const sellerRow = isVirtualSeller ? null : await c.env.DB.prepare("SELECT name, budget, game_date, user_id FROM teams WHERE id = ?")
    .bind(listing.team_id).first<{ name: string; budget: number; game_date: string | null; user_id: string }>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch seller team for bookkeeping", e); return null; });
  // Virtuální klub ani AI klub zprávy nečte a virtuální navíc nemá kam dostat peníze.
  const notifySeller = !isVirtualSeller && sellerRow?.user_id !== "ai";
  const buyerRow = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?")
    .bind(teamId).first<{ name: string }>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch buyer team name", e); return null; });

  const label = CATEGORY_LABELS[category];
  const desc = `${label} (úroveň ${listing.level}, stav ${sellerCondition} %)`;
  const sellerName = sellerRow?.name ?? listing.seller_name ?? "klubu z okolí";

  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date) VALUES (?, ?, 'equipment_purchase', ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), teamId, -listing.price, debited.budget, `Bazar, nákup: ${desc}`, listingId, buyer.game_date ?? now),
    // Peníze dostane jen reálný klub. U virtuálního odejdou ze hry — stejně jako
    // při nákupu virtuálního hráče na přestupovém trhu.
    ...(isVirtualSeller ? [] : [
      c.env.DB.prepare("UPDATE teams SET budget = budget + ? WHERE id = ?").bind(listing.price, listing.team_id),
      c.env.DB.prepare(
        "INSERT INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date) VALUES (?, ?, 'equipment_sale', ?, ?, ?, ?, ?)"
      ).bind(crypto.randomUUID(), listing.team_id, listing.price, (sellerRow?.budget ?? 0) + listing.price, `Bazar, prodej: ${desc}`, listingId, sellerRow?.game_date ?? now),
    ]),
  ]).catch((e) => logger.error({ module: MODULE }, `P5 bookkeeping failed listing=${listingId} buyer=${teamId} seller=${listing.team_id ?? "virtual"}`, e));

  // Zaplaceno. Kus, který klub měl doteď, převezme U21, když je lepší než ten její.
  const handedDown = await handDownGear(c.env.DB, teamId, category, { level: myLevel, condition: myCondition });

  // ── P6: notifikace, fire-and-forget ──────────────────────────────────────
  const priceCz = listing.price.toLocaleString("cs");
  // Kradené zboží (incidenty, spec 8, M4): kupec neví, že jde o inzerát s ukradenou věcí,
  // ale „soukromník" v textu odpovídá štítku, který inzerát měl v bazaru.
  const buyerSmsText = listing.incident_id
    ? `🚚 Dovezli to od soukromníka (${sellerName}): ${desc}.`
    : `🚚 Dovezli to z ${sellerName}: ${desc}.`;
  await Promise.all([
    sendSystemSMS(c.env.DB, teamId, "Kustod",
      buyerSmsText +
      (sellerCondition < REPAIR_THRESHOLD ? ` Chce to opravit, oprava za ${getRepairCost(category, listing.level, sellerCondition).toLocaleString("cs")} Kč.` : ""))
      .catch((e) => logger.warn({ module: MODULE }, "sms buyer", e)),
    ...(notifySeller && listing.team_id ? [
      sendSystemSMS(c.env.DB, listing.team_id, "Kustod",
        `💰 Prodáno! ${desc} si odvezli z ${buyerRow?.name ?? "jiného klubu"}. Na účtu máš o ${priceCz} Kč víc.`)
        .catch((e) => logger.warn({ module: MODULE }, "sms seller", e)),
      createNotification(c.env.DB, listing.team_id, "event", "Vybavení prodáno",
        `${label} za ${priceCz} Kč`, "/vybaveni?tab=bazar", c.env)
        .catch((e) => logger.warn({ module: MODULE }, "notify seller", e)),
    ] : []),
  ]);

  // ── P7: kradené zboží (incidenty, spec 8). Okradený klub si ho koupil zpátky, nebo se o nákupu dozví.
  if (listing.incident_id) {
    const { poNakupuKradeneho } = await import("../incidents/bazar-db");
    await poNakupuKradeneho(c.env, {
      incidentId: listing.incident_id, kategorie: category, uroven: listing.level,
      kupecTeamId: teamId, kupecNazev: buyerRow?.name ?? "jiný klub", gameDate: buyer.game_date ?? now,
    }).catch((e) => logger.warn({ module: MODULE }, `po nákupu kradeného zboží listing=${listingId}`, e));
  }

  return c.json({
    ok: true,
    category,
    handedDown,
    categoryLabel: label,
    level: listing.level,
    condition: sellerCondition,
    price: listing.price,
    balanceAfter: debited.budget,
    repairCost: sellerCondition < REPAIR_THRESHOLD ? getRepairCost(category, listing.level, sellerCondition) : 0,
  });
});
