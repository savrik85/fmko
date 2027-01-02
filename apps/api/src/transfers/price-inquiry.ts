/**
 * Dotaz na cenu hráče (přání uživatele 2026-11-29): nezávazná otázka „prodáš ho a za kolik?“.
 *
 * Mezi „nevím, jestli ho prodá“ a závaznou nabídkou s lhůtou 3 dny chyběl krok. Kupec se zeptá
 * jedním klepnutím (iMessage zdarma), prodávající odpoví:
 * - „neprodám“,
 * - „prodám za X“: cena platí 48 hodin a nabídka za ni (zaplaceno naráz) projde hned,
 * - „pošli nabídku“: cenu řekne až podle konkrétní nabídky.
 * Lidský klub odpovídá do 24 hodin, mlčení nic nestojí. AI klub odpovídá sám (ai-coach/price-inquiries.ts)
 * s cenou spočítanou kódem stejně jako u nabídek; model cenu jen vybírá v mezích.
 *
 * Pojistky: na jednoho hráče se klub zeptá jednou za 14 dní (stejné okno jako šum ocenění AI,
 * opakovaným ptaním se cena nevyloví) a nejvýš 5 dotazů za 24 hodin. Hráč o dotazu neví,
 * jen když se po odpovědi doslechne (transfers/player-offer-reaction.ts), napíše trenérovi.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { MAX_TRANSFER_AMOUNT, marketValue, type TransferTerms } from "@okresni-masina/shared";
import { resolveClubTeamId } from "./offer-club-scope";
import { areClubsLinked, LINKED_CLUBS_ERRORS } from "../competition/club-links";
import { WAITING_TEAM_ERROR, isTeamInWaitingLeague } from "../league/waiting-league";
import { stableUnit } from "../ai-coach/valuation";
import type { TransferActionResult } from "../services/transfer-actions";

const M = "price-inquiry";
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Kolik hodin má lidský klub na odpověď. */
export const INQUIRY_ANSWER_HOURS = 24;
/** Jak dlouho platí cena z odpovědi „prodám za X“. */
export const QUOTE_HOLD_HOURS = 48;
/** Na téhož hráče se klub zeptá znovu až po tolika dnech (okno šumu ocenění AI). */
export const INQUIRY_REPEAT_DAYS = 14;
/** Nejvýš tolik dotazů za 24 hodin na klub, ať nejde obeslat celý okres. */
export const INQUIRY_DAILY_CAP = 5;
/** AI klub odpoví za 1–6 hodin (dotaz je rychlejší než jednání o nabídce). */
export const AI_INQUIRY_MIN_HOURS = 1;
export const AI_INQUIRY_MAX_HOURS = 6;
/** Šance, že se hráč o dotazu a odpovědi trenéra doslechne. Odhad. */
export const PLAYER_HEARS_INQUIRY_CHANCE = 0.5;
/** Nejnižší cena v odpovědi (nejlevnější hráč má tržní cenu 500 Kč). */
export const MIN_QUOTE = 500;

export type InquiryAnswer = "not_for_sale" | "price" | "make_offer";
export const INQUIRY_ANSWERS: readonly InquiryAnswer[] = ["not_for_sale", "price", "make_offer"];

export interface InquiryRow {
  id: string;
  player_id: string;
  buyer_team_id: string;
  seller_team_id: string;
  status: "pending" | "answered" | "expired" | "cancelled";
  answer: InquiryAnswer | null;
  quoted_price: number | null;
  quote_expires_at: string | null;
  quote_offer_id: string | null;
  player_interest: number | null;
  reply_due_at: string | null;
  player_reaction_due_at: string | null;
  player_reacted: number;
  expires_at: string;
  created_at: string;
  answered_at: string | null;
}

function fail(status: 400 | 403 | 404 | 409 | 429, error: string, extra: { retryInDays?: number } = {}) {
  return { ok: false as const, status, error, ...extra };
}

