/**
 * Závazný nákup s pozdějším příchodem hráče (spec 2026-12-29).
 *
 * Kupec zaplatí hned při dohodě, hráč ale do domluveného dne trénuje a hraje u prodávajícího,
 * který mu platí mzdu. V databázi je to hráč na soupisce prodávajícího s `loan_from_team_id`
 * = kupec: tím pro něj samy platí zákazy hostujícího hráče (prodej, výměna, propuštění, souboje
 * na konci sezóny). Druh dohody drží `loan_agreements.deal_kind = 'delayed_transfer'`, kde je
 * lender = soupiska kupce, borrower = klub prodávajícího, until = den příchodu a fee = cena.
 *
 * Smlouvy, procenta třetím klubům, výchovné a vztahy v kabině se mění až při příchodu. Když
 * hráč mezitím skončí s fotbalem nebo zmizí, vrátí se kupci všechno, co zaplatil, a není co
 * dalšího vracet.
 */

import {
  ARRIVAL_AFTER_SEASON, arrivalError, arrivalLabel, arrivalWindow, parseArrival, dayInWords, type ArrivalWindow,
} from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { mustSeason } from "../lib/season";

const M = "delayed-arrival";
export const DELAYED_DEAL = "delayed_transfer";

/** Stačí databáze a klíče pro push: volá se i mimo požadavek (denní zpracování, převzetí klubu). */
export type ArrivalEnv = Pick<Bindings, "DB"> & Partial<Pick<Bindings, "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT">>;

interface DelayedDealRow {
  id: string;
  offer_id: string | null;
  player_id: string;
  /** Soupiska kupce, na kterou hráč přijde (áčko, nebo U21). */
  lender_team_id: string;
  /** Klub prodávajícího, u kterého do té doby hraje. */
  borrower_team_id: string;
  fee: number;
  buyer_fee: number;
  seller_levy: number;
  started_at: string;
  until: string;
  arrives_after_season: number;
}

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
/** Příchod se vyřizuje ráno v den termínu, denní zpracování má herní čas 16:00 UTC. */
const untilOf = (day: string) => `${day}T12:00:00.000Z`;
const dayAfter = (iso: string) => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const crowns = (v: number) => `${v.toLocaleString("cs-CZ")} Kč`;

/** „do 10. listopadu“ / „do konce sezóny“ */
export function stayLabel(until: string, afterSeason: boolean): string {
  return afterSeason ? "do konce sezóny" : `do ${dayInWords(until)}`;
}

/** „10. listopadu“ / „po sezóně“ */
export function arrivalDayLabel(until: string, afterSeason: boolean): string {
  return afterSeason ? arrivalLabel(ARRIVAL_AFTER_SEASON) : dayInWords(until);
}

// ═══ Domluva termínu ═══

/** Kdy jde příchod mezi dvěma kluby domluvit; `null` = jen hned (konec sezóny, nebo některý klub nevede člověk). */
export async function arrivalWindowFor(db: D1Database, sellerClubTeamId: string, buyerClubTeamId: string): Promise<ArrivalWindow | null> {
  const rows = await db.prepare("SELECT id, user_id, game_date, season_end FROM teams WHERE id IN (?, ?)")
    .bind(sellerClubTeamId, buyerClubTeamId)
    .all<{ id: string; user_id: string | null; game_date: string | null; season_end: string | null }>();
  if (rows.results.some((r) => r.user_id === "ai")) return null;
  const seller = rows.results.find((r) => r.id === sellerClubTeamId);
  return seller ? arrivalWindow(seller.game_date ?? new Date().toISOString(), seller.season_end) : null;
}

/** Kdy jde domluvit příchod u inzerátů klubů, které vede člověk (klíč je klub z inzerátu). */
export async function marketArrivalWindows(db: D1Database): Promise<Map<string, ArrivalWindow>> {
  const rows = await db.prepare(
    `SELECT DISTINCT t.id, t.game_date, t.season_end FROM transfer_listings tl JOIN teams t ON t.id = tl.team_id
      WHERE tl.status = 'active' AND COALESCE(tl.is_ai_listing, 0) = 0 AND COALESCE(tl.deal_type, 'transfer') != 'loan' AND t.user_id != 'ai'`,
  ).all<{ id: string; game_date: string | null; season_end: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "termíny příchodu na trhu", e); return { results: [] as Array<{ id: string; game_date: string | null; season_end: string | null }> }; });
  const windows = new Map<string, ArrivalWindow>();
  for (const r of rows.results) {
    const window = arrivalWindow(r.game_date ?? new Date().toISOString(), r.season_end);
    if (window) windows.set(r.id, window);
  }
  return windows;
}

