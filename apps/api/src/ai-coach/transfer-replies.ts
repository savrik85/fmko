/**
 * AI trenér odpovídá na přestupová jednání (spec 3.4 a 3.7).
 *
 * - Nabídky a protinávrhy na hráče AI klubu (přestup, výměna, hostování, odkup z hostování,
 *   nabídky klubů mimo hru) a příhozy na inzeráty AI klubu (z inzerátu vzniká běžná nabídka,
 *   staré `transfer_bids` se vyřídí také).
 * - Protinávrhy prodávajících na vlastní nabídky AI klubu.
 * - Hráči, které kluby nabídly k poptávkám AI klubu.
 *
 * Jako člověk: odpoví s prodlevou 1–20 hodin od posledního tahu (vždy do lhůty nabídky).
 * Provádějí to tytéž služby jako u lidí (`services/transfer-actions.ts`), takže platí stejné
 * lhůty, pauzy, limity i peníze.
 *
 * Nabídky na hráče AI klubu: model navrhuje, kód hlídá. Ceny, pojistky a přípustné akce počítá
 * vždy kód (`valuation.ts`, `transfer-decision.ts`). Zbyde-li jediná možnost (blokovaný hráč,
 * pod 60 % tržní hodnoty, nabídka za vlastní požadavek, bez prostoru pro protinávrh), rozhodne
 * kód bez modelu. Jinak vybere model (transfer-reply-decision.ts) přijetí, protinávrh v mezích,
 * nebo odmítnutí; při výpadku, nesmyslu, režimu off a bez bindingu AI náhradní pravidlo.
 * Hráč, kterému AI slíbila prodej (sale-promise.ts): rozhoduje taky model, jen ví o slibu
 * a rezervací je tržní hodnota. Když model neodpoví, odpověď se odloží na další běh (pravidlo
 * tu nerozhoduje). Když na hráče čeká víc nabídek, odpovídá se od nejlepší, model je vidí
 * všechny a horší nabídku AI nepřijme, dokud lepší čeká.
 *
 * Jako kupující: na protinávrh prodávajícího model přijme (do stropu z peněz nad rezervou,
 * nikdy s procenty z dalšího prodeje), přihodí v mezích, nebo nabídku stáhne (`decideBuyerReplyByModel`,
 * buy-model.ts). Z hráčů nabídnutých k poptávce vybere model, koho a za kolik vezme, nebo nikoho
 * (demand-pitch-decision.ts). Meze a pojistky počítá vždy kód. Protinávrh poplatku za hostování,
 * o které AI požádala, zatím rozhoduje jen pravidlo (do stropu přijmout, jinak stáhnout).
 */

import type { Bindings } from "../index";
import { marketValue, termsFromRow, transferTermsError, type TransferTerms } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { resolveClubTeamId, resolveOfferClubScope } from "../transfers/offer-club-scope";
import {
  acceptListingBid, acceptTransferOffer, counterListingBid, counterTransferOffer, createTransferOffer, rejectListingBid,
  rejectTransferOffer, withdrawTransferOffer,
} from "../services/transfer-actions";
import { claimCoachTask, completeCoachTask, releaseCoachTask, STALE_CLAIM_MS } from "./claims";
import { logDecision, type DecisionMode } from "./decision-log";
import type { HourlyHook } from "./hourly-hooks";
import { callCoachModel } from "./llm";
import { readCoachMode } from "./mode";
import { ensureAiProfile, type AiCoachProfile } from "./profile";
import { analyzeSquad, formationSlots, hasRoomFor, TARGET_SENIOR_SQUAD, type SquadAnalysis, type SquadPosition } from "./squad";
import {
  fallbackPitchDecision, pitchGuardViolation, pitchOptions, pitchSchema, PITCH_SYSTEM_PROMPT, renderPitchPrompt, validatePitchReply,
  type PitchCandidate, type PitchContext, type PitchDecision, type PitchOptions,
} from "./demand-pitch-decision";
import { MAX_INJURY_DAYS_TO_BUY } from "./buy-decision";
import { decideBuyerReplyByModel, logNegotiationDecision } from "./buy-model";
import {
  REPLACEMENT_AGE_BANDS, REPLACEMENT_SYSTEM_PROMPT, renderReplacementDemandPrompt, replacementDemandSchema, replacementPositions,
  replacementPriceBounds, validateReplacementDemand, type ReplacementDemandContext,
} from "./replacement-demand-decision";
import { activeSalePromise } from "./sale-promise";
import {
  betterWaitingOffer, decideSellerReply, sellerDecisionFromChoice, sellerGuardViolation, sellerOptions,
  type SellerDecision, type SellerDecisionInput, type SellerOptions,
} from "./transfer-decision";
import { loadAiClubState, parseDbTime, type AiClubState } from "./transfer-club";
import { loadCommittedPlayerIds, loadSaleCosts, loadSwapPlayersForValue, squadForSale, swapValueFor } from "./transfer-guard";
import type { WeeklyTransferPlan } from "./transfer-market";
import {
  renderTransferReplyPrompt, TRANSFER_REPLY_SYSTEM_PROMPT, transferReplySchema, validateTransferReply, type TransferReplyContext,
} from "./transfer-reply-decision";
import {
  buyCeiling, MARKET_BUY_CAP, maxBuyPrice, netSaleValue, NO_SALE_COSTS, openDealLimit, openingBid, realisticDemandRating, stableUnit, termsForValue, type SaleCosts,
} from "./valuation";

const M = "ai-transfer-replies";
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Na odpověď modelu se čeká nejvýš minutu: hodinová úloha nesmí stát. */
const MODEL_TIMEOUT_MS = 60_000;
/**
 * Kolik reálného času smí jeden běh strávit s modelem. Úloha běží ve frontě (strop 15 minut)
 * spolu s trhem a přáteláky; další odpovědi v tom běhu rozhodne náhradní pravidlo.
 */
const MODEL_BUDGET_MS = 6 * 60_000;

/** Prodleva odpovědi v reálných hodinách od posledního tahu protistrany. */
export const MIN_REPLY_HOURS = 1;
export const MAX_REPLY_HOURS = 20;
/** AI odpoví nejpozději tolik hodin před koncem lhůty, i kdyby jinak ještě čekala. */
export const DEADLINE_SAFETY_HOURS = 2;
/** Jak daleko do minulosti AI pamatuje jednání s týmž kupujícím o témže hráči. */
const HISTORY_DAYS = 14;
/** Nejvýš tolik odpovědí za jeden běh (hodinová úloha nemá trvat dlouho). */
const MAX_REPLIES_PER_RUN = 12;

const ceil100 = (v: number) => Math.ceil(v / 100) * 100;

/**
 * Nárok na odpověď podle režimu: rozhodnutí nanečisto (shadow) nesmí po přepnutí na `on`
 * zablokovat skutečnou odpověď na tentýž tah.
 */
export function claimTask(mode: DecisionMode, task: string): string {
  return mode === "shadow" ? `shadow:${task}` : task;
}

/**
 * Za kolik hodin AI odpoví: 1–20 h, pevně pro daný tah (opakovaný běh nic nezmění).
 * Netrpělivý trenér odpovídá rychleji, trpělivý si dá na čas.
 */
export function replyDelayHours(key: string, profile: AiCoachProfile): number {
  const base = MIN_REPLY_HOURS + stableUnit(`reply|${key}`) * (MAX_REPLY_HOURS - MIN_REPLY_HOURS);
  const temper = 0.6 + (profile.patience / 100) * 0.8;
  return Math.max(MIN_REPLY_HOURS, Math.min(MAX_REPLY_HOURS, base * temper));
}

/** Kdy AI odpoví: po prodlevě, ale vždy aspoň DEADLINE_SAFETY_HOURS před koncem lhůty. */
export function replyDueAt(lastActionAt: Date, expiresAt: Date | null, hours: number): Date {
  const due = new Date(lastActionAt.getTime() + hours * HOUR_MS);
  if (!expiresAt) return due;
  const latest = new Date(expiresAt.getTime() - DEADLINE_SAFETY_HOURS * HOUR_MS);
  return due < latest ? due : latest;
}

type OfferRow = Record<string, unknown> & {
  id: string; player_id: string; from_team_id: string; to_team_id: string; offer_amount: number; counter_amount: number | null;
  status: string; last_action_by: string | null; offer_type: string | null; loan_duration: number | null;
  expires_at: string; created_at: string; upfront_pct: number | null; installments: number | null; sell_on_pct: number | null;
};

interface PlayerRow {
  id: string; first_name: string; last_name: string; position: string; overall_rating: number; age: number;
  team_id: string; loan_from_team_id: string | null; status: string | null;
}

type SwapSummary = ReturnType<typeof swapValueFor>;

interface RunContext {
  env: Bindings;
  mode: DecisionMode;
  now: Date;
  club: AiClubState;
  /** Hodnota hráčů na výměnu podle nabídky (cache v rámci běhu). */
  swapValues: Map<string, SwapSummary>;
  /** Do kdy (reálný čas v ms) se smí v tomto běhu ptát modelu. */
  modelDeadline: number;
  /** Přestupní kurz z pondělní správy; načte se, až když se ptá model (undefined = nenačteno). */
  plan?: WeeklyTransferPlan | null;
}

/** Kdo o odpovědi rozhodl: model, náhradní pravidlo (výpadek, off, nesmysl), nebo kód (jediná možnost). */
type DecidedBy = "model" | "fallback" | "guard";

interface ModelTrace {
  model: string | null;
  raw: string | null;
  error: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number | null;
  prompt: string | null;
}

const NO_TRACE: ModelTrace = { model: null, raw: null, error: null, tokensIn: null, tokensOut: null, latencyMs: null, prompt: null };

/** Rozhodnutí AI trenéra s tím, kdo rozhodl a co bylo přípustné. */
interface Outcome<D, O> {
  decision: D;
  by: DecidedBy;
  options: O;
  trace: ModelTrace;
  /** Krátké zdůvodnění modelu. */
  reasoning: string | null;
}