function parseTime(v: string | null | undefined): number {
  if (!v) return NaN;
  return Date.parse(v.includes("T") ? v : `${v.replace(" ", "T")}Z`);
}

// ─── Čisté funkce ───────────────────────────────────────────────────────────

/** Za kolik dní se klub smí na hráče zeptat znovu, nebo null (smí hned). */
export function inquiryRepeatDaysLeft(lastCreatedAt: string | null, now: Date): number | null {
  const at = parseTime(lastCreatedAt);
  if (!Number.isFinite(at)) return null;
  const left = INQUIRY_REPEAT_DAYS * DAY_MS - (now.getTime() - at);
  return left > 0 ? Math.max(1, Math.ceil(left / DAY_MS)) : null;
}

/**
 * Kdy půjde poslat další dotaz, když je denní strop plný: 24 hodin po nejstarším dotazu, který se
 * do stropu ještě počítá. Zaokrouhleno na celou minutu nahoru, ať v napsaný čas dotaz opravdu projde.
 */
export function nextInquiryText(oldestCountedAt: string, now: Date): string {
  const freeAt = new Date((Math.floor((parseTime(oldestCountedAt) + DAY_MS) / MINUTE_MS) + 1) * MINUTE_MS);
  const minutesLeft = Math.max(1, Math.ceil((freeAt.getTime() - now.getTime()) / MINUTE_MS));
  const hours = Math.floor(minutesLeft / 60);
  const minutes = minutesLeft % 60;
  const wait = [hours > 0 ? `${hours} h` : null, minutes > 0 ? `${minutes} min` : null].filter(Boolean).join(" ");
  const pragueDay = (at: Date) => at.toLocaleDateString("en-CA", { timeZone: "Europe/Prague" });
  const clock = freeAt.toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague", hour: "numeric", minute: "2-digit", hourCycle: "h23" });
  return `Další půjde poslat za ${wait} (${pragueDay(freeAt) === pragueDay(now) ? "dnes" : "zítra"} od ${clock}).`;
}

/** Chyba ceny v odpovědi „prodám za X“, nebo null. Celé stovky, 500 Kč až strop přestupu. */
export function quotedPriceError(price: unknown): string | null {
  if (typeof price !== "number" || !Number.isInteger(price)) return "Cena musí být celé číslo v korunách.";
  if (price < MIN_QUOTE) return `Cena musí být aspoň ${MIN_QUOTE.toLocaleString("cs")} Kč.`;
  if (price > MAX_TRANSFER_AMOUNT) return `Cena může být nejvýš ${MAX_TRANSFER_AMOUNT.toLocaleString("cs")} Kč.`;
  if (price % 100 !== 0) return "Cena musí být v celých stovkách.";
  return null;
}

/**
 * Projde nabídka za cenu z odpovědi? Jen trvalý přestup, zaplacený naráz, bez hráčů na výměnu
 * a aspoň za citovanou cenu. Procenta z dalšího prodeje navíc nevadí, jsou pro prodávajícího.
 */
export function quoteCoversOffer(quote: number, offer: { offerType: string; terms: TransferTerms; swapCount: number }): boolean {
  return offer.offerType === "transfer"
    && offer.swapCount === 0
    && offer.terms.upfrontPct === 100
    && offer.terms.installments === 0
    && offer.terms.amount >= quote;
}

/** Za kolik hodin AI klub na dotaz odpoví: 1–6 h, pevně pro dotaz; netrpělivý trenér dřív. */
export function aiInquiryDelayHours(inquiryId: string, patience: number): number {
  const base = AI_INQUIRY_MIN_HOURS + stableUnit(`inquiry|${inquiryId}`) * (AI_INQUIRY_MAX_HOURS - AI_INQUIRY_MIN_HOURS);
  const temper = 0.6 + (Math.max(0, Math.min(100, patience)) / 100) * 0.8;
  return Math.max(AI_INQUIRY_MIN_HOURS, Math.min(AI_INQUIRY_MAX_HOURS, base * temper));
}

