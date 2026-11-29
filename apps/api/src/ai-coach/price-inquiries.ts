/**
 * AI trenér odpovídá na dotazy na cenu svých hráčů (transfers/price-inquiry.ts), v hodinové práci.
 *
 * Model navrhuje, kód hlídá: ceny a pojistky kádru počítá kód (inquiry-decision.ts, `askingPrices`),
 * model vybere „neprodám“, nebo cenu v mezích. Jediná možnost rozhodne kód. Při výpadku modelu,
 * nesmyslu nebo v režimu off rozhodne náhradní pravidlo. V režimu shadow se jen zapíše do deníku.
 */

import type { Bindings } from "../index";
import { marketValue } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { claimCoachTask, completeCoachTask, releaseCoachTask, STALE_CLAIM_MS } from "./claims";
import { logDecision } from "./decision-log";
import type { HourlyHook } from "./hourly-hooks";
import { callCoachModel } from "./llm";
import { readCoachMode } from "./mode";
import { activeSalePromise } from "./sale-promise";
import { TARGET_SENIOR_SQUAD } from "./squad";
import { loadAiClubState } from "./transfer-club";
import { askingPrices } from "./transfer-decision";
import { loadSaleCosts } from "./transfer-guard";
import { termsForValue } from "./valuation";
import {
  decideInquiryByRule, INQUIRY_SYSTEM_PROMPT, inquiryOptions, inquirySchema, renderInquiryPrompt, validateInquiryReply,
  type InquiryChoice,
} from "./inquiry-decision";
import { recordInquiryAnswer, type InquiryRow } from "../transfers/price-inquiry";

const M = "ai-price-inquiries";
const MODEL_TIMEOUT_MS = 45_000;
const MAX_PER_RUN = 6;

export const priceInquiriesHourlyHook: HourlyHook = async (env, teamId, profile, now) => {
  await answerPriceInquiries(env, teamId, profile, now);
};