type SaleOutcome = Outcome<SellerDecision, SellerOptions> & {
  /** Důvod, proč se teď nerozhodlo (výpadek modelu u slibu prodeje, čeká lepší nabídka): zkusí se další běh. */
  deferred?: string;
};
type PitchOutcome = Outcome<PitchDecision, PitchOptions>;

/** Poptávka AI klubu a hráč, kterého k ní někdo nabídl. */
interface PitchRow {
  id: string; player_id: string; pitching_team_id: string; created_at: string; demand_id: string; position: string;
  age_min: number; age_max: number; min_rating: number | null; max_price: number | null; role: string;
}

/** Co model o nabídce vidí navíc k číslům rozhodnutí (načte se, jen když se model ptá). */
interface SaleFacts {
  player: PlayerRow;
  analysis: SquadAnalysis;
  buyerClubTeamId: string;
  /** Nabídka, ke které můžou patřit hráči na výměnu; starý příhoz žádné nemá. */
  offerId: string | null;
}

function termsOf(offer: { upfront_pct?: number | null; installments?: number | null; sell_on_pct?: number | null }, amount: number): TransferTerms {
  return termsFromRow(offer, amount);
}

function currentAmount(offer: OfferRow): number {
  return offer.counter_amount != null ? offer.counter_amount : offer.offer_amount;
}

async function loadPlayer(db: D1Database, playerId: string): Promise<PlayerRow | null> {
  return db.prepare(
    "SELECT id, first_name, last_name, position, overall_rating, age, team_id, loan_from_team_id, status FROM players WHERE id = ?",
  ).bind(playerId).first<PlayerRow>();
}

function playerValue(p: { overall_rating: number; age: number; position: string }): number {
  return marketValue(p.overall_rating, p.age, p.position);
}

/**
 * Poslední tah v jednání (událost, jinak vznik nabídky) a klíč stavu jednání. Klíč nese
 * i počet tahů, takže dva tahy v jedné sekundě nesplynou do jednoho nároku na odpověď.
 */
async function lastAction(db: D1Database, offer: OfferRow, now: Date): Promise<{ at: Date; key: string }> {
  const row = await db.prepare(
    "SELECT COUNT(*) AS n, MAX(julianday(created_at)) AS last_jd FROM transfer_offer_events WHERE offer_id = ?",
  ).bind(offer.id).first<{ n: number; last_jd: number | null }>()
    .catch((e) => { logger.warn({ module: M }, `poslední tah nabídky ${offer.id}`, e); return null; });
  const fromEvents = row?.last_jd != null ? new Date(Math.round((row.last_jd - 2440587.5) * DAY_MS)) : null;
  const at = fromEvents ?? parseDbTime(offer.created_at) ?? now;
  return { at, key: `${row?.n ?? 0}|${offer.status}|${offer.last_action_by ?? "-"}|${at.toISOString()}` };
}

/** Hodnota hráčů na výměnu pro AI klub, jejich tržní hodnota a posty (cache v rámci běhu). */
async function swapValueOf(ctx: RunContext, offerId: string, analysis: SquadAnalysis): Promise<SwapSummary> {
  const cached = ctx.swapValues.get(offerId);
  if (cached) return cached;
  const out = swapValueFor(await loadSwapPlayersForValue(ctx.env.DB, offerId), analysis);
  ctx.swapValues.set(offerId, out);
  return out;
}

/**
 * Čisté hodnoty návrhů jiných klubů na téhož hráče, na které má AI teprve odpovědět (přestupy,
 * nepropadlé). Stejný metr jako u rozhodované nabídky (`netSaleValue`).
 */
async function waitingOfferValues(
  ctx: RunContext, player: PlayerRow, currentOfferId: string, analysis: SquadAnalysis, costs: SaleCosts,
): Promise<number[]> {
  const rows = await ctx.env.DB.prepare(
    `SELECT * FROM transfer_offers
      WHERE player_id = ? AND id != ? AND status IN ('pending', 'countered') AND COALESCE(offer_type, 'transfer') != 'loan'`,
  ).bind(player.id, currentOfferId).all<OfferRow>()
    .catch((e) => { logger.warn({ module: M }, `další nabídky na hráče ${player.id}`, e); return { results: [] as OfferRow[] }; });
  const values: number[] = [];
  for (const other of rows.results) {
    const expiresAt = parseDbTime(other.expires_at);
    if (expiresAt && expiresAt <= ctx.now) continue;
    const scope = await resolveOfferClubScope(ctx.env.DB, ctx.club.teamId, other);
    if (scope?.role !== "seller" || !scope.onTurn) continue;
    const swap = await swapValueOf(ctx, other.id, analysis);
    values.push(netSaleValue(termsOf(other, currentAmount(other)), swap.value, { ...costs, swapMarketValue: swap.marketValue }));
  }
  return values;
}

interface NegotiationHistory {
  previousAsks: number[];
  previousBids: number[];
  priorBreakOffs: number;
}

/**
 * Jednání téhož kupujícího o témže hráči za posledních 14 dní: co AI chtěla, co kupující
 * nabízel a kolikrát už AI jednání ukončila. Nová nabídka po stažení tak AI nevynuluje.
 */
async function negotiationHistory(
  ctx: RunContext,
  args: { playerId: string; buyerClubTeamId: string; currentOfferId: string; analysis: SquadAnalysis; costs: SaleCosts },
): Promise<NegotiationHistory> {
  if (args.buyerClubTeamId === "virtual_ai") return { previousAsks: [], previousBids: [], priorBreakOffs: 0 };
  const since = new Date(ctx.now.getTime() - HISTORY_DAYS * DAY_MS).toISOString();
  const rows = await ctx.env.DB.prepare(
    `SELECT e.offer_id, e.event_type, e.amount, e.upfront_pct, e.installments, e.sell_on_pct,
            COALESCE(t.parent_team_id, t.id, e.team_id) AS club_id
       FROM transfer_offer_events e
       JOIN transfer_offers o ON o.id = e.offer_id
       LEFT JOIN teams t ON t.id = e.team_id
      WHERE o.player_id = ?
        AND o.from_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?)
        AND julianday(e.created_at) >= julianday(?)
      ORDER BY julianday(e.created_at), e.rowid`,
  ).bind(args.playerId, args.buyerClubTeamId, args.buyerClubTeamId, since).all<{
    offer_id: string; event_type: string; amount: number | null; upfront_pct: number | null; installments: number | null;
    sell_on_pct: number | null; club_id: string;
  }>();

  const asks: number[] = [];
  const bids: Array<{ offerId: string; value: number }> = [];
  let breakOffs = 0;
  for (const r of rows.results) {
    const swap = await swapValueOf(ctx, r.offer_id, args.analysis);
    // Stejná čistá hodnota jako v rozhodnutí, ať se požadavky AI porovnávají se stejným metrem.
    const value = netSaleValue(termsOf(r, r.amount ?? 0), swap.value, { ...args.costs, swapMarketValue: swap.marketValue });
    if (r.club_id === ctx.club.teamId) {
      if (r.event_type === "counter") asks.push(value);
      if (r.event_type === "reject" || r.event_type === "withdraw") breakOffs++;
    } else if (r.club_id === args.buyerClubTeamId && (r.event_type === "offer" || r.event_type === "counter")) {
      bids.push({ offerId: r.offer_id, value });
    }
  }
  // Cena, kterou AI kupci řekla na dotaz (transfers/price-inquiry.ts), je požadavek jako protinávrh:
  // AI se k vyšší ceně nevrací. Cena z dotazu je vždy naráz, takže čistá hodnota = částka.
  const quotes = await ctx.env.DB.prepare(
    `SELECT quoted_price FROM transfer_inquiries
      WHERE player_id = ? AND buyer_team_id = ? AND seller_team_id = ? AND answer = 'price' AND quoted_price IS NOT NULL
        AND julianday(answered_at) >= julianday(?)`,
  ).bind(args.playerId, args.buyerClubTeamId, ctx.club.teamId, since).all<{ quoted_price: number }>()
    .catch((e) => { logger.warn({ module: M }, `ceny z dotazů na ${args.playerId}`, e); return { results: [] as { quoted_price: number }[] }; });
  for (const q of quotes.results) asks.push(q.quoted_price);
  // Poslední návrh kupujícího v téhle nabídce je ten, na který se odpovídá.
  for (let i = bids.length - 1; i >= 0; i--) {
    if (bids[i].offerId === args.currentOfferId) { bids.splice(i, 1); break; }
  }
  return { previousAsks: asks, previousBids: bids.map((b) => b.value), priorBreakOffs: breakOffs };
}

function summarizeSeller(player: PlayerRow, importance: string, decision: SellerDecision, offer: OfferRow): string {
  return `sell ${player.position} ${player.overall_rating} age ${player.age} (${importance}) `
    + `${offer.offer_type ?? "transfer"} from ${offer.from_team_id}: value=${decision.value} reservation=${decision.reservation}`
    + (decision.kind === "counter" ? ` ask=${decision.ask}` : "");
}

/** Druhy zápisů: odpověď na nabídku, jednání o nákupu, nabídnutí hráči k poptávce. */
type ReplyKind = "transfer_reply" | "transfer_negotiation" | "demand_pitch";

async function log(ctx: RunContext, entry: {
  kind: ReplyKind;
  contextRef: string; inputSummary: string; actions: unknown; executed: unknown; error?: string | null;
  /** Kdo rozhodl a stopa modelu. */
  outcome: Pick<Outcome<unknown, unknown>, "by" | "trace">;
}): Promise<void> {
  const trace = entry.outcome.trace;
  await logDecision(ctx.env.DB, {
    teamId: ctx.club.teamId, kind: entry.kind, mode: ctx.mode, model: trace.model,
    contextRef: entry.contextRef,
    inputSummary: trace.prompt ? `${entry.inputSummary}\n\n${trace.prompt}` : entry.inputSummary,
    rawOutput: trace.raw,
    actions: entry.actions, executed: entry.executed,
    usedFallback: entry.outcome.by === "fallback",
    error: [trace.error, entry.error].filter((e): e is string => !!e).join("; ") || null,
    tokensIn: trace.tokensIn, tokensOut: trace.tokensOut, latencyMs: trace.latencyMs,
  });
}