/** Doslechne se hráč o dotazu? Pevně pro dotaz, ať opakovaný běh nic nezmění. */
export function playerHearsInquiry(inquiryId: string): boolean {
  return stableUnit(`inquiry-hear|${inquiryId}`) < PLAYER_HEARS_INQUIRY_CHANCE;
}

function kc(n: number): string {
  return `${n.toLocaleString("cs")} Kč`;
}

/** SMS kupci s odpovědí prodávajícího. */
export function inquiryAnswerSms(answer: InquiryAnswer, sellerName: string, playerName: string, price: number | null): string {
  if (answer === "not_for_sale") return `❓ ${sellerName}: ${playerName} na prodej není.`;
  if (answer === "price" && price != null) {
    return `❓ ${sellerName}: ${playerName} pustí za ${kc(price)}. Cena platí ${QUOTE_HOLD_HOURS} hodin, nabídka za ni zaplacená naráz projde hned.`;
  }
  return `❓ ${sellerName}: za ${playerName} pošlete nabídku, cenu řeknou až podle ní.`;
}

// ─── Databáze ───────────────────────────────────────────────────────────────

async function teamName(db: D1Database, teamId: string): Promise<string> {
  const row = await db.prepare("SELECT name FROM teams WHERE id = ?").bind(teamId).first<{ name: string }>()
    .catch((e) => { logger.warn({ module: M }, `jméno klubu ${teamId}`, e); return null; });
  return row?.name ?? "Klub";
}

async function isAiClub(db: D1Database, teamId: string): Promise<boolean> {
  const { isAiTeam } = await import("../services/transfer-actions");
  return isAiTeam(db, teamId);
}

/** Poslední dotaz klubu na hráče (bez zrušených), nebo null. */
async function lastInquiry(db: D1Database, playerId: string, buyerClubTeamId: string): Promise<InquiryRow | null> {
  return db.prepare(
    `SELECT * FROM transfer_inquiries WHERE player_id = ? AND buyer_team_id = ? AND status != 'cancelled'
      ORDER BY julianday(created_at) DESC LIMIT 1`,
  ).bind(playerId, buyerClubTeamId).first<InquiryRow>();
}