/**
 * Termín z požadavku a důvod, proč domluvit nejde. `agreed` je termín, který na stole už ležel:
 * nezměněný se znovu nekontroluje, jinak by protinávrh jen na cenu padal na tom, že se den blíží.
 */
export async function checkArrivalTerm(db: D1Database, value: unknown, deal: {
  sellerClubTeamId: string; buyerClubTeamId: string; offerType: string; isBuyout?: boolean; hasSwap: boolean;
  playerStatus?: string | null; agreed?: string | null;
}): Promise<{ arrival: string | null } | { error: string }> {
  const parsed = value === undefined && deal.agreed ? { ok: true as const, arrival: deal.agreed } : parseArrival(value);
  if (!parsed.ok) return { error: "Neplatný den příchodu hráče." };
  const { arrival } = parsed;
  if (!arrival) return { arrival: null };
  if (deal.offerType === "loan") return { error: "Pozdější příchod jde domluvit jen u přestupu." };
  if (deal.isBuyout) return { error: "Hráč už u tebe hraje, odkup platí hned." };
  if (deal.hasSwap) return { error: "S výměnou hráčů pozdější příchod domluvit nejde." };
  if (arrival === deal.agreed) return { arrival };
  if (deal.playerStatus === "quit") return { error: "Hráč přestal chodit na tréninky, koupit ho jde jen hned." };
  const owners = await db.prepare("SELECT 1 AS ai FROM teams WHERE id IN (?, ?) AND user_id = 'ai' LIMIT 1")
    .bind(deal.sellerClubTeamId, deal.buyerClubTeamId).first();
  if (owners) return { error: "AI klub o pozdějším příchodu nejedná, hráč může přijít jen hned." };
  const error = arrivalError(arrival, await arrivalWindowFor(db, deal.sellerClubTeamId, deal.buyerClubTeamId));
  return error ? { error } : { arrival };
}

/**
 * Den příchodu při přijetí nabídky. `null` = hned: termín nebyl, už nastal, nebo mezitím
 * skončila sezóna, na jejíž konec se čekalo.
 */
export async function resolveArrival(
  db: D1Database, arrival: string | null | undefined, sellerClubTeamId: string, offerId: string,
): Promise<{ until: string; afterSeason: boolean } | null> {
  if (!arrival) return null;
  const seller = await db.prepare("SELECT game_date, season_start, season_end FROM teams WHERE id = ?").bind(sellerClubTeamId)
    .first<{ game_date: string | null; season_start: string | null; season_end: string | null }>();
  const today = (seller?.game_date ?? new Date().toISOString()).slice(0, 10);
  if (arrival !== ARRIVAL_AFTER_SEASON) return arrival > today ? { until: untilOf(arrival), afterSeason: false } : null;
  if (!seller?.season_end || seller.season_end.slice(0, 10) < today) return null;
  // Domluva „po sezóně“ z minulé sezóny: ta sezóna už skončila.
  const proposed = await db.prepare("SELECT MAX(created_at) AS at FROM transfer_offer_events WHERE offer_id = ? AND arrival = ?")
    .bind(offerId, ARRIVAL_AFTER_SEASON).first<{ at: string | null }>();
  if (proposed?.at && seller.season_start && seller.season_start.slice(0, 10) > proposed.at.slice(0, 10)) return null;
  return { until: untilOf(dayAfter(seller.season_end)), afterSeason: true };
}