/** Do deníku: rozhodnutí, kdo rozhodl, zdůvodnění modelu a co bylo přípustné. */
function saleActions(outcome: SaleOutcome): Record<string, unknown> {
  return {
    ...outcome.decision,
    decidedBy: outcome.by,
    ...(outcome.reasoning ? { reasoning: outcome.reasoning } : {}),
    allowed: outcome.options.actions,
    counterRange: outcome.options.counter,
  };
}

/** Odpověď modelu (nebo null) a stopa volání. */
interface ModelAnswer {
  json: unknown | null;
  trace: ModelTrace;
}

/**
 * Zeptá se modelu, když smí: v režimu off, bez bindingu AI a po vyčerpání času běhu ne (pak
 * rozhodne náhradní pravidlo). Popis situace se sestaví, jen když se model opravdu ptá.
 */
async function consultModel(ctx: RunContext, req: {
  system: string; user: () => Promise<string>; schemaName: string; schema: Record<string, unknown>;
}): Promise<ModelAnswer> {
  if (ctx.mode === "off") return { json: null, trace: NO_TRACE };
  if (!ctx.env.AI) return { json: null, trace: { ...NO_TRACE, error: "chybí binding AI" } };
  if (Date.now() > ctx.modelDeadline) return { json: null, trace: { ...NO_TRACE, error: "čas na model v tomto běhu vyčerpán" } };
  const prompt = await req.user();
  const res = await callCoachModel(ctx.env, {
    system: req.system, user: prompt, maxTokens: 300,
    schema: { name: req.schemaName, schema: req.schema }, timeoutMs: MODEL_TIMEOUT_MS,
  });
  const trace: ModelTrace = {
    model: res.model, raw: res.raw, error: res.error ?? null, tokensIn: res.tokensIn ?? null, tokensOut: res.tokensOut ?? null,
    latencyMs: res.latencyMs, prompt,
  };
  return { json: res.json, trace: res.json ? trace : { ...trace, error: trace.error ?? "bez odpovědi modelu" } };
}

/** Přestupní kurz z pondělní správy, jednou za běh. */
async function weeklyPlan(ctx: RunContext): Promise<WeeklyTransferPlan | null> {
  if (ctx.plan === undefined) {
    // Dynamicky: transfer-market.ts importuje z tohoto modulu, statický import by byl kruh.
    const { loadWeeklyTransferPlan } = await import("./transfer-market");
    ctx.plan = await loadWeeklyTransferPlan(ctx.env.DB, ctx.club.teamId, ctx.now);
  }
  return ctx.plan;
}

/** Druhá strana obchodu: člověk, jiný AI klub, nebo klub mimo hru, a jestli je z našeho okresu. */
async function describeClub(ctx: RunContext, clubTeamId: string): Promise<TransferReplyContext["buyer"]> {
  if (clubTeamId === "virtual_ai") return { managedBy: "outside", sameDistrict: null };
  const row = await ctx.env.DB.prepare(
    "SELECT t.user_id, v.district FROM teams t LEFT JOIN villages v ON v.id = t.village_id WHERE t.id = ?",
  ).bind(clubTeamId).first<{ user_id: string | null; district: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `druhá strana obchodu ${clubTeamId}`, e); return null; });
  return {
    managedBy: row?.user_id === "ai" ? "computer" : "human",
    sameDistrict: row?.district && ctx.club.district ? row.district === ctx.club.district : null,
  };
}

/** Stručný popis situace pro model: povaha, peníze, kurz, hráč a jeho post, nabídka, jednání. */
async function saleContext(ctx: RunContext, input: SellerDecisionInput, options: SellerOptions, facts: SaleFacts): Promise<TransferReplyContext> {
  const { club } = ctx;
  const { player, analysis } = facts;
  const plan = await weeklyPlan(ctx);
  const samePosition = analysis.members
    .filter((m) => !m.isU21Roster && m.position === player.position && m.id !== player.id)
    .map((m) => m.rating)
    .sort((a, b) => b - a);
  const slots = formationSlots(analysis.formation) as Record<string, number>;
  const swapPlayers = facts.offerId ? await loadSwapPlayersForValue(ctx.env.DB, facts.offerId) : [];
  return {
    profile: club.profile,
    budget: club.budget,
    spendable: club.spendable,
    weeklyCosts: club.weeklyCosts,
    squadSize: analysis.seniorOwnCount,
    targetSquad: TARGET_SENIOR_SQUAD,
    dealsLast30: club.dealsLast30,
    dealLimit: club.dealLimit,
    overDealLimit: input.overDealLimit,
    plan: plan ? { stance: plan.stance, focus: plan.focus, chosenToSell: plan.sellIds.includes(player.id) } : null,
    player: {
      position: player.position,
      age: player.age,
      rating: player.overall_rating,
      marketValue: input.marketValue,
      importance: input.importance,
      injured: analysis.members.some((m) => m.id === player.id && m.injured),
      onLoanElsewhere: player.loan_from_team_id != null,
      listedPrice: input.listedPrice ?? null,
      samePosition,
      starters: slots[player.position] ?? 0,
      formation: analysis.formation,
      wish: input.playerInterest ?? null,
    },
    buyer: await describeClub(ctx, facts.buyerClubTeamId),
    offer: {
      type: input.offerType,
      loanDays: input.loanDays ?? null,
      terms: input.terms,
      swapPlayers: swapPlayers.map((p) => ({ ...p, useful: analysis.isUseful(p) })),
    },
    costs: input.saleCosts ?? NO_SALE_COSTS,
    salePromise: input.salePromise === true && input.offerType === "transfer",
    otherOffers: [...(input.competingValues ?? [])].sort((a, b) => b - a),
    history: { previousAsks: input.previousAsks, previousBids: input.previousBids, priorBreakOffs: input.priorBreakOffs },
    options,
  };
}

/** Víc přípustných možností: vybere model, bez něj (nebo při nesmyslu) náhradní pravidlo. */
async function askModel(ctx: RunContext, input: SellerDecisionInput, options: SellerOptions, facts: SaleFacts): Promise<SaleOutcome> {
  const fallback = (trace: ModelTrace): SaleOutcome => {
    const outcome: SaleOutcome = { decision: decideSellerReply(input), by: "fallback", options, trace, reasoning: null };
    // Slib prodeje nerozhoduje pravidlo: bez odpovědi modelu se odpověď odloží (v režimu off se model neptá vůbec).
    return input.salePromise && input.offerType === "transfer" && ctx.mode !== "off"
      ? { ...outcome, deferred: `slib prodeje bez odpovědi modelu: ${trace.error ?? "model není k dispozici"}` }
      : outcome;
  };
  const answer = await consultModel(ctx, {
    system: TRANSFER_REPLY_SYSTEM_PROMPT,
    user: async () => renderTransferReplyPrompt(await saleContext(ctx, input, options, facts)),
    schemaName: "transfer_reply", schema: transferReplySchema(options),
  });
  if (answer.json === null) return fallback(answer.trace);
  const check = validateTransferReply(answer.json, options);
  if (!check.ok) return fallback({ ...answer.trace, error: `neplatná odpověď modelu: ${check.error}` });
  const decision = sellerDecisionFromChoice(input, options, check.choice);
  if (!decision) return fallback({ ...answer.trace, error: "neplatná odpověď modelu: protinávrh nejde sestavit" });
  return { decision, by: "model", options, trace: answer.trace, reasoning: check.reason || null };
}

/**
 * Odpověď AI prodávajícího: jediná přípustná možnost rozhodne kód, jinak model a při výpadku
 * pravidlo. Před provedením vždy pojistka: pod rezervaci nic, ať rozhodl kdokoli (spec 3.7).
 */
async function decideSale(ctx: RunContext, input: SellerDecisionInput, facts: SaleFacts): Promise<SaleOutcome> {
  const options = sellerOptions(input);
  const outcome: SaleOutcome = options.forced
    ? { decision: options.forced, by: "guard", options, trace: NO_TRACE, reasoning: null }
    : await askModel(ctx, input, options, facts);
  if (outcome.deferred) return outcome;
  const violation = sellerGuardViolation(input, options, outcome.decision);
  if (!violation) return outcome;
  // Nemá nastat (odpověď modelu je zkontrolovaná, pravidlo pod rezervaci nejde), ale kdyby: odmítnout.
  logger.error({ module: M }, `odpověď AI klubu ${ctx.club.teamId} na ${input.offerId} porušila pojistku prodeje: ${violation}`);
  return {
    ...outcome,
    decision: { kind: "reject", reason: "guard", value: options.value, reservation: options.reservation },
    trace: { ...outcome.trace, error: [outcome.trace.error, `pojistka: ${violation}`].filter((e): e is string => !!e).join("; ") },
  };
}

/**
 * Když AI pustí oporu, rozhodne model, jestli a jakou poptávku po náhradě vypíše (post, věk,
 * strop ceny; replacement-demand-decision.ts). Kód hlídá meze: strop do peněz nad rezervou
 * a 1,5 tržní hodnoty prodaného hráče, hodnocení nejvýš o 6 pod prodaným. Když model neodpoví,
 * poptávka se nezaloží; pevné parametry z kódu platí jen v režimu off (model se neptá vůbec).
 */