/** Odpoví na dotazy, kterým uplynula prodleva. Vrací počet odpovědí. */
export async function answerPriceInquiries(
  env: Bindings, teamId: string, profile: Parameters<HourlyHook>[2], now: Date = new Date(),
): Promise<number> {
  const db = env.DB;
  const due = await db.prepare(
    `SELECT * FROM transfer_inquiries
      WHERE seller_team_id = ? AND status = 'pending' AND reply_due_at IS NOT NULL
        AND julianday(reply_due_at) <= julianday(?) AND julianday(expires_at) > julianday(?)
      ORDER BY julianday(created_at) LIMIT ?`,
  ).bind(teamId, now.toISOString(), now.toISOString(), MAX_PER_RUN).all<InquiryRow>();
  if (due.results.length === 0) return 0;
  const mode = await readCoachMode(env.CACHE_KV, "market");
  let club = await loadAiClubState(db, teamId, profile, now);
  if (!club) return 0;

  let handled = 0;
  for (const inquiry of due.results) {
    const task = mode === "shadow" ? `shadow:price_inquiry:${inquiry.id}` : `price_inquiry:${inquiry.id}`;
    if (!(await claimCoachTask(db, teamId, task, "answer", { staleAfterMs: STALE_CLAIM_MS }))) continue;
    try {
      const player = await db.prepare("SELECT id, team_id, position, overall_rating, age FROM players WHERE id = ?")
        .bind(inquiry.player_id).first<{ id: string; team_id: string | null; position: string; overall_rating: number; age: number }>();
      const inSquad = !!player && club.members.some((m) => m.id === player.id);
      if (!player || !inSquad) {
        // Hráč mezitím odešel: dotaz nemá komu patřit.
        if (mode !== "shadow") {
          await db.prepare("UPDATE transfer_inquiries SET status = 'cancelled' WHERE id = ? AND status = 'pending'").bind(inquiry.id).run();
        }
        await completeCoachTask(db, teamId, task, "answer");
        continue;
      }
      const mv = marketValue(player.overall_rating, player.age, player.position);
      const importance = club.analysis.importanceOf(player.id);
      const block = club.analysis.sellBlock(player.id, []);
      const salePromise = (await activeSalePromise(db, player.id, now, teamId)) !== null;
      const listing = await db.prepare("SELECT asking_price FROM transfer_listings WHERE player_id = ? AND team_id = ? AND status = 'active'")
        .bind(player.id, teamId).first<{ asking_price: number }>()
        .catch((e) => { logger.warn({ module: M }, `inzerát hráče ${player.id}`, e); return null; });
      const prices = askingPrices({
        offerId: inquiry.id, offerType: "transfer", terms: { amount: 0, upfrontPct: 100, installments: 0, sellOnPct: 0 },
        marketValue: mv, age: player.age, importance, block, profile, playerId: player.id, now, swapValue: 0,
        virtualBuyer: false, previousAsks: [], previousBids: [], priorBreakOffs: 0, overDealLimit: club.overDealLimit,
        listedPrice: listing?.asking_price ?? null, salePromise, playerInterest: inquiry.player_interest,
      });
      const { loadWeeklyTransferPlan } = await import("./transfer-market");
      const plan = await loadWeeklyTransferPlan(db, teamId, now)
        .catch((e) => { logger.warn({ module: M }, `přestupní kurz ${teamId}`, e); return null; });
      const chosenToSell = !!plan?.sellIds.includes(player.id);
      const input = { ...prices, importance, block, salePromise, chosenToSell };
      const options = inquiryOptions(input);

      let choice: InquiryChoice;
      let by: "guard" | "model" | "fallback" = "guard";
      let trace: { model: string | null; raw: string | null; error: string | null; tokensIn: number | null; tokensOut: number | null; latencyMs: number | null } =
        { model: null, raw: null, error: null, tokensIn: null, tokensOut: null, latencyMs: null };
      let reason: string | null = null;
      if (options.forced) {
        choice = options.forced;
      } else if (mode === "off" || !env.AI) {
        choice = decideInquiryByRule(input, options);
        by = "fallback";
        trace.error = mode === "off" ? null : "chybí binding AI";
      } else {
        const buyer = await db.prepare("SELECT t.user_id, v.district FROM teams t LEFT JOIN villages v ON v.id = t.village_id WHERE t.id = ?")
          .bind(inquiry.buyer_team_id).first<{ user_id: string | null; district: string | null }>()
          .catch((e) => { logger.warn({ module: M }, `kupec ${inquiry.buyer_team_id}`, e); return null; });
        const prompt = renderInquiryPrompt({
          profile, budget: club.budget, spendable: club.spendable, squadSize: club.analysis.seniorOwnCount, targetSquad: TARGET_SENIOR_SQUAD,
          plan: plan ? { stance: plan.stance, chosenToSell } : null,
          player: {
            position: player.position, age: player.age, rating: player.overall_rating, marketValue: mv, importance,
            samePosition: club.analysis.members.filter((m) => !m.isU21Roster && m.position === player.position && m.id !== player.id)
              .map((m) => m.rating).sort((a, b) => b - a),
            wish: inquiry.player_interest,
          },
          buyer: { managedBy: buyer?.user_id === "ai" ? "computer" : "human", sameDistrict: buyer?.district && club.district ? buyer.district === club.district : null },
          options,
        });
        const res = await callCoachModel(env, {
          system: INQUIRY_SYSTEM_PROMPT, user: prompt, maxTokens: 200,
          schema: { name: "price_inquiry", schema: inquirySchema(options) }, timeoutMs: MODEL_TIMEOUT_MS,
        });
        trace = { model: res.model, raw: res.raw, error: res.error ?? null, tokensIn: res.tokensIn ?? null, tokensOut: res.tokensOut ?? null, latencyMs: res.latencyMs };
        const check = res.json ? validateInquiryReply(res.json, options) : { ok: false as const, error: res.error ?? "bez odpovědi modelu" };
        if (check.ok) {
          choice = check.choice;
          by = "model";
          reason = check.reason || null;
        } else {
          choice = decideInquiryByRule(input, options);
          by = "fallback";
          trace.error = `neplatná odpověď modelu: ${check.error}`;
        }
      }

      // Ceny výš jsou čistá hodnota pro klub (jako u nabídek). Kupec platí víc o doložku a dluh, které
      // AI klub z prodeje hned odvede, jinak by nabídka za citovanou cenu padla pod rezervaci.
      const costs = await loadSaleCosts(db, teamId, player.id, 0);
      const quotedPrice = choice.action === "quote" && choice.price != null
        ? termsForValue(choice.price, { amount: 0, upfrontPct: 100, installments: 0, sellOnPct: 0 }, 0, costs).amount
        : null;
      let executed = "shadow";
      if (mode !== "shadow") {
        const answered = await recordInquiryAnswer(env, inquiry, choice.action === "quote" ? "price" : "not_for_sale", quotedPrice, now);
        executed = answered ? "answered" : "already_closed";
      }
      await logDecision(db, {
        teamId, kind: "price_inquiry", mode, model: trace.model, contextRef: inquiry.id,
        inputSummary: `inquiry ${player.position} ${player.overall_rating} age ${player.age} (${importance}) reservation ${prices.reservation} ask ${prices.currentAsk} wish ${inquiry.player_interest ?? "?"}`,
        rawOutput: trace.raw,
        actions: { action: choice.action, price: choice.price, quotedPrice, costs, decidedBy: by, allowed: options.actions, range: options.quote, reason },
        executed, usedFallback: by === "fallback", error: trace.error,
        tokensIn: trace.tokensIn, tokensOut: trace.tokensOut, latencyMs: trace.latencyMs,
      });
      await completeCoachTask(db, teamId, task, "answer");
      handled++;
      const fresh = await loadAiClubState(db, teamId, profile, now);
      if (fresh) club = fresh;
    } catch (e) {
      logger.error({ module: M }, `odpověď AI klubu ${teamId} na dotaz ${inquiry.id}`, e);
      await releaseCoachTask(db, teamId, task, "answer");
    }
  }
  return handled;
}