/** Zápis dohody. Patří do stejné dávky jako peníze: hráč bez záznamu by se bral jako obyčejné hostování. */
export function insertDelayedDealStmts(db: D1Database, deal: {
  offerId: string; playerId: string; buyerRosterTeamId: string; sellerClubTeamId: string; price: number;
  buyerFee: number; sellerLevy: number; startedAt: string; until: string; afterSeason: boolean;
}): D1PreparedStatement[] {
  const now = nowIso();
  return [
    db.prepare("UPDATE loan_agreements SET status = 'ended', ended_at = ? WHERE player_id = ? AND status = 'active'").bind(now, deal.playerId),
    db.prepare(
      `INSERT INTO loan_agreements (id, offer_id, player_id, lender_team_id, borrower_team_id, playing_time, fee, started_at, until,
         deal_kind, arrives_after_season, buyer_fee, seller_levy, created_at)
       VALUES (?, ?, ?, ?, ?, 'none', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), deal.offerId, deal.playerId, deal.buyerRosterTeamId, deal.sellerClubTeamId, deal.price,
      deal.startedAt, deal.until, DELAYED_DEAL, deal.afterSeason ? 1 : 0, deal.buyerFee, deal.sellerLevy, now),
  ];
}

// ═══ Kdo čeká na příchod ═══

/** Podmínka do WHERE: hráč `p` není prodaný s pozdějším příchodem (`loan_from_team_id` u něj hostování neznamená). */
export const NOT_SOLD_AHEAD_SQL = `AND NOT EXISTS (SELECT 1 FROM loan_agreements la
  WHERE la.player_id = p.id AND la.status = 'active' AND la.deal_kind = '${DELAYED_DEAL}')`;

export interface DelayedDealInfo {
  agreementId: string;
  offerId: string | null;
  playerId: string;
  buyerClubTeamId: string;
  buyerName: string;
  sellerClubTeamId: string;
  sellerName: string;
  /** Den příchodu (ISO, herní čas). */
  until: string;
  afterSeason: boolean;
  price: number;
}

const INFO_SQL = `SELECT la.id, la.offer_id, la.player_id, la.until, la.arrives_after_season, la.fee,
    buyer.id AS buyer_id, buyer.name AS buyer_name, seller.id AS seller_id, seller.name AS seller_name
  FROM loan_agreements la
  JOIN teams roster ON roster.id = la.lender_team_id
  JOIN teams buyer ON buyer.id = COALESCE(roster.parent_team_id, roster.id)
  JOIN teams seller ON seller.id = la.borrower_team_id
  WHERE la.status = 'active' AND la.deal_kind = '${DELAYED_DEAL}'`;

interface InfoRow {
  id: string; offer_id: string | null; player_id: string; until: string; arrives_after_season: number; fee: number;
  buyer_id: string; buyer_name: string; seller_id: string; seller_name: string;
}

function toInfo(r: InfoRow): DelayedDealInfo {
  return {
    agreementId: r.id, offerId: r.offer_id, playerId: r.player_id, buyerClubTeamId: r.buyer_id, buyerName: r.buyer_name,
    sellerClubTeamId: r.seller_id, sellerName: r.seller_name, until: r.until, afterSeason: r.arrives_after_season === 1, price: r.fee,
  };
}

/**
 * Běžící dohoda o pozdějším příchodu hráče, nebo null. Stojí na ní zákazy, proto chybu databáze
 * nepolyká: jinak by výpadek dotazu znamenal „hráč prodaný není“ a akce by prošla.
 */
export async function delayedDealOf(db: D1Database, playerId: string): Promise<DelayedDealInfo | null> {
  const row = await db.prepare(`${INFO_SQL} AND la.player_id = ? LIMIT 1`).bind(playerId).first<InfoRow>();
  return row ? toInfo(row) : null;
}

/** Totéž jen pro zobrazení (profil, jednání, zprávy hráče): bez dohody se stránka ukáže i při chybě dotazu. */
export async function delayedDealForDisplay(db: D1Database, playerId: string): Promise<DelayedDealInfo | null> {
  return delayedDealOf(db, playerId)
    .catch((e) => { logger.warn({ module: M }, `dohoda o příchodu hráče ${playerId}`, e); return null; });
}

/** Dohody klubu: koho čeká a kdo mu odejde. */
export async function delayedDealsOfClub(db: D1Database, clubTeamId: string): Promise<{ incoming: DelayedDealInfo[]; outgoing: DelayedDealInfo[] }> {
  const rows = await db.prepare(`${INFO_SQL} AND (buyer.id = ? OR seller.id = ?) ORDER BY la.until`).bind(clubTeamId, clubTeamId).all<InfoRow>()
    .catch((e) => { logger.warn({ module: M }, `dohody o příchodu klubu ${clubTeamId}`, e); return { results: [] as InfoRow[] }; });
  const deals = rows.results.map(toInfo);
  return { incoming: deals.filter((d) => d.buyerClubTeamId === clubTeamId), outgoing: deals.filter((d) => d.sellerClubTeamId === clubTeamId) };
}

/** Proč s hráčem nejde obchodovat, když už je prodaný; `null` = žádná taková dohoda neběží. */
export async function soldPlayerError(db: D1Database, playerId: string, viewerClubTeamId?: string | null): Promise<string | null> {
  const deal = await delayedDealOf(db, playerId);
  if (!deal) return null;
  const day = arrivalDayLabel(deal.until, deal.afterSeason);
  return viewerClubTeamId === deal.buyerClubTeamId ? `Hráč je už tvůj, přijde ${day}.` : `Hráč je už prodaný do klubu ${deal.buyerName}, odejde ${day}.`;
}

// ═══ Denní zpracování ═══

const ACTIVE_SQL = `SELECT id, offer_id, player_id, lender_team_id, borrower_team_id, fee, buyer_fee, seller_levy, started_at, until, arrives_after_season
  FROM loan_agreements WHERE status = 'active' AND deal_kind = '${DELAYED_DEAL}'`;
/** Příkazy dávky platí jen, dokud dohoda běží: opakovaný běh nic nepřesune ani nezaplatí podruhé. */
const DEAL_RUNS = "EXISTS (SELECT 1 FROM loan_agreements WHERE id = ? AND status = 'active')";

interface PlayerNow {
  first_name: string; last_name: string; age: number; status: string | null; raised_by_team_id: string | null;
  loan_from_team_id: string | null; club_team_id: string;
}

/**
 * Ranní vyřízení dohod: komu nastal den, ten přijde; kdo mezitím skončil nebo z klubu odešel
 * jinou cestou, za toho se vrací peníze. Bezpečné opakovat.
 */
export async function processDelayedArrivals(env: ArrivalEnv, gameDate: Date): Promise<{ arrived: number; cancelled: number }> {
  const deals = await env.DB.prepare(`${ACTIVE_SQL} ORDER BY until`).all<DelayedDealRow>();
  const out = { arrived: 0, cancelled: 0 };
  for (const deal of deals.results) {
    try {
      const player = await loadPlayer(env.DB, deal.player_id);
      if (player && !player.loan_from_team_id && player.club_team_id === await clubOfTeam(env.DB, deal.lender_team_id)) {
        // Hráč už u kupce je, dostal tedy, co zaplatil. Vrácením peněz by ho měl zadarmo.
        logger.error({ module: M }, `hráč ${deal.player_id} už u kupce je, dohoda ${deal.id} se uzavírá bez vracení peněz`);
        await env.DB.prepare("UPDATE loan_agreements SET status = 'ended', ended_at = ? WHERE id = ? AND status = 'active'").bind(nowIso(), deal.id).run();
      } else if (!player || player.loan_from_team_id !== deal.lender_team_id || player.club_team_id !== deal.borrower_team_id) {
        if (await cancelDeal(env, deal, "gone", gameDate)) out.cancelled++;
      } else if (player.status === "quit") {
        if (await cancelDeal(env, deal, "quit", gameDate)) out.cancelled++;
      } else if ((await currentUntil(env.DB, deal, gameDate)) <= gameDate.toISOString()) {
        if (await completeArrival(env, deal, player, gameDate)) out.arrived++;
      }
    } catch (e) {
      logger.error({ module: M }, `dohoda ${deal.id} o příchodu hráče ${deal.player_id}`, e);
    }
  }
  return out;
}

/** Klub, kterému soupiska (áčko, nebo U21) patří. */
async function clubOfTeam(db: D1Database, teamId: string): Promise<string> {
  const row = await db.prepare("SELECT COALESCE(parent_team_id, id) AS id FROM teams WHERE id = ?").bind(teamId).first<{ id: string }>();
  return row?.id ?? teamId;
}

async function loadPlayer(db: D1Database, playerId: string): Promise<PlayerNow | null> {
  return db.prepare(
    `SELECT p.first_name, p.last_name, p.age, p.status, p.raised_by_team_id, p.loan_from_team_id,
            COALESCE(t.parent_team_id, t.id) AS club_team_id
       FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = ?`,
  ).bind(playerId).first<PlayerNow>();
}

/** Den příchodu. „Po sezóně“ jde s kalendářem prodávajícího; když mezitím začala nová sezóna, je to dnes. */
async function currentUntil(db: D1Database, deal: DelayedDealRow, gameDate: Date): Promise<string> {
  if (deal.arrives_after_season !== 1) return deal.until;
  const seller = await db.prepare("SELECT season_start, season_end FROM teams WHERE id = ?").bind(deal.borrower_team_id)
    .first<{ season_start: string | null; season_end: string | null }>();
  if (seller?.season_start && seller.season_start > deal.started_at) return untilOf(gameDate.toISOString().slice(0, 10));
  if (!seller?.season_end) return deal.until;
  const until = untilOf(dayAfter(seller.season_end));
  if (until !== deal.until) {
    await db.batch([
      db.prepare("UPDATE loan_agreements SET until = ? WHERE id = ? AND status = 'active'").bind(until, deal.id),
      db.prepare("UPDATE players SET loan_until = ? WHERE id = ? AND loan_from_team_id = ?").bind(until, deal.player_id, deal.lender_team_id),
    ]);
  }
  return until;
}

/** Soupiska, na kterou hráč přijde: koupený do U21, který mezitím přerostl, jde do áčka, a kluk pod 15 naopak do U21. */
async function arrivalRoster(db: D1Database, rosterTeamId: string, age: number): Promise<{ rosterTeamId: string; clubTeamId: string }> {
  const roster = await db.prepare("SELECT parent_team_id, team_type FROM teams WHERE id = ?").bind(rosterTeamId)
    .first<{ parent_team_id: string | null; team_type: string | null }>();
  const clubTeamId = roster?.parent_team_id ?? rosterTeamId;
  if (roster?.team_type === "u21" && age <= 21) return { rosterTeamId, clubTeamId };
  const { placeInSeniorSquad } = await import("./senior-age");
  const placement = await placeInSeniorSquad(db, clubTeamId, age);
  return { rosterTeamId: placement.ok ? placement.teamId : clubTeamId, clubTeamId };
}

async function completeArrival(env: ArrivalEnv, deal: DelayedDealRow, player: PlayerNow, gameDate: Date): Promise<boolean> {
  const db = env.DB;
  const dest = await arrivalRoster(db, deal.lender_team_id, player.age);
  const season = await db.prepare("SELECT id FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1").first<{ id: string }>();
  const day = gameDate.toISOString();
  const results = await db.batch([
    db.prepare(
      `UPDATE players SET team_id = ?, loan_from_team_id = NULL, loan_until = NULL, parent_club_id = NULL, next_match_return = 0, u21_return_week = NULL
        WHERE id = ? AND loan_from_team_id = ? AND ${DEAL_RUNS}`,
    ).bind(dest.rosterTeamId, deal.player_id, deal.lender_team_id, deal.id),
    db.prepare(
      `UPDATE player_contracts SET is_active = 0, left_at = ?, leave_type = 'transfer'
        WHERE player_id = ? AND is_active = 1 AND team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?) AND ${DEAL_RUNS}`,
    ).bind(day, deal.player_id, deal.borrower_team_id, deal.borrower_team_id, deal.id),
    db.prepare(
      `INSERT INTO player_contracts (id, player_id, team_id, season_id, joined_at, join_type, fee, is_active)
       SELECT ?, ?, ?, ?, ?, 'transfer', ?, 1 WHERE ${DEAL_RUNS}`,
    ).bind(crypto.randomUUID(), deal.player_id, dest.rosterTeamId, mustSeason(season?.id), day, deal.fee, deal.id),
    db.prepare("UPDATE loan_agreements SET status = 'ended', ended_at = ? WHERE id = ? AND status = 'active'").bind(nowIso(), deal.id),
  ]);
  if ((results[0].meta?.changes ?? 0) === 0) return false;

  const name = `${player.first_name} ${player.last_name}`;
  const names = await clubNames(db, dest.clubTeamId, deal.borrower_team_id);
  logger.info({ module: M }, `${name} přišel podle dohody ${deal.id}: ${names.seller} → ${names.buyer}`);

  // Procenta z prodeje, výchovné a zbytek splátek prodávajícího za téhož hráče: obchod je teprve teď celý.
  const { settleOnResale } = await import("./installments");
  await settleOnResale(db, {
    playerId: deal.player_id, ownerClubTeamId: deal.borrower_team_id, saleAmount: deal.fee,
    saleOfferId: deal.offer_id ?? deal.id, gameDate: day, raisedByTeamId: player.raised_by_team_id,
  }).catch((e) => logger.error({ module: M }, `procenta a splátky po příchodu ${deal.id}`, e));

  const { onPlayerTransferred, smsToClub, notifyClub } = await import("../services/transfer-actions");
  await onPlayerTransferred(db, deal.player_id, dest.rosterTeamId, { permanent: true, fromTeamId: deal.borrower_team_id })
    .catch((e) => logger.error({ module: M }, `dozvuky příchodu ${deal.id}`, e));
  const { checkTransferAchievements } = await import("../services/achievements");
  await checkTransferAchievements(db, dest.clubTeamId, deal.player_id)
    .catch((e) => logger.warn({ module: M }, `kořaly po příchodu ${deal.id}`, e));

  await smsToClub(db, dest.clubTeamId, `🤝 ${name} je tady! Podle dohody dnes přišel z klubu ${names.seller}, můžeme s ním počítat.`, "SMS o příchodu kupci");
  await smsToClub(db, deal.borrower_team_id, `📤 ${name} podle dohody dnes odešel do klubu ${names.buyer}.`, "SMS o příchodu prodávajícímu");
  await notifyClub(env, dest.clubTeamId, `🤝 ${name} přišel`, `Hráč z klubu ${names.seller} je ode dneška v kádru.`, `/hrac/${deal.player_id}`, "oznámení o příchodu");
  return true;
}

async function clubNames(db: D1Database, buyerClubTeamId: string, sellerClubTeamId: string): Promise<{ buyer: string; seller: string }> {
  const rows = await db.prepare("SELECT id, name FROM teams WHERE id IN (?, ?)").bind(buyerClubTeamId, sellerClubTeamId)
    .all<{ id: string; name: string }>();
  const nameOf = (id: string) => rows.results.find((r) => r.id === id)?.name ?? "klub";
  return { buyer: nameOf(buyerClubTeamId), seller: nameOf(sellerClubTeamId) };
}

// ═══ Zrušený obchod ═══

type CancelReason = "quit" | "gone" | "club_restart";

/**
 * Obchod padl: kupci se vrátí cena (u splátek záloha a co už zaplatil) i poplatky soutěži, další
 * splátky se neplatí a hráč zůstane, kde je. Prodávající vrací i do minusu, kupec o peníze nepřijde.
 */
async function cancelDeal(env: ArrivalEnv, deal: DelayedDealRow, reason: CancelReason, gameDate: Date): Promise<boolean> {
  const db = env.DB;
  const plan = await db.prepare("SELECT remaining FROM transfer_installments WHERE offer_id = ? AND status = 'active'")
    .bind(deal.offer_id).first<{ remaining: number }>();
  const refund = deal.fee - (plan?.remaining ?? 0);
  const who = await db.prepare(
    `SELECT first_name || ' ' || last_name AS name FROM players WHERE id = ?1
     UNION ALL SELECT first_name || ' ' || last_name FROM departed_players WHERE id = ?1 LIMIT 1`,
  ).bind(deal.player_id).first<{ name: string }>();
  const name = who?.name ?? "Hráč";
  const buyerClubTeamId = await clubOfTeam(db, deal.lender_team_id);
  const now = nowIso();
  const day = gameDate.toISOString();

  const money = (teamId: string, type: string, amount: number, description: string): D1PreparedStatement[] => amount === 0 ? [] : [
    db.prepare(`UPDATE teams SET budget = budget + ? WHERE id = ? AND ${DEAL_RUNS}`).bind(amount, teamId, deal.id),
    db.prepare(
      `INSERT INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date)
       SELECT ?, id, ?, ?, budget, ?, ?, ? FROM teams WHERE id = ? AND ${DEAL_RUNS}`,
    ).bind(crypto.randomUUID(), type, amount, description, `delayed-refund-${deal.id}`, day, teamId, deal.id),
  ];
  const results = await db.batch([
    db.prepare(`UPDATE players SET loan_from_team_id = NULL, loan_until = NULL WHERE id = ? AND loan_from_team_id = ? AND ${DEAL_RUNS}`)
      .bind(deal.player_id, deal.lender_team_id, deal.id),
    ...money(deal.borrower_team_id, "transfer_refund", -refund, `Vrácená cena, přestup padl: ${name}`),
    ...money(buyerClubTeamId, "transfer_refund_income", refund, `Vrácená cena, přestup padl: ${name}`),
    ...money(buyerClubTeamId, "transfer_refund_income", deal.buyer_fee, `Vrácený poplatek soutěži, přestup padl: ${name}`),
    ...money(deal.borrower_team_id, "transfer_refund_income", deal.seller_levy, `Vrácený odvod soutěži, přestup padl: ${name}`),
    db.prepare(`UPDATE transfer_installments SET status = 'settled', remaining = 0, closed_at = ? WHERE offer_id = ? AND status = 'active' AND ${DEAL_RUNS}`)
      .bind(now, deal.offer_id, deal.id),
    db.prepare(`UPDATE sell_on_clauses SET status = 'lapsed', resolved_at = ? WHERE offer_id = ? AND status = 'active' AND ${DEAL_RUNS}`)
      .bind(now, deal.offer_id, deal.id),
    db.prepare("UPDATE loan_agreements SET status = 'recalled', ended_at = ? WHERE id = ? AND status = 'active'").bind(now, deal.id),
  ]);
  if ((results.at(-1)?.meta?.changes ?? 0) === 0) return false;

  if (deal.offer_id && (deal.buyer_fee > 0 || deal.seller_levy > 0)) {
    const { refundTransferLevies } = await import("../competition/transfer-levy");
    await refundTransferLevies(db, deal.offer_id, day)
      .catch((e) => logger.error({ module: M }, `vrácení poplatků z pokladny soutěže ${deal.id}`, e));
  }

  const names = await clubNames(db, buyerClubTeamId, deal.borrower_team_id);
  logger.info({ module: M }, `dohoda ${deal.id} padla (${reason}): ${name}, ${names.seller} vrací ${refund} Kč klubu ${names.buyer}`);
  const why = reason === "quit" ? "skončil s fotbalem" : reason === "gone" ? "z klubu zmizel" : "k novému trenérovi nepůjde";
  const fee = deal.buyer_fee > 0 ? ` a soutěž poplatek ${crowns(deal.buyer_fee)}` : "";
  const { smsToClub, notifyClub } = await import("../services/transfer-actions");
  if (reason !== "club_restart") {
    await smsToClub(db, buyerClubTeamId, `↩️ Přestup padl. ${name} ${why} dřív, než k nám stihl přijít. ${names.seller} nám vrací ${crowns(refund)}${fee}.`, "SMS o zrušeném přestupu kupci");
    await notifyClub(env, buyerClubTeamId, `↩️ ${name} nepřijde`, `Hráč ${why}. Na účet se vrací ${crowns(refund + deal.buyer_fee)}.`, `/finance`, "oznámení o zrušeném přestupu");
  }
  await smsToClub(db, deal.borrower_team_id, reason === "club_restart"
    ? `↩️ Přestup padl. Klub ${names.buyer} převzal nový trenér, ${name} zůstává u nás a zpátky jim jde ${crowns(refund)}.`
    : `↩️ Přestup padl. ${name} ${why} dřív, než odešel do klubu ${names.buyer}. Z účtu jim vracíme ${crowns(refund)}.`, "SMS o zrušeném přestupu prodávajícímu");
  return true;
}

/** Klub kupce začíná s novým trenérem od nuly: jeho čekající nákupy se ruší a hráči zůstanou, kde jsou. */
export async function cancelDelayedDeals(env: ArrivalEnv, buyerClubTeamId: string, gameDate: Date): Promise<number> {
  const deals = await env.DB.prepare(`${ACTIVE_SQL} AND lender_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?)`)
    .bind(buyerClubTeamId, buyerClubTeamId).all<DelayedDealRow>();
  let cancelled = 0;
  for (const deal of deals.results) if (await cancelDeal(env, deal, "club_restart", gameDate)) cancelled++;
  return cancelled;
}

/** Klub prodávajícího začíná s novým trenérem od nuly: hráči, které už prodal, odejdou kupcům hned. */
export async function completeDelayedDeals(env: ArrivalEnv, sellerClubTeamId: string, gameDate: Date): Promise<number> {
  const deals = await env.DB.prepare(`${ACTIVE_SQL} AND borrower_team_id = ?`).bind(sellerClubTeamId).all<DelayedDealRow>();
  let arrived = 0;
  for (const deal of deals.results) {
    const player = await loadPlayer(env.DB, deal.player_id);
    if (player && await completeArrival(env, deal, player, gameDate)) arrived++;
  }
  return arrived;
}