async function planReplacement(ctx: RunContext, player: PlayerRow, price: number): Promise<void> {
  const db = ctx.env.DB;
  const teamId = ctx.club.teamId;
  const value = playerValue(player);
  const minRating = Math.max(1, player.overall_rating - 6);
  const { createDemand } = await import("../transfers/demands");
  const create = async (input: { position: SquadPosition; ageMin: number; ageMax: number; maxPrice: number }) => {
    // Požadavek jen takový, na jaký klub má (valuation.ts `realisticDemandRating`), jinak poptávka nebude.
    const rating = realisticDemandRating(input.position, minRating, input.maxPrice);
    if (rating === null) {
      logger.info({ module: M }, `náhrada za ${player.id} bez poptávky: za ${input.maxPrice} Kč nekoupí hráče ${input.position} kolem ${minRating}`);
      return { ok: false as const, error: "na takového hráče klub nemá" };
    }
    const res = await createDemand(db, teamId, { ...input, role: "starter", note: null, minRating: rating, skills: [] })
      .catch((e) => { logger.warn({ module: M }, `poptávka na náhradu ${player.id}`, e); return null; });
    if (res && !res.ok) logger.info({ module: M }, `náhrada za ${player.id} bez poptávky: ${res.error}`);
    return res;
  };
  if (ctx.mode === "off") {
    await create({ position: player.position as SquadPosition, ageMin: 18, ageMax: 31, maxPrice: Math.max(1000, Math.round(value * 1.1 / 1000) * 1000) });
    return;
  }

  // Stav po prodeji: peníze z přestupu už klub má, hráč v kádru není.
  const club = await loadAiClubState(db, teamId, ctx.club.profile, ctx.now) ?? ctx.club;
  const bounds = replacementPriceBounds({ spendable: club.spendable, soldValue: value, capRatio: MARKET_BUY_CAP });
  const taken = await db.prepare("SELECT position FROM transfer_demands WHERE team_id = ? AND status = 'active' AND expires_at > ?")
    .bind(teamId, ctx.now.toISOString()).all<{ position: string }>()
    .catch((e) => { logger.warn({ module: M }, `poptávky klubu ${teamId}`, e); return { results: [] as Array<{ position: string }> }; });
  const rctx: ReplacementDemandContext | null = bounds ? {
    teamName: club.name, profile: club.profile, budget: club.budget, spendable: club.spendable,
    squadSize: club.analysis.seniorOwnCount, targetSquad: TARGET_SENIOR_SQUAD,
    sold: { position: player.position, age: player.age, rating: player.overall_rating, marketValue: value, price },
    remaining: club.analysis.members.filter((m) => !m.isU21Roster && m.position === player.position && m.id !== player.id)
      .map((m) => m.rating).sort((a, b) => b - a),
    starters: (formationSlots(club.analysis.formation) as Record<string, number>)[player.position] ?? 0,
    taken: [...new Set(taken.results.map((r) => r.position))],
    ...bounds,
  } : null;
  // Na poptávku nejsou peníze nebo už běží na všechny posty: není o čem rozhodovat.
  if (!rctx || replacementPositions(rctx).length === 0) return;

  const answer = await consultModel(ctx, {
    system: REPLACEMENT_SYSTEM_PROMPT, user: async () => renderReplacementDemandPrompt(rctx),
    schemaName: "replacement_demand", schema: replacementDemandSchema(rctx),
  });
  const decision = answer.json === null ? null : validateReplacementDemand(answer.json, rctx);
  const trace = decision || answer.json === null ? answer.trace : { ...answer.trace, error: "neplatná odpověď modelu" };
  let executed: Record<string, unknown> = { posted: false };
  if (decision?.post && ctx.mode !== "shadow") {
    const band = REPLACEMENT_AGE_BANDS.find((b) => b.key === decision.ages) ?? REPLACEMENT_AGE_BANDS[1];
    const res = await create({ position: decision.position, ageMin: band.ageMin, ageMax: band.ageMax, maxPrice: decision.maxPrice });
    executed = res?.ok ? { posted: true, demandId: res.id } : { posted: false, error: res && !res.ok ? res.error : "poptávku nešlo založit" };
  } else if (decision?.post) {
    executed = { posted: false, shadow: true };
  } else if (!decision) {
    executed = { posted: false, deferred: true };
  }
  await logDecision(db, {
    teamId, kind: "replacement_demand", mode: ctx.mode, model: trace.model, contextRef: player.id,
    inputSummary: trace.prompt ?? `sold ${player.position} ${player.overall_rating} for ${price}`,
    rawOutput: trace.raw,
    actions: decision ? { ...decision, decidedBy: "model", minRating, priceRange: [rctx.minPrice, rctx.maxPrice] } : { post: false, decidedBy: "guard", deferred: true },
    executed, usedFallback: false, error: trace.error,
    tokensIn: trace.tokensIn, tokensOut: trace.tokensOut, latencyMs: trace.latencyMs,
  });
}

/** Chyba služby, kterou má smysl zkusit znovu příští hodinu (výpadek), ne trest pro protistranu. */
export class RetryLaterError extends Error {}

/**
 * Co dělat, když služba akci AI nepřijala: 500 = zkusit příště (nárok se uvolní), 409/410 =
 * jednání se mezitím pohnulo nebo skončilo (nic), jinak (kupující nemá peníze, hráč už
 * nepatří klubu, propojené kluby) jednání ukončit, ať nabídka nevisí.
 */
function failureOutcome(res: { status: number; error: string }): "retry" | "settled" | "close" {
  if (res.status >= 500) return "retry";
  if (res.status === 409 || res.status === 410) return "settled";
  return "close";
}

/** Provede rozhodnutí prodávajícího přes služby. V režimu shadow nic neprovede. */
async function executeSellerDecision(ctx: RunContext, offer: OfferRow, decision: SellerDecision, swapValue: number, costs: SaleCosts): Promise<{ executed: string; error?: string; note?: string }> {
  if (ctx.mode === "shadow") return { executed: "shadow" };
  const { env, club } = ctx;
  const closeAfter = async (res: { status: number; error: string; reason?: string }, what: string): Promise<{ executed: string; error?: string; note?: string }> => {
    const outcome = failureOutcome(res);
    if (outcome === "retry") throw new RetryLaterError(`${what}: ${res.error}`);
    if (outcome === "settled") return { executed: `${what}_settled_meanwhile`, error: res.error };
    // Klub by prodal, jen obchod teď nejde (kupující nemá na zálohu a poplatek, hráč je
    // v registrační lhůtě): bez blokace kupce a bez truc hráče, ať se kupující dozví proč
    // a může přijít znovu.
    const rej = await rejectTransferOffer(env, club.teamId, offer.id,
      res.reason === "buyer_funds"
        ? { message: "Dohodli bychom se, ale na zálohu a poplatek teď nemáte. Až budete mít, ozvěte se znovu.", notSellersChoice: true }
        : res.reason === "registration_window"
          ? { message: `Dohodli bychom se, jenže ${res.error}`, notSellersChoice: true }
          : {});
    // Kupující bez peněz a registrační lhůta jsou běžný konec obchodu, ne chyba trenéra (hlídač by křičel).
    if (rej.ok && (res.reason === "buyer_funds" || res.reason === "registration_window")) {
      return { executed: `rejected_after_failed_${what}`, note: res.error };
    }
    return { executed: rej.ok ? `rejected_after_failed_${what}` : "failed", error: res.error };
  };
  if (decision.kind === "accept") {
    const res = await acceptTransferOffer(env, club.teamId, offer.id);
    return res.ok ? { executed: "accepted" } : closeAfter(res, "accept");
  }
  if (decision.kind === "counter") {
    const t = decision.terms;
    const res = await counterTransferOffer(env, club.teamId, offer.id, {
      amount: t.amount, upfrontPct: t.upfrontPct, installments: t.installments, sellOnPct: t.sellOnPct,
    });
    if (res.ok) return { executed: "countered" };
    // Splátky by kupující neutáhl nebo nesedí podmínky: stejná čistá hodnota hotově.
    if (failureOutcome(res) === "close" && t.installments > 0) {
      const lump = termsForValue(decision.ask, { amount: 0, upfrontPct: 100, installments: 0, sellOnPct: t.sellOnPct }, swapValue, costs);
      if (!transferTermsError(lump) && (lump.amount > 0 || swapValue > 0)) {
        const retry = await counterTransferOffer(env, club.teamId, offer.id, { ...lump });
        if (retry.ok) return { executed: "countered_lump_sum" };
      }
    }
    return closeAfter(res, "counter");
  }
  const rej = await rejectTransferOffer(env, club.teamId, offer.id);
  if (rej.ok) return { executed: "rejected" };
  if (failureOutcome(rej) === "retry") throw new RetryLaterError(`reject: ${rej.error}`);
  return { executed: "failed", error: rej.error };
}