/** POST /teams/:teamId/inquiries — kupec se ptá na cenu hráče jiného klubu (lidského i AI). */
export async function createPriceInquiry(
  env: Bindings, actorTeamId: string, playerId: string, now: Date = new Date(),
): Promise<TransferActionResult<{ inquiryId: string }>> {
  const db = env.DB;
  if (typeof playerId !== "string" || !playerId) return fail(400, "Chybí hráč");
  const buyerClubTeamId = await resolveClubTeamId(db, actorTeamId);
  if (!buyerClubTeamId) return fail(404, "Tvůj klub nenalezen");
  const player = await db.prepare(
    "SELECT id, first_name, last_name, team_id, loan_from_team_id, overall_rating, age, position FROM players WHERE id = ?",
  ).bind(playerId).first<{ id: string; first_name: string; last_name: string; team_id: string | null; loan_from_team_id: string | null; overall_rating: number; age: number; position: string }>();
  if (!player?.team_id) return fail(404, "Hráč nenalezen");
  const sellerClubTeamId = await resolveClubTeamId(db, player.team_id);
  if (!sellerClubTeamId) return fail(404, "Klub hráče nenalezen");
  if (sellerClubTeamId === buyerClubTeamId) return fail(400, "Na vlastního hráče se ptát nemusíš");
  if (player.loan_from_team_id) {
    const { soldPlayerError } = await import("./delayed-arrival");
    return fail(400, await soldPlayerError(db, playerId, buyerClubTeamId) ?? "Hráč je na hostování, na cenu se zeptej, až se vrátí");
  }
  if (await isTeamInWaitingLeague(db, sellerClubTeamId) || await isTeamInWaitingLeague(db, buyerClubTeamId)) return fail(409, WAITING_TEAM_ERROR);
  if (await areClubsLinked(db, buyerClubTeamId, sellerClubTeamId)) return fail(403, LINKED_CLUBS_ERRORS.transfer);

  const active = await db.prepare(
    `SELECT id FROM transfer_offers WHERE player_id = ? AND status IN ('pending','countered')
       AND from_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?) LIMIT 1`,
  ).bind(playerId, buyerClubTeamId, buyerClubTeamId).first<{ id: string }>();
  if (active) return fail(409, "O hráči už jednáte, podívej se do nabídky");

  // Cena z odpovědi by byla k ničemu: nabídka na hráče zatím nejde (pauza po odmítnutí, registrační lhůta).
  const { offerRetryBlock, offerRetryBlockMessage } = await import("./offer-cooldown");
  const retry = await offerRetryBlock(db, playerId, buyerClubTeamId, now)
    .catch((e) => { logger.warn({ module: M }, `pauza po odmítnutí u ${playerId}`, e); return null; });
  if (retry) return fail(429, offerRetryBlockMessage(retry), { retryInDays: retry.daysLeft });
  const { registrationLockError } = await import("./registration-window");
  const lock = await registrationLockError(db, [playerId])
    .catch((e) => { logger.warn({ module: M }, `registrační lhůta u ${playerId}`, e); return null; });
  if (lock) return fail(409, lock);

  const last = await lastInquiry(db, playerId, buyerClubTeamId);
  const daysLeft = inquiryRepeatDaysLeft(last?.created_at ?? null, now);
  if (daysLeft !== null) {
    return fail(429, `Na ${player.first_name} ${player.last_name} ses už ptal. Znovu to jde za ${daysLeft} ${daysLeft === 1 ? "den" : daysLeft < 5 ? "dny" : "dní"}.`, { retryInDays: daysLeft });
  }
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  // Pátý nejnovější dotaz za posledních 24 hodin: když existuje, je strop plný a uvolní se 24 hodin po něm.
  const oldestCounted = await db.prepare(
    `SELECT created_at FROM transfer_inquiries WHERE buyer_team_id = ? AND julianday(created_at) >= julianday(?)
      ORDER BY julianday(created_at) DESC LIMIT 1 OFFSET ?`,
  ).bind(buyerClubTeamId, since, INQUIRY_DAILY_CAP - 1).first<{ created_at: string }>();
  if (oldestCounted) return fail(429, `Za den jde poslat nejvýš ${INQUIRY_DAILY_CAP} dotazů. ${nextInquiryText(oldestCounted.created_at, now)}`);

  // Zájem hráče: jak by ho lákal přechod za tržní cenu. AI prodávající s ním počítá v ceně.
  const { computeInterestForOffer } = await import("./player-interest");
  const mv = marketValue(player.overall_rating, player.age, player.position);
  const interest = await computeInterestForOffer(db, playerId, { fromTeamId: buyerClubTeamId, offerAmount: mv })
    .catch((e) => { logger.warn({ module: M }, `zájem hráče ${playerId} k dotazu`, e); return null; });

  const sellerIsAi = await isAiClub(db, sellerClubTeamId);
  const id = crypto.randomUUID();
  let replyDueAt: string | null = null;
  if (sellerIsAi) {
    const { ensureAiProfile } = await import("../ai-coach/profile");
    const profile = await ensureAiProfile(db, sellerClubTeamId)
      .catch((e) => { logger.warn({ module: M }, `povaha AI klubu ${sellerClubTeamId}`, e); return null; });
    replyDueAt = new Date(now.getTime() + aiInquiryDelayHours(id, profile?.patience ?? 50) * HOUR_MS).toISOString();
  }
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + INQUIRY_ANSWER_HOURS * HOUR_MS).toISOString();
  await db.prepare(
    `INSERT INTO transfer_inquiries (id, player_id, buyer_team_id, seller_team_id, status, player_interest, reply_due_at, expires_at, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
  ).bind(id, playerId, buyerClubTeamId, sellerClubTeamId, interest?.level ?? null, replyDueAt, expiresAt, createdAt).run();

  if (!sellerIsAi) {
    const { smsToClub, notifyClub } = await import("../services/transfer-actions");
    const buyerName = await teamName(db, buyerClubTeamId);
    const pName = `${player.first_name} ${player.last_name}`;
    await smsToClub(db, sellerClubTeamId,
      `❓ ${buyerName} se ptá, jestli pustíte ${pName} a za kolik. Odpovědět můžete do ${INQUIRY_ANSWER_HOURS} hodin v Přestupech.`,
      "SMS o dotazu na cenu");
    await notifyClub(env, sellerClubTeamId, `❓ Dotaz na ${pName}`, `${buyerName} se ptá, jestli ho prodáte a za kolik.`,
      "/prestupy?tab=offers", "oznámení o dotazu na cenu");
  }
  logger.info({ module: M }, `dotaz ${id}: klub ${buyerClubTeamId} se ptá na ${playerId} (${sellerIsAi ? "AI" : "člověk"} ${sellerClubTeamId})`);
  return { ok: true, inquiryId: id };
}

/**
 * Zapíše odpověď prodávajícího (člověk i AI) a pošle ji kupci. Vrací false, když dotaz mezitím
 * vyřídil někdo jiný nebo propadl.
 */
export async function recordInquiryAnswer(
  env: Bindings, inquiry: InquiryRow, answer: InquiryAnswer, price: number | null, now: Date = new Date(),
): Promise<boolean> {
  const db = env.DB;
  const quoted = answer === "price" ? price : null;
  const quoteExpiresAt = quoted != null ? new Date(now.getTime() + QUOTE_HOLD_HOURS * HOUR_MS).toISOString() : null;
  const sellerIsAi = await isAiClub(db, inquiry.seller_team_id);
  // Hráč lidského klubu se o odpovědi může doslechnout a napíše trenérovi (AI trenérovi hráči nepíšou).
  const reactionDueAt = !sellerIsAi && playerHearsInquiry(inquiry.id)
    ? new Date(now.getTime() + (1 + stableUnit(`inquiry-hear-at|${inquiry.id}`) * 3) * HOUR_MS).toISOString()
    : null;
  const res = await db.prepare(
    `UPDATE transfer_inquiries
        SET status = 'answered', answer = ?, quoted_price = ?, quote_expires_at = ?, answered_at = ?, player_reaction_due_at = ?
      WHERE id = ? AND status = 'pending' AND julianday(expires_at) > julianday(?)`,
  ).bind(answer, quoted, quoteExpiresAt, now.toISOString(), reactionDueAt, inquiry.id, now.toISOString()).run();
  if ((res.meta?.changes ?? 0) !== 1) return false;

  const player = await db.prepare("SELECT first_name, last_name FROM players WHERE id = ?").bind(inquiry.player_id)
    .first<{ first_name: string; last_name: string }>()
    .catch((e) => { logger.warn({ module: M }, `jméno hráče ${inquiry.player_id}`, e); return null; });
  const pName = player ? `${player.first_name} ${player.last_name}` : "hráč";
  const sellerName = await teamName(db, inquiry.seller_team_id);
  const { smsToClub, notifyClub } = await import("../services/transfer-actions");
  await smsToClub(db, inquiry.buyer_team_id, inquiryAnswerSms(answer, sellerName, pName, quoted), "SMS s odpovědí na dotaz");
  const title = answer === "not_for_sale" ? `❓ ${pName} na prodej není`
    : answer === "price" && quoted != null ? `❓ ${pName} za ${kc(quoted)}` : `❓ ${pName}: pošlete nabídku`;
  await notifyClub(env, inquiry.buyer_team_id, title, inquiryAnswerSms(answer, sellerName, pName, quoted),
    `/hrac/${inquiry.player_id}`, "oznámení s odpovědí na dotaz");
  return true;
}

/** POST /teams/:teamId/inquiries/:id/answer — odpověď lidského prodávajícího. */
export async function answerPriceInquiry(
  env: Bindings, actorTeamId: string, inquiryId: string, body: { answer?: unknown; price?: unknown }, now: Date = new Date(),
): Promise<TransferActionResult> {
  const db = env.DB;
  const answer = body.answer as InquiryAnswer;
  if (!INQUIRY_ANSWERS.includes(answer)) return fail(400, "Neplatná odpověď");
  const price = answer === "price" ? body.price : null;
  if (answer === "price") {
    const err = quotedPriceError(price);
    if (err) return fail(400, err);
  }
  const clubTeamId = await resolveClubTeamId(db, actorTeamId);
  const inquiry = await db.prepare("SELECT * FROM transfer_inquiries WHERE id = ?").bind(inquiryId).first<InquiryRow>();
  if (!inquiry || inquiry.seller_team_id !== clubTeamId) return fail(404, "Dotaz nenalezen");
  if (inquiry.status !== "pending") return fail(409, "Na dotaz už je odpovězeno");
  if (parseTime(inquiry.expires_at) <= now.getTime()) return fail(409, "Čas na odpověď už vypršel");
  const ok = await recordInquiryAnswer(env, inquiry, answer, price as number | null, now);
  return ok ? { ok: true } : fail(409, "Na dotaz už je odpovězeno");
}

/** Platná cena z odpovědi na dotaz pro tohoto kupce, nebo null. */
export async function activeQuote(
  db: D1Database, playerId: string, buyerClubTeamId: string, now: Date = new Date(),
): Promise<{ id: string; price: number; sellerTeamId: string } | null> {
  const row = await db.prepare(
    `SELECT id, quoted_price, seller_team_id FROM transfer_inquiries
      WHERE player_id = ? AND buyer_team_id = ? AND status = 'answered' AND answer = 'price'
        AND quote_offer_id IS NULL AND quoted_price IS NOT NULL AND julianday(quote_expires_at) > julianday(?)
      ORDER BY julianday(answered_at) DESC LIMIT 1`,
  ).bind(playerId, buyerClubTeamId, now.toISOString()).first<{ id: string; quoted_price: number; seller_team_id: string }>();
  return row ? { id: row.id, price: row.quoted_price, sellerTeamId: row.seller_team_id } : null;
}

/**
 * Nová nabídka za cenu z odpovědi na dotaz projde hned: prodávající ji přijme bez čekání.
 * U AI klubu se znovu ověří pojistky kádru (mezitím mohl prodat náhradu). Vrací true, když
 * přestup proběhl.
 */
export async function acceptOfferAtQuote(env: Bindings, args: {
  offerId: string; playerId: string; buyerClubTeamId: string; sellerTeamId: string;
  offerType: string; terms: TransferTerms; swapCount: number; now?: Date;
}): Promise<boolean> {
  const db = env.DB;
  const now = args.now ?? new Date();
  const quote = await activeQuote(db, args.playerId, args.buyerClubTeamId, now)
    .catch((e) => { logger.warn({ module: M }, `platná cena z dotazu na ${args.playerId}`, e); return null; });
  if (!quote) return false;
  const sellerClubTeamId = await resolveClubTeamId(db, args.sellerTeamId) ?? args.sellerTeamId;
  if (quote.sellerTeamId !== sellerClubTeamId) return false;
  if (!quoteCoversOffer(quote.price, { offerType: args.offerType, terms: args.terms, swapCount: args.swapCount })) return false;
  if (await isAiClub(db, sellerClubTeamId)) {
    const { aiSellerGuard } = await import("../ai-coach/transfer-guard");
    const block = await aiSellerGuard(db, { sellerClubTeamId, playerId: args.playerId, offerId: args.offerId, terms: args.terms, offerType: args.offerType })
      .catch((e) => { logger.warn({ module: M }, `pojistka AI prodeje u nabídky ${args.offerId}`, e); return "error"; });
    if (block) {
      logger.info({ module: M }, `nabídka ${args.offerId} za cenu z dotazu ${quote.id}: AI klub hráče teď pustit nemůže (${block}), jde běžnou cestou`);
      return false;
    }
  }
  // Cena se použije jen jednou: zámek proti dvěma souběžným nabídkám.
  const claim = await db.prepare(
    "UPDATE transfer_inquiries SET quote_offer_id = ? WHERE id = ? AND quote_offer_id IS NULL",
  ).bind(args.offerId, quote.id).run();
  if ((claim.meta?.changes ?? 0) !== 1) return false;
  const { acceptTransferOffer } = await import("../services/transfer-actions");
  const res = await acceptTransferOffer(env, sellerClubTeamId, args.offerId, { message: "Za cenu, kterou jste řekli na dotaz." });
  if (!res.ok) {
    logger.warn({ module: M }, `nabídka ${args.offerId} za cenu z dotazu ${quote.id} neprošla: ${res.error}`);
    await db.prepare("UPDATE transfer_inquiries SET quote_offer_id = NULL WHERE id = ? AND quote_offer_id = ?")
      .bind(quote.id, args.offerId).run()
      .catch((e) => logger.warn({ module: M }, `uvolnění ceny z dotazu ${quote.id}`, e));
    return false;
  }
  logger.info({ module: M }, `nabídka ${args.offerId} prošla za cenu z dotazu ${quote.id} (${quote.price} Kč)`);
  return true;
}

/** Dotazy bez odpovědi po lhůtě propadnou; kupec dostane SMS. Vrací počet. */
export async function expireInquiries(env: Bindings, now: Date = new Date()): Promise<number> {
  const db = env.DB;
  const rows = await db.prepare(
    `SELECT * FROM transfer_inquiries WHERE status = 'pending' AND julianday(expires_at) <= julianday(?) LIMIT 30`,
  ).bind(now.toISOString()).all<InquiryRow>();
  let n = 0;
  for (const r of rows.results) {
    const res = await db.prepare("UPDATE transfer_inquiries SET status = 'expired' WHERE id = ? AND status = 'pending'").bind(r.id).run();
    if ((res.meta?.changes ?? 0) !== 1) continue;
    n++;
    const player = await db.prepare("SELECT first_name, last_name FROM players WHERE id = ?").bind(r.player_id)
      .first<{ first_name: string; last_name: string }>()
      .catch((e) => { logger.warn({ module: M }, `jméno hráče ${r.player_id}`, e); return null; });
    const { smsToClub } = await import("../services/transfer-actions");
    await smsToClub(db, r.buyer_team_id,
      `❓ ${await teamName(db, r.seller_team_id)} na dotaz na ${player ? `${player.first_name} ${player.last_name}` : "hráče"} neodpověděl. Můžeš poslat rovnou nabídku.`,
      "SMS o propadlém dotazu");
  }
  return n;
}

export interface InquiryListItem {
  id: string;
  status: InquiryRow["status"];
  answer: InquiryAnswer | null;
  quotedPrice: number | null;
  quoteExpiresAt: string | null;
  quoteUsed: boolean;
  expiresAt: string;
  createdAt: string;
  player: { id: string; firstName: string; lastName: string; position: string; age: number; overall: number } | null;
  otherClub: { id: string; name: string };
  /** Zájem hráče o přestup 0–3: prodávající ho u vlastního hráče vidí, kupec ne. */
  playerInterest: number | null;
  /** Běžící nabídka klubu (nebo jeho U21) na hráče z vlastního dotazu; u příchozích dotazů vždy null. */
  activeOfferId: string | null;
}

/** GET /teams/:teamId/inquiries — příchozí dotazy čekající na odpověď a vlastní dotazy za 14 dní. */
export async function listInquiries(db: D1Database, actorTeamId: string, now: Date = new Date()): Promise<{ incoming: InquiryListItem[]; outgoing: InquiryListItem[] }> {
  const clubTeamId = await resolveClubTeamId(db, actorTeamId) ?? actorTeamId;
  const since = new Date(now.getTime() - INQUIRY_REPEAT_DAYS * DAY_MS).toISOString();
  const select = (extra = "") => `SELECT i.*${extra}, p.first_name, p.last_name, p.position, p.age, p.overall_rating,
                         t.name AS other_name
                    FROM transfer_inquiries i
                    LEFT JOIN players p ON p.id = i.player_id`;
  const incoming = await db.prepare(
    `${select()} LEFT JOIN teams t ON t.id = i.buyer_team_id
      WHERE i.seller_team_id = ? AND i.status = 'pending' AND julianday(i.expires_at) > julianday(?)
      ORDER BY julianday(i.created_at) DESC LIMIT 30`,
  ).bind(clubTeamId, now.toISOString()).all<InquiryRow & Record<string, unknown>>();
  const outgoing = await db.prepare(
    `${select(`, (SELECT o.id FROM transfer_offers o
                   WHERE o.player_id = i.player_id AND o.status IN ('pending','countered')
                     AND o.from_team_id IN (SELECT id FROM teams WHERE id = i.buyer_team_id OR parent_team_id = i.buyer_team_id)
                   LIMIT 1) AS active_offer_id`)} LEFT JOIN teams t ON t.id = i.seller_team_id
      WHERE i.buyer_team_id = ? AND i.status != 'cancelled' AND julianday(i.created_at) >= julianday(?)
      ORDER BY julianday(i.created_at) DESC LIMIT 30`,
  ).bind(clubTeamId, since).all<InquiryRow & Record<string, unknown>>();
  const item = (r: InquiryRow & Record<string, unknown>, otherId: string, seller: boolean): InquiryListItem => ({
    id: r.id,
    status: r.status,
    answer: r.answer,
    quotedPrice: r.quoted_price,
    quoteExpiresAt: r.quote_expires_at,
    quoteUsed: r.quote_offer_id != null,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
    player: r.first_name
      ? { id: r.player_id, firstName: r.first_name as string, lastName: r.last_name as string, position: r.position as string, age: r.age as number, overall: r.overall_rating as number }
      : null,
    otherClub: { id: otherId, name: (r.other_name as string | null) ?? "Klub" },
    playerInterest: seller ? r.player_interest : null,
    activeOfferId: (r.active_offer_id as string | null | undefined) ?? null,
  });
  return {
    incoming: incoming.results.map((r) => item(r, r.buyer_team_id, true)),
    outgoing: outgoing.results.map((r) => item(r, r.seller_team_id, false)),
  };
}

/** Stav dotazu pro profil hráče: poslední dotaz klubu (14 dní) a za kolik dní se smí zeptat znovu. */
export async function inquiryStateFor(
  db: D1Database, playerId: string, viewerClubTeamId: string, now: Date = new Date(),
): Promise<{ inquiry: Omit<InquiryListItem, "player" | "otherClub" | "playerInterest" | "activeOfferId"> | null; retryInDays: number | null }> {
  const last = await lastInquiry(db, playerId, viewerClubTeamId);
  const retryInDays = inquiryRepeatDaysLeft(last?.created_at ?? null, now);
  if (!last || retryInDays === null) return { inquiry: null, retryInDays: null };
  const expired = last.status === "pending" && parseTime(last.expires_at) <= now.getTime();
  return {
    inquiry: {
      id: last.id,
      status: expired ? "expired" : last.status,
      answer: last.answer,
      quotedPrice: last.quoted_price,
      quoteExpiresAt: last.quote_expires_at,
      quoteUsed: last.quote_offer_id != null,
      expiresAt: last.expires_at,
      createdAt: last.created_at,
    },
    retryInDays,
  };
}