/** AI klub je prodávající (nebo vlastník hostovaného hráče) a je na tahu. */
async function replyAsSeller(ctx: RunContext, offer: OfferRow, buyerClubTeamId: string): Promise<boolean> {
  const db = ctx.env.DB;
  const { club } = ctx;
  const player = await loadPlayer(db, offer.player_id);
  if (!player) {
    const res = ctx.mode === "shadow" ? null : await rejectTransferOffer(ctx.env, club.teamId, offer.id);
    const executed = ctx.mode === "shadow" ? "shadow" : res?.ok ? "rejected" : "failed";
    await log(ctx, {
      kind: "transfer_reply", contextRef: offer.id, inputSummary: `player ${offer.player_id} missing`,
      actions: { kind: "reject", reason: "player_missing", decidedBy: "guard" }, executed, error: res && !res.ok ? res.error : null,
      outcome: { by: "guard", trace: NO_TRACE },
    });
    return true;
  }
  const mv = playerValue(player);
  // Hráči, na které už běží protinávrh AI, se počítají jako prodaní: kupující je může přijmout
  // kdykoli a všechny najednou. Hráč půjčený jinam (odkup z hostování) se posoudí na své soupisce.
  const committed = await loadCommittedPlayerIds(db, club.teamId, offer.id);
  const inSquad = club.members.some((m) => m.id === player.id);
  const analysis = inSquad && ![...committed].some((id) => id !== player.id && club.members.some((m) => m.id === id))
    ? club.analysis
    : analyzeSquad(squadForSale(club.members, player, club.teamId, committed), club.profile);
  const importance = analysis.importanceOf(player.id);
  // Prostředky výměny se ocení až nad kádrem po odečtení protinávrhů, ať „užitečný“ sedí.
  ctx.swapValues.clear();
  const swap = await swapValueOf(ctx, offer.id, analysis);
  const block = analysis.sellBlock(player.id, swap.incoming);
  const costs = await loadSaleCosts(db, club.teamId, player.id, swap.marketValue);
  const history = await negotiationHistory(ctx, { playerId: player.id, buyerClubTeamId, currentOfferId: offer.id, analysis, costs });
  const listing = await db.prepare("SELECT asking_price FROM transfer_listings WHERE player_id = ? AND team_id = ? AND status = 'active'")
    .bind(player.id, club.teamId).first<{ asking_price: number }>()
    .catch((e) => { logger.warn({ module: M }, `inzerát hráče ${player.id}`, e); return null; });
  // Slib prodeje nespokojenému hráči (jen slib tohoto klubu): model o něm ví, rezervací je tržní hodnota.
  const salePromise = offer.offer_type !== "loan" && (await activeSalePromise(db, player.id, ctx.now, club.teamId)) !== null;
  const competingValues = offer.offer_type === "loan" ? [] : await waitingOfferValues(ctx, player, offer.id, analysis, costs);

  const input: SellerDecisionInput = {
    offerId: offer.id,
    offerType: offer.offer_type === "loan" ? "loan" : "transfer",
    terms: termsOf(offer, currentAmount(offer)),
    loanDays: offer.loan_duration,
    marketValue: mv,
    age: player.age,
    importance,
    block,
    profile: club.profile,
    playerId: player.id,
    now: ctx.now,
    swapValue: swap.value,
    virtualBuyer: buyerClubTeamId === "virtual_ai",
    previousAsks: history.previousAsks,
    previousBids: history.previousBids,
    priorBreakOffs: history.priorBreakOffs,
    overDealLimit: club.overDealLimit,
    listedPrice: listing?.asking_price ?? null,
    saleCosts: costs,
    salePromise,
    competingValues,
    // Snímek zájmu hráče z doby nabídky (transfers/player-interest.ts): přání hráče posune cenu.
    playerInterest: typeof offer.player_interest === "number" ? offer.player_interest : null,
  };
  // Čeká lepší nabídka jiného klubu: nejdřív se odpoví na ni (běh je řadí od nejlepší), tahle počká.
  const offerValue = netSaleValue(input.terms, input.swapValue, costs);
  const better = betterWaitingOffer(input, offerValue);
  const sale: SaleOutcome = better !== null
    ? {
      decision: { kind: "reject", reason: "better_offer_waiting", value: offerValue, reservation: 0 },
      by: "guard", options: sellerOptions(input), trace: NO_TRACE, reasoning: null,
      deferred: `na hráče čeká lepší nabídka (${better} > ${offerValue})`,
    }
    : await decideSale(ctx, input, { player, analysis, buyerClubTeamId, offerId: offer.id });
  if (sale.deferred) {
    // Odklad se opakuje každou hodinu, dokud důvod trvá: do deníku jen poprvé.
    const noted = await db.prepare(
      "SELECT 1 AS x FROM ai_coach_decisions WHERE team_id = ? AND kind = 'transfer_reply' AND context_ref = ? AND mode = ? AND executed LIKE '%deferred%' LIMIT 1",
    ).bind(club.teamId, offer.id, ctx.mode).first<{ x: number }>()
      .catch((e) => { logger.warn({ module: M, teamId: club.teamId }, `deník odkladu odpovědi na ${offer.id}`, e); return null; });
    if (!noted) {
      await log(ctx, {
        kind: "transfer_reply", contextRef: offer.id,
        inputSummary: summarizeSeller(player, importance, sale.decision, offer),
        actions: { deferred: true, decidedBy: sale.by, allowed: sale.options.actions }, executed: "deferred", error: sale.deferred,
        outcome: { by: "guard", trace: sale.trace },
      });
    }
    throw new RetryLaterError(sale.deferred);
  }
  const result = await executeSellerDecision(ctx, offer, sale.decision, swap.value, costs);
  if (result.executed === "accepted" && importance === "key" && offer.offer_type !== "loan") {
    await planReplacement(ctx, player, currentAmount(offer))
      .catch((e) => logger.warn({ module: M, teamId: club.teamId }, `poptávka na náhradu za ${player.id}`, e));
  }
  await log(ctx, {
    kind: "transfer_reply", contextRef: offer.id,
    inputSummary: summarizeSeller(player, importance, sale.decision, offer),
    actions: saleActions(sale), executed: result.note ? { result: result.executed, note: result.note } : result.executed,
    error: result.error, outcome: sale,
  });
  return true;
}

/** Poplatek, který AI nejvýš zaplatí za hostování (10 % tržní hodnoty měsíčně podle potřeby). */
function maxLoanFee(mv: number, days: number, need: number, spendable: number): number {
  return Math.min(spendable, ceil100(mv * 0.1 * Math.max(1, days / 30) * (0.5 + need)));
}

/** AI klub je kupující a prodávající mu poslal protinávrh. */
async function replyAsBuyer(ctx: RunContext, offer: OfferRow, sellerClubTeamId: string): Promise<boolean> {
  const db = ctx.env.DB;
  const { club } = ctx;
  const player = await loadPlayer(db, offer.player_id);
  const execute = async (kind: "accept" | "counter" | "withdraw", terms?: TransferTerms): Promise<{ executed: string; error?: string }> => {
    if (ctx.mode === "shadow") return { executed: "shadow" };
    const withdrawAfter = async (res: { status: number; error: string }, what: string) => {
      const outcome = failureOutcome(res);
      if (outcome === "retry") throw new RetryLaterError(`${what}: ${res.error}`);
      if (outcome === "settled") return { executed: `${what}_settled_meanwhile`, error: res.error };
      const w = await withdrawTransferOffer(ctx.env, club.teamId, offer.id);
      return { executed: w.ok ? `withdrawn_after_failed_${what}` : "failed", error: res.error };
    };
    if (kind === "accept") {
      const res = await acceptTransferOffer(ctx.env, club.teamId, offer.id);
      return res.ok ? { executed: "accepted" } : withdrawAfter(res, "accept");
    }
    if (kind === "counter" && terms) {
      const res = await counterTransferOffer(ctx.env, club.teamId, offer.id, { ...terms });
      return res.ok ? { executed: "countered" } : withdrawAfter(res, "counter");
    }
    const w = await withdrawTransferOffer(ctx.env, club.teamId, offer.id);
    if (w.ok) return { executed: "withdrawn" };
    if (failureOutcome(w) === "retry") throw new RetryLaterError(`withdraw: ${w.error}`);
    return { executed: "failed", error: w.error };
  };

  if (!player || !hasRoomFor(club.analysis, player.position)) {
    // Hráč je pryč nebo by se nevešel na soupisku: jediná možnost je stáhnout, rozhodne kód.
    const result = await execute("withdraw");
    await log(ctx, {
      kind: "transfer_negotiation", contextRef: offer.id, inputSummary: `buy ${offer.player_id}: no longer possible`,
      actions: { kind: "withdraw", reason: player ? "squad_full" : "player_missing", decidedBy: "guard" },
      executed: result.executed, error: result.error, outcome: { by: "guard", trace: NO_TRACE },
    });
    return true;
  }
  // Prodávající si v protinávrhu řekl o hráče AI klubu na výměnu (counterTransferOffer, swapPlayerIds).
  // AI hráče na výměnu nedává: vrátí stejné peníze bez výměny, a když to nejde, jednání ukončí.
  const requestedSwap = await db.prepare("SELECT COUNT(*) AS n FROM transfer_offer_swap_players WHERE offer_id = ?").bind(offer.id)
    .first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, `hráči na výměnu u ${offer.id}`, e); return null; });
  if ((requestedSwap?.n ?? 0) > 0) {
    const terms = termsOf(offer, currentAmount(offer));
    let result: { executed: string; error?: string };
    if (ctx.mode === "shadow") {
      result = { executed: "shadow" };
    } else if (terms.amount > 0) {
      const res = await counterTransferOffer(ctx.env, club.teamId, offer.id, { ...terms, swapPlayerIds: [] });
      result = res.ok ? { executed: "countered_without_swap" } : await execute("withdraw").then((w) => ({ ...w, error: res.error }));
    } else {
      result = await execute("withdraw");
    }
    await log(ctx, {
      kind: "transfer_negotiation", contextRef: offer.id, inputSummary: `buy ${offer.player_id}: seller asked for swap players`,
      actions: { kind: terms.amount > 0 ? "counter" : "withdraw", reason: "no_swap_players", amount: terms.amount, decidedBy: "guard" },
      executed: result.executed, error: result.error ?? null, outcome: { by: "guard", trace: NO_TRACE },
    });
    return true;
  }

  const mv = playerValue(player);
  const need = club.analysis.needs.find((n) => n.position === player.position)?.need ?? 0.3;
  const amount = currentAmount(offer);

  const events = await db.prepare(
    `SELECT e.event_type, e.amount FROM transfer_offer_events e LEFT JOIN teams t ON t.id = e.team_id
      WHERE e.offer_id = ? AND COALESCE(t.parent_team_id, t.id, e.team_id) = ? ORDER BY julianday(e.created_at), e.rowid`,
  ).bind(offer.id, club.teamId).all<{ event_type: string; amount: number | null }>();
  const own = events.results.filter((e) => e.event_type === "offer" || e.event_type === "counter");
  // Starší nabídka bez záznamu tahů: poslední vlastní návrh je částka nabídky.
  const ownBids = own.length > 0 ? own.map((e) => e.amount ?? 0) : [offer.offer_amount];
  const rounds = events.results.filter((e) => e.event_type === "counter").length;
  const seller = await describeClub(ctx, sellerClubTeamId);

  // Model navrhuje v mezích kódu (strop, bez procent, nad vlastní poslední návrh), pravidlo
  // `decideBuyerReply` rozhoduje bez modelu. Čas běhu na model sdílí s odpověďmi na nabídky.
  const decideAndExecute = async (maxPrice: number, loanDays: number | null, ruleMaxPrice?: number): Promise<boolean> => {
    const { reply: decision, ...outcome } = await decideBuyerReplyByModel({
      teamName: club.name, profile: club.profile, spendable: club.spendable,
      player: { position: player.position, age: player.age, rating: player.overall_rating, ratingRange: null, estimatedValue: mv },
      seller: seller.managedBy === "computer" ? "ai" : "human",
      listedPrice: null, terms: termsOf(offer, amount), maxPrice, ruleMaxPrice, ownBids, rounds, loanDays,
    }, { useModel: ctx.mode !== "off", ai: ctx.env, budget: { left: Date.now() > ctx.modelDeadline ? 0 : 1 } });
    const result = await execute(decision.kind, decision.kind === "counter" ? decision.terms : undefined);
    await logNegotiationDecision(db, {
      teamId: club.teamId, mode: ctx.mode, contextRef: offer.id, ctx: outcome.ctx, outcome,
      executed: result.error ? { result: result.executed, error: result.error } : result.executed,
    });
    return true;
  };

  if (offer.offer_type === "loan") {
    // Poplatek za hostování, o které AI požádala: model v mezích stropu podle potřeby a délky.
    const loanDays = offer.loan_duration ?? 30;
    return decideAndExecute(maxLoanFee(mv, loanDays, need, club.spendable), loanDays);
  }

  // Meziligový poplatek platí kupující navíc: strop ceny se o něj sníží.
  const { computeTransferLevies } = await import("../competition/transfer-levy");
  const sellerLeague = await db.prepare("SELECT league_id FROM teams WHERE id = ?").bind(player.loan_from_team_id ?? player.team_id)
    .first<{ league_id: string | null }>().catch((e) => { logger.warn({ module: M }, `liga prodávajícího ${sellerClubTeamId}`, e); return null; });
  const levies = await computeTransferLevies(db, { buyerLeagueId: club.leagueId, sellerLeagueId: sellerLeague?.league_id, amount: 100_000, isLoan: false })
    .catch((e) => { logger.warn({ module: M }, "poplatky z přestupu pro strop ceny", e); return null; });
  const feeShare = levies ? levies.adminFee / 100_000 : 0;
  const net = (price: number) => Math.floor(price / (1 + feeShare) / 100) * 100;
  // Strop modelu je stejný jako u první nabídky (`buyCeiling`). S nižším stropem AI odcházela
  // z jednání, protože její vlastní nabídka už ležela nad ním.
  const maxPrice = net(buyCeiling({ marketValue: mv, spendable: club.spendable }));
  const ruleMaxPrice = net(maxBuyPrice({
    marketValue: mv, need, profile: club.profile, playerId: player.id, now: ctx.now, spendable: club.spendable,
  }));

  return decideAndExecute(maxPrice, null, ruleMaxPrice);
}

/** Staré příhozy (`transfer_bids`) na inzeráty AI klubu: posoudí se jako nabídka hotově. */
async function replyToLegacyBids(ctx: RunContext, budget: { left: number }): Promise<number> {
  const db = ctx.env.DB;
  const { club } = ctx;
  const rows = await db.prepare(
    `SELECT tb.id, tb.team_id AS buyer_team_id, tb.amount, tb.counter_amount, tb.last_action_by, tb.status, tb.created_at,
            tl.player_id, tl.asking_price
       FROM transfer_bids tb JOIN transfer_listings tl ON tl.id = tb.listing_id
      WHERE tl.team_id = ? AND tl.status = 'active' AND tb.status IN ('pending', 'countered')
        AND (tb.last_action_by IS NULL OR tb.last_action_by != ?)
      ORDER BY tb.created_at LIMIT 10`,
  ).bind(club.teamId, club.teamId).all<{
    id: string; buyer_team_id: string; amount: number; counter_amount: number | null; last_action_by: string | null; status: string;
    created_at: string; player_id: string; asking_price: number;
  }>().catch((e) => { logger.warn({ module: M }, "staré příhozy na inzeráty AI klubu", e); return { results: [] }; });

  let handled = 0;
  for (const bid of rows.results) {
    if (budget.left <= 0) break;
    const created = parseDbTime(bid.created_at) ?? ctx.now;
    if (ctx.now < replyDueAt(created, null, replyDelayHours(`bid|${bid.id}|${bid.status}`, club.profile))) continue;
    if (!(await claimCoachTask(db, club.teamId, claimTask(ctx.mode, `transfer_bid:${bid.id}`), `${bid.status}|${bid.counter_amount ?? bid.amount}`))) continue;
    const player = await loadPlayer(db, bid.player_id);
    if (!player) continue;
    const mv = playerValue(player);
    const amount = bid.counter_amount ?? bid.amount;
    const committed = await loadCommittedPlayerIds(db, club.teamId, bid.id);
    const analysis = analyzeSquad(squadForSale(club.members, player, club.teamId, committed), club.profile);
    const costs = await loadSaleCosts(db, club.teamId, player.id, 0);
    const input: SellerDecisionInput = {
      offerId: bid.id, offerType: "transfer", terms: { amount, upfrontPct: 100, installments: 0, sellOnPct: 0 },
      marketValue: mv, age: player.age, importance: analysis.importanceOf(player.id), block: analysis.sellBlock(player.id),
      profile: club.profile, playerId: player.id, now: ctx.now, swapValue: 0, virtualBuyer: false,
      previousAsks: bid.last_action_by === club.teamId && bid.counter_amount ? [bid.counter_amount] : [],
      previousBids: [], priorBreakOffs: 0, overDealLimit: club.overDealLimit, listedPrice: bid.asking_price, saleCosts: costs,
      salePromise: (await activeSalePromise(db, player.id, ctx.now, club.teamId)) !== null,
    };
    const sale = await decideSale(ctx, input, { player, analysis, buyerClubTeamId: bid.buyer_team_id, offerId: null });
    if (sale.deferred) {
      // Slib prodeje bez odpovědi modelu: příhoz počká na další běh.
      await releaseCoachTask(db, club.teamId, claimTask(ctx.mode, `transfer_bid:${bid.id}`), `${bid.status}|${bid.counter_amount ?? bid.amount}`);
      logger.warn({ module: M, teamId: club.teamId }, `příhoz ${bid.id} odložen: ${sale.deferred}`);
      continue;
    }
    const decision = sale.decision;
    let executed = "shadow";
    let error: string | undefined;
    if (ctx.mode !== "shadow") {
      const res = decision.kind === "accept" ? await acceptListingBid(ctx.env, club.teamId, bid.id)
        : decision.kind === "counter" ? await counterListingBid(ctx.env, club.teamId, bid.id, { amount: decision.terms.amount })
        : await rejectListingBid(ctx.env, club.teamId, bid.id);
      executed = res.ok ? decision.kind : "failed";
      if (!res.ok) {
        error = res.error;
        if (decision.kind !== "reject") await rejectListingBid(ctx.env, club.teamId, bid.id);
      }
    }
    await log(ctx, {
      kind: "transfer_reply", contextRef: bid.id, inputSummary: `legacy bid ${amount} on ${player.position} ${player.overall_rating}`,
      actions: saleActions(sale), executed, error, outcome: sale,
    });
    handled++;
    budget.left--;
  }
  return handled;
}

const PITCH_ACCEPT_REPLIES = [
  "Díky, {player} nás zajímá. Nabídku jsme vám poslali.",
  "Tohle by mohlo sedět. Nabídka je u vás, jméno na ní: {player}.",
  "{player} se nám hodí. Koukněte do nabídek.",
  "Přišlo to v pravou chvíli. Nabídku máte u sebe, tak dejte vědět.",
  "Beru to vážně, {player} by u nás hrál. Číslo najdete v nabídkách.",
  "Dobrý tip. Nabídka odešla, zbytek je na vás.",
];
const PITCH_DECLINE_REPLIES = [
  "Díky za tip, ale {player} není hráč, kterého teď hledáme.",
  "Za nabídku díky, na tohle místo chceme jiného hráče.",
  "Tentokrát ne. {player} by u nás místo hledal těžko.",
  "Vážně jsem o tom přemýšlel, ale nesedí mi to do sestavy.",
  "Díky, že jste se ozvali. Hledáme trochu jiný typ.",
  "Nechám to být. Ať {player} hraje tam, kde o něj stojí.",
];
/** Klub je na limitu nákupů nebo rozjetých nabídek: o hráči se nerozhoduje, jen se slušně odpoví. */
const PITCH_NOT_BUYING_REPLIES = [
  "Díky za nabídku, ale teď nekupujeme. Zkuste to později.",
  "Za tip díky. Teď máme rozjednáno dost, další nákup neřešíme.",
  "Kádr mám plný a pokladnu prázdnou. Teď nekupujeme.",
  "Díky, ale teď nekupujeme, rozjednaných věcí mám až dost.",
  "Teď další nákup neřešíme. Až dojednám, co mám na stole, klidně se ozvěte znovu.",
];

function pickReply(pool: string[], key: string, playerName: string): string {
  return pool[Math.floor(stableUnit(key) * pool.length) % pool.length].replace("{player}", playerName);
}

/** Nabídnutý hráč, jak ho vidí rozhodnutí, a jméno do slušné odpovědi. */
interface PitchEntry {
  row: PitchRow;
  candidate: PitchCandidate;
  playerName: string;
}

/** Splní hráč poptávku, je pořád u klubu, který ho nabídl, a kolik za něj AI nejvýš dá. */
async function pitchEntry(ctx: RunContext, pitch: PitchRow): Promise<PitchEntry> {
  const db = ctx.env.DB;
  const { club } = ctx;
  const player = await loadPlayer(db, pitch.player_id);
  if (!player) {
    return {
      row: pitch, playerName: "hráč",
      candidate: { pitchId: pitch.id, playerId: pitch.player_id, position: pitch.position, age: 0, rating: 0, marketValue: 0, fits: false, maxPrice: 0, openingBid: 0 },
    };
  }
  const stillThere = !player.loan_from_team_id && (player.status == null || player.status === "active")
    && (await resolveClubTeamId(db, player.team_id)) === pitch.pitching_team_id;
  // Marod na víc než dva týdny poptávku nesplní (stejná mez jako u vlastního výběru na trhu).
  const { loadPlayerFitness } = await import("./transfer-market");
  const injuryDays = (await loadPlayerFitness(db, [player.id])).get(player.id)?.injuryDays ?? null;
  const healthy = injuryDays === null || injuryDays <= MAX_INJURY_DAYS_TO_BUY;
  const fits = stillThere && healthy && player.position === pitch.position
    && player.age >= pitch.age_min && player.age <= pitch.age_max
    && player.overall_rating >= (pitch.min_rating ?? 0);
  const mv = playerValue(player);
  const need = club.analysis.needs.find((n) => n.position === player.position)?.need ?? 0.4;
  const maxPrice = Math.min(pitch.max_price ?? Number.POSITIVE_INFINITY, maxBuyPrice({
    marketValue: mv, need, profile: club.profile, playerId: player.id, now: ctx.now, spendable: club.spendable,
  }));
  return {
    row: pitch, playerName: `${player.first_name} ${player.last_name}`,
    candidate: {
      pitchId: pitch.id, playerId: player.id, position: player.position, age: player.age, rating: player.overall_rating,
      marketValue: mv, fits, maxPrice, openingBid: openingBid(maxPrice, mv, club.profile, player.id, ctx.now),
    },
  };
}

/** Popis pro model: povaha, peníze, kurz, poptávka a vhodní hráči s mezemi nabídky. */
async function pitchContext(ctx: RunContext, demand: PitchRow, entries: PitchEntry[], options: PitchOptions, keys: Map<string, string>): Promise<PitchContext> {
  const { club } = ctx;
  const analysis = club.analysis;
  const plan = await weeklyPlan(ctx);
  const byPitch = new Map(entries.map((e) => [e.row.id, e]));
  const candidates: PitchContext["candidates"] = [];
  for (const [key, pitchId] of keys) {
    const entry = byPitch.get(pitchId);
    const bounds = options.eligible.find((b) => b.pitchId === pitchId);
    if (!entry || !bounds) continue;
    const c = entry.candidate;
    candidates.push({
      key, position: c.position, age: c.age, rating: c.rating, marketValue: c.marketValue,
      seller: await describeClub(ctx, entry.row.pitching_team_id), min: bounds.min, max: bounds.max,
    });
  }
  return {
    profile: club.profile, budget: club.budget, spendable: club.spendable, weeklyCosts: club.weeklyCosts,
    squadSize: analysis.seniorOwnCount, targetSquad: TARGET_SENIOR_SQUAD,
    plan: plan ? { stance: plan.stance, focus: plan.focus } : null,
    demand: { position: demand.position, ageMin: demand.age_min, ageMax: demand.age_max, role: demand.role, maxPrice: demand.max_price },
    need: analysis.needs.find((n) => n.position === demand.position)?.need ?? 0,
    samePosition: analysis.members.filter((m) => !m.isU21Roster && m.position === demand.position).map((m) => m.rating).sort((a, b) => b - a),
    starters: (formationSlots(analysis.formation) as Record<string, number>)[demand.position] ?? 0,
    formation: analysis.formation,
    candidates,
    unsuitable: entries.length - options.eligible.length,
    options,
  };
}

/** Víc přípustných možností: vybere model, bez něj (nebo při nesmyslu) náhradní pravidlo. */
async function askPitchModel(ctx: RunContext, demand: PitchRow, entries: PitchEntry[], options: PitchOptions): Promise<PitchOutcome> {
  const candidates = entries.map((e) => e.candidate);
  const keys = new Map(options.eligible.map((b, i) => [`P${i + 1}`, b.pitchId]));
  const fallback = (trace: ModelTrace): PitchOutcome => ({
    decision: fallbackPitchDecision(candidates, options), by: "fallback", options, trace, reasoning: null,
  });
  const answer = await consultModel(ctx, {
    system: PITCH_SYSTEM_PROMPT,
    user: async () => renderPitchPrompt(await pitchContext(ctx, demand, entries, options, keys)),
    schemaName: "demand_pitch", schema: pitchSchema(options, [...keys.keys()]),
  });
  if (answer.json === null) return fallback(answer.trace);
  const check = validatePitchReply(answer.json, options, keys);
  if (!check.ok) return fallback({ ...answer.trace, error: `neplatná odpověď modelu: ${check.error}` });
  return { decision: check.decision, by: "model", options, trace: answer.trace, reasoning: check.reason || null };
}

/**
 * Koho z nabídnutých hráčů AI vezme: nikdo vhodný (nesplní poptávku, AI na něj nemá) rozhodne
 * kód, jinak model a při výpadku pravidlo. Před provedením vždy pojistka mezí.
 */
async function decidePitches(ctx: RunContext, demand: PitchRow, entries: PitchEntry[], options: PitchOptions): Promise<PitchOutcome> {
  const outcome: PitchOutcome = options.eligible.length === 0
    ? { decision: { picks: [], deferred: [] }, by: "guard", options, trace: NO_TRACE, reasoning: null }
    : await askPitchModel(ctx, demand, entries, options);
  const violation = pitchGuardViolation(options, outcome.decision);
  if (!violation) return outcome;
  // Nemá nastat (odpověď modelu je zkontrolovaná, pravidlo bere jen meze), ale kdyby: nikomu nic.
  logger.error({ module: M }, `nabídnutí hráči k poptávce ${demand.demand_id} klubu ${ctx.club.teamId} porušili pojistku: ${violation}`);
  return {
    ...outcome,
    decision: { picks: [], deferred: [] },
    trace: { ...outcome.trace, error: [outcome.trace.error, `pojistka: ${violation}`].filter((e): e is string => !!e).join("; ") },
  };
}

/** Provede výběr: nabídky stejnou službou jako člověk, ostatním slušné odmítnutí. Shadow nic neprovede. */
async function executePitchDecision(ctx: RunContext, entries: PitchEntry[], decision: PitchDecision): Promise<{ results: Array<Record<string, unknown>>; errors: string[] }> {
  const db = ctx.env.DB;
  const { club } = ctx;
  const amounts = new Map(decision.picks.map((p) => [p.pitchId, p.amount]));
  const deferred = new Set(decision.deferred);
  const results: Array<Record<string, unknown>> = [];
  const errors: string[] = [];
  for (const e of entries) {
    const pitchId = e.row.id;
    const playerId = e.candidate.playerId;
    if (deferred.has(pitchId)) {
      // Vhodný hráč, na kterého teď nezbylo místo ani peníze: počká na další běh.
      await releaseCoachTask(db, club.teamId, claimTask(ctx.mode, `transfer_pitch:${pitchId}`), "reply");
      results.push({ pitchId, playerId, result: "deferred" });
      continue;
    }
    const amount = amounts.get(pitchId) ?? null;
    if (ctx.mode === "shadow") continue;
    let offerId: string | null = null;
    if (amount !== null) {
      const res = await createTransferOffer(ctx.env, club.teamId, { playerId, amount });
      if (res.ok) offerId = res.offerId;
      else errors.push(`nabídka na ${playerId}: ${res.error}`);
    }
    const offered = offerId !== null;
    const reply = offered
      ? pickReply(PITCH_ACCEPT_REPLIES, `pitch-accept|${pitchId}`, e.playerName)
      : pickReply(PITCH_DECLINE_REPLIES, `pitch-decline|${pitchId}`, e.playerName);
    await db.prepare("UPDATE transfer_demand_pitches SET status = ?, reply = ?, offer_id = ? WHERE id = ? AND status = 'pitched'")
      .bind(offered ? "accepted" : "declined", reply, offerId, pitchId).run()
      .catch((err) => logger.warn({ module: M }, `odpověď na nabídnutého hráče ${pitchId}`, err));
    results.push({ pitchId, playerId, result: offered ? "offered" : "declined", ...(offerId ? { offerId, amount } : {}) });
  }
  return { results, errors };
}

/** Do deníku: komu jakou nabídku, kdo dostal odmítnutí, kdo počká, kdo rozhodl a co bylo přípustné. */
function pitchActions(outcome: PitchOutcome, entries: PitchEntry[]): Record<string, unknown> {
  const playerOf = new Map(entries.map((e) => [e.row.id, e.candidate.playerId]));
  const picked = new Set(outcome.decision.picks.map((p) => p.pitchId));
  const deferred = new Set(outcome.decision.deferred);
  return {
    offers: outcome.decision.picks.map((p) => ({ pitchId: p.pitchId, playerId: playerOf.get(p.pitchId), amount: p.amount })),
    declined: entries.filter((e) => !picked.has(e.row.id) && !deferred.has(e.row.id)).map((e) => e.row.id),
    deferred: outcome.decision.deferred,
    decidedBy: outcome.by,
    ...(outcome.reasoning ? { reasoning: outcome.reasoning } : {}),
    eligible: outcome.options.eligible,
    slots: outcome.options.slots,
    budget: outcome.options.budget,
  };
}

/**
 * Hráči, které kluby nabídly k poptávkám AI klubu. Po poptávkách: model vybere mezi všemi
 * nabídnutými hráči (po lidské prodlevě), koho a za kolik vezme, nebo nikoho; nevybraní
 * dostanou slušné odmítnutí. Nad limitem nákupů nebo rozjetých nabídek AI kupovat nesmí (mez
 * kódu): nabídnutí hráči dostanou odpověď „teď nekupujeme“. Dřív čekali bez odpovědi, dokud
 * poptávka nevypršela.
 */
async function replyToDemandPitches(ctx: RunContext, budget: { left: number }): Promise<number> {
  const db = ctx.env.DB;
  const rows = await db.prepare(
    `SELECT dp.id, dp.player_id, dp.team_id AS pitching_team_id, dp.created_at, d.id AS demand_id, d.position, d.age_min, d.age_max,
            d.min_rating, d.max_price, d.role
       FROM transfer_demand_pitches dp JOIN transfer_demands d ON d.id = dp.demand_id
      WHERE d.team_id = ? AND d.status = 'active' AND dp.status = 'pitched'
      ORDER BY dp.created_at LIMIT 10`,
  ).bind(ctx.club.teamId).all<PitchRow>()
    .catch((e) => { logger.warn({ module: M }, "nabídnutí hráči k poptávkám AI klubu", e); return { results: [] as PitchRow[] }; });

  const groups = new Map<string, PitchRow[]>();
  for (const pitch of rows.results) {
    const created = parseDbTime(pitch.created_at) ?? ctx.now;
    if (ctx.now < replyDueAt(created, null, replyDelayHours(`pitch|${pitch.id}`, ctx.club.profile))) continue;
    groups.set(pitch.demand_id, [...(groups.get(pitch.demand_id) ?? []), pitch]);
  }

  let handled = 0;
  for (const pitches of groups.values()) {
    if (budget.left <= 0) break;
    const { club } = ctx;
    const open = await openOutgoingOffers(db, club.teamId);
    const entries: PitchEntry[] = [];
    for (const pitch of pitches) {
      if (await claimCoachTask(db, club.teamId, claimTask(ctx.mode, `transfer_pitch:${pitch.id}`), "reply")) entries.push(await pitchEntry(ctx, pitch));
    }
    if (entries.length === 0) continue;
    const demand = entries[0].row;
    // Nabídka na nabídnutého hráče je vlastní obchod: nad limitem ji AI poslat nesmí. Není o čem
    // rozhodovat, ale kluby, které hráče nabídly, dostanou odpověď.
    if (!canOpenDeal(club, open)) {
      const results: Array<Record<string, unknown>> = [];
      for (const e of entries) {
        if (ctx.mode !== "shadow") {
          await db.prepare("UPDATE transfer_demand_pitches SET status = 'declined', reply = ? WHERE id = ? AND status = 'pitched'")
            .bind(pickReply(PITCH_NOT_BUYING_REPLIES, `pitch-limit|${e.row.id}`, e.playerName), e.row.id).run()
            .catch((err) => logger.warn({ module: M }, `odpověď na nabídnutého hráče ${e.row.id}`, err));
        }
        results.push({ pitchId: e.row.id, playerId: e.candidate.playerId, result: "declined" });
      }
      await log(ctx, {
        kind: "demand_pitch", contextRef: demand.demand_id,
        inputSummary: `demand ${demand.demand_id} ${demand.position}: ${entries.length} pitched, deal limit (buys30 ${club.buysLast30}/${club.dealLimit}, open offers ${open}/${openDealLimit(club.profile)})`,
        actions: { offers: [], declined: entries.map((e) => e.row.id), deferred: [], decidedBy: "guard", reason: "deal_limit" },
        executed: ctx.mode === "shadow" ? "shadow" : results,
        outcome: { by: "guard", trace: NO_TRACE },
      });
      handled += entries.length;
      budget.left--;
      continue;
    }
    const options = pitchOptions(entries.map((e) => e.candidate), openDealLimit(club.profile) - open, club.spendable);
    const outcome = await decidePitches(ctx, demand, entries, options);
    const executed = await executePitchDecision(ctx, entries, outcome.decision);
    await log(ctx, {
      kind: "demand_pitch", contextRef: demand.demand_id,
      inputSummary: `demand ${demand.demand_id} ${demand.position}: ${entries.length} pitched, ${options.eligible.length} eligible, slots ${options.slots}, budget ${options.budget}`,
      actions: pitchActions(outcome, entries),
      executed: ctx.mode === "shadow" ? "shadow" : executed.results,
      error: executed.errors.join("; ") || null,
      outcome,
    });
    handled += entries.length - outcome.decision.deferred.length;
    budget.left--;
  }
  return handled;
}

/**
 * Odpovědi AI klubu `teamId` (A-tým) na všechna jednání, ve kterých je na tahu a kde už
 * uplynula lidská prodleva. Vrací počet vyřízených odpovědí.
 *
 * Režim přepínače `market`: `on` o nabídkách na hráče AI klubu rozhoduje model (při výpadku
 * náhradní pravidlo) a provede se, `shadow` rozhodne stejně, ale jen zapíše deník, `off`
 * rozhoduje jen náhradní pravidlo a provede se. Binding AI se bere z `env`.
 */
export async function replyToTransferOffers(env: Bindings, teamId: string, now: Date = new Date(), profileArg?: AiCoachProfile): Promise<number> {
  const db = env.DB;
  // Hodinová úloha běží u každého AI klubu: bez rozjednaných věcí se kádr ani nenačítá.
  if (!(await hasOpenNegotiations(db, teamId))) return 0;
  const mode = await readCoachMode(env.CACHE_KV, "market");
  const profile = profileArg ?? await ensureAiProfile(db, teamId);
  let club = await loadAiClubState(db, teamId, profile, now);
  if (!club) return 0;
  const ctx: RunContext = { env, mode, now, club, swapValues: new Map(), modelDeadline: Date.now() + MODEL_BUDGET_MS };
  const budget = { left: MAX_REPLIES_PER_RUN };

  const offers = await db.prepare(
    `SELECT * FROM transfer_offers
      WHERE status IN ('pending', 'countered')
        AND (to_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?)
          OR from_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?))
      ORDER BY julianday(created_at) LIMIT 60`,
  ).bind(teamId, teamId, teamId, teamId).all<OfferRow>();

  type Turn = { offer: OfferRow; scope: NonNullable<Awaited<ReturnType<typeof resolveOfferClubScope>>>; claimKey: string; due: Date; order: number };
  const turns: Turn[] = [];
  for (const offer of offers.results) {
    const scope = await resolveOfferClubScope(db, teamId, offer);
    if (!scope?.role || !scope.onTurn) continue;
    const expiresAt = parseDbTime(offer.expires_at);
    // Propadlou nabídku uzavře denní tick, odpovídat už nejde.
    if (expiresAt && expiresAt <= now) continue;
    const last = await lastAction(db, offer, now);
    const due = replyDueAt(last.at, expiresAt, replyDelayHours(`${offer.id}|${last.key}`, profile));
    turns.push({ offer, scope, claimKey: last.key, due, order: turns.length });
  }
  // Víc nabídek na téhož hráče AI klubu: odpovídá se na všechny najednou (až přijde čas první)
  // a od nejvyšší, ať se horší nepřijme dřív, než se rozhodne o lepší.
  const saleGroups = new Map<string, Turn[]>();
  for (const t of turns) {
    if (t.scope.role !== "seller" || t.offer.offer_type === "loan") continue;
    saleGroups.set(t.offer.player_id, [...(saleGroups.get(t.offer.player_id) ?? []), t]);
  }
  for (const group of saleGroups.values()) {
    if (group.length < 2) continue;
    const earliest = new Date(Math.min(...group.map((t) => t.due.getTime())));
    const first = Math.min(...group.map((t) => t.order));
    [...group].sort((a, b) => currentAmount(b.offer) - currentAmount(a.offer) || a.order - b.order)
      .forEach((t, i) => { t.due = earliest; t.order = first + i / (group.length + 1); });
  }
  turns.sort((a, b) => a.order - b.order);

  let handled = 0;
  for (const { offer, scope, claimKey, due } of turns) {
    if (budget.left <= 0) break;
    if (now < due) continue;
    // Předchozí odpověď v tomto běhu mohla jednání uzavřít (hráč prodán jinému zájemci).
    if (handled > 0) {
      const live = await db.prepare("SELECT status FROM transfer_offers WHERE id = ?").bind(offer.id).first<{ status: string }>()
        .catch((e) => { logger.warn({ module: M }, `stav nabídky ${offer.id}`, e); return null; });
      if (live && live.status !== "pending" && live.status !== "countered") continue;
    }

    const task = claimTask(mode, `transfer_reply:${offer.id}`);
    // Nárok s časem: když běh, který ho vzal, skončil natvrdo (catch níž neproběhl), převezme ho
    // po 30 minutách další běh. Dřív taková nabídka zůstala bez odpovědi navždy.
    if (!(await claimCoachTask(db, teamId, task, claimKey, { staleAfterMs: STALE_CLAIM_MS }))) continue;
    try {
      const done = scope.role === "seller"
        ? await replyAsSeller(ctx, offer, scope.buyerClubTeamId)
        : await replyAsBuyer(ctx, offer, scope.sellerClubTeamId);
      if (done) {
        await completeCoachTask(db, teamId, task, claimKey);
        handled++;
        budget.left--;
        // Obchod mohl změnit kádr i peníze: další rozhodnutí počítají s novým stavem.
        const fresh = await loadAiClubState(db, teamId, profile, now);
        if (fresh) { club = fresh; ctx.club = fresh; ctx.swapValues.clear(); }
      }
    } catch (e) {
      if (e instanceof RetryLaterError) logger.warn({ module: M, teamId }, `odpověď na nabídku ${offer.id} odložena: ${e.message}`);
      else logger.error({ module: M }, `odpověď AI klubu ${teamId} na nabídku ${offer.id}`, e);
      await releaseCoachTask(db, teamId, task, claimKey);
    }
  }

  handled += await replyToLegacyBids(ctx, budget);
  handled += await replyToDemandPitches(ctx, budget);
  return handled;
}

/** Má klub rozjednanou nabídku, příhoz nebo nabídnutého hráče? Při chybě čtení raději ano. */
async function hasOpenNegotiations(db: D1Database, teamId: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM transfer_offers
         WHERE status IN ('pending', 'countered')
           AND (to_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?)
             OR from_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?)))
     + (SELECT COUNT(*) FROM transfer_demand_pitches dp JOIN transfer_demands d ON d.id = dp.demand_id
         WHERE d.team_id = ? AND d.status = 'active' AND dp.status = 'pitched')
     + (SELECT COUNT(*) FROM transfer_bids tb JOIN transfer_listings tl ON tl.id = tb.listing_id
         WHERE tl.team_id = ? AND tl.status = 'active' AND tb.status IN ('pending', 'countered')) AS n`,
  ).bind(teamId, teamId, teamId, teamId, teamId, teamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, `rozjednané přestupy ${teamId}`, e); return { n: 1 }; });
  return (row?.n ?? 0) > 0;
}

/** Hodinová část AI trenéra: odpovědi na nabídky, protinávrhy a nabídnuté hráče. */
export const transferRepliesHourlyHook: HourlyHook = async (env, teamId, profile, now) => {
  await replyToTransferOffers(env, teamId, now, profile);
};

/** Kolik vlastních nabídek má AI klub rozjetých (pro limit podle obchodní aktivity). */
export async function openOutgoingOffers(db: D1Database, clubTeamId: string): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM transfer_offers
      WHERE status IN ('pending', 'countered') AND from_team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?)`,
  ).bind(clubTeamId, clubTeamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, `rozjeté nabídky ${clubTeamId}`, e); return null; });
  return row?.n ?? 0;
}

/** Smí AI klub rozjet další vlastní nákup? Měsíční limit počítá jen příchody (prodeje nákup neblokují). */
export function canOpenDeal(club: AiClubState, openOffers: number): boolean {
  return !club.overBuyLimit && openOffers < openDealLimit(club.profile);
}
