/**
 * Odpověď AI trenéra na dotaz na cenu hráče (transfers/price-inquiry.ts). Čisté funkce bez databáze.
 *
 * Model navrhuje, kód hlídá (spec 3.7): ceny počítá kód stejně jako u nabídek (`askingPrices`
 * v transfer-decision.ts, včetně přání hráče a šumu pevného na 14 dní). Model volí jen „neprodám“,
 * nebo cenu v mezích od poloviny cesty mezi rezervací a požadavkem po požadavek. Cena platí 48 hodin
 * a nabídka za ni projde hned, proto nejde pod rezervaci a nikdy nad dosavadní požadavek.
 * Jediná možnost (blokovaný hráč, hráč na inzerátu, slib prodeje) rozhodne kód bez modelu.
 *
 * Do popisu nejde žádný text od lidí (názvy klubů), model by se jím dal navést.
 */

import type { AiCoachProfile } from "./profile";
import type { SellBlockReason } from "./squad";
import type { SquadImportance } from "./valuation";
import { styleText } from "./weekly-decision";
import { wishLine } from "./transfer-reply-decision";

export type InquiryAction = "quote" | "not_for_sale";

export interface InquiryDecisionInput {
  reservation: number;
  currentAsk: number;
  /** Cena z inzerátu AI klubu (veřejný slib), nebo null. */
  listed: number | null;
  importance: SquadImportance;
  block: SellBlockReason | null;
  /** AI hráči slíbila prodej při další slušné nabídce. */
  salePromise: boolean;
  /** Hráč je v pondělním plánu na prodej. */
  chosenToSell: boolean;
}

export interface InquiryOptions {
  actions: InquiryAction[];
  /** Meze ceny po stovkách, když je cena přípustná. */
  quote: { min: number; max: number } | null;
  forced: InquiryChoice | null;
}

export interface InquiryChoice {
  action: InquiryAction;
  /** Cena v Kč (jen u „quote“). */
  price: number | null;
}

const ceil100 = (v: number) => Math.ceil(v / 100) * 100;
const floor100 = (v: number) => Math.floor(v / 100) * 100;

/** Přípustné odpovědi a meze ceny. */
export function inquiryOptions(input: InquiryDecisionInput): InquiryOptions {
  // Slib prodeje přebije jen chybějící náhradu za oporu (stejně jako u nabídek).
  const block = input.salePromise && input.block === "key_without_replacement" ? null : input.block;
  if (block) return { actions: ["not_for_sale"], quote: null, forced: { action: "not_for_sale", price: null } };
  // Hráč na inzerátu má veřejnou cenu: tu AI zopakuje (oporu na inzerát nepustí, viz transfer-decision).
  if (input.listed !== null && input.listed > 0 && input.importance !== "key") {
    const price = ceil100(input.listed);
    return { actions: ["quote"], quote: { min: price, max: price }, forced: { action: "quote", price } };
  }
  const max = Math.max(ceil100(input.reservation), floor100(input.currentAsk));
  const min = Math.min(max, ceil100(Math.max(input.reservation, (input.reservation + input.currentAsk) / 2)));
  const quote = { min, max };
  if (input.salePromise) return { actions: ["quote"], quote, forced: { action: "quote", price: max } };
  return { actions: ["quote", "not_for_sale"], quote, forced: null };
}

/** Náhradní pravidlo (výpadek modelu, režim off): opora mimo plán prodeje se neprodává, jinak požadavek. */
export function decideInquiryByRule(input: InquiryDecisionInput, options: InquiryOptions): InquiryChoice {
  if (options.forced) return options.forced;
  if (input.importance === "key" && !input.chosenToSell) return { action: "not_for_sale", price: null };
  return { action: "quote", price: options.quote?.max ?? null };
}

export interface InquiryPromptContext {
  profile: AiCoachProfile;
  budget: number;
  spendable: number;
  squadSize: number;
  targetSquad: number;
  plan: { stance: "buy" | "hold" | "sell"; chosenToSell: boolean } | null;
  player: { position: string; age: number; rating: number; marketValue: number; importance: SquadImportance; samePosition: number[]; wish: number | null };
  buyer: { managedBy: "human" | "computer"; sameDistrict: boolean | null };
  options: InquiryOptions;
}

export const INQUIRY_SYSTEM_PROMPT = [
  "You are the head coach and manager of an amateur Czech district football club in a football management game.",
  "Another club asks whether you would sell one of your players and for how much. There is no offer yet.",
  "If you name a price, it holds for 48 hours and an offer at that price goes through at once, so name only a price you would really accept.",
  "The game has already computed the allowed price range. Decide like a sensible real manager with YOUR personality.",
  "Never favour or punish a club for being run by a human or by the computer.",
  "Answer with exactly one JSON object and nothing else.",
].join(" ");

const IMPORTANCE_TEXT: Record<SquadImportance, string> = {
  key: "a key starter who is hard to replace",
  rotation: "a regular squad player (starter or first backup)",
  surplus: "surplus, he rarely plays for you",
};

function czk(n: number): string {
  return `${Math.round(n).toLocaleString("en-US")} CZK`;
}

export function renderInquiryPrompt(ctx: InquiryPromptContext): string {
  const p = ctx.profile;
  const pl = ctx.player;
  const q = ctx.options.quote;
  const others = pl.samePosition.length > 0 ? `other ${pl.position} in your A-team: ${pl.samePosition.slice(0, 8).join(", ")}` : `no other ${pl.position} in your A-team`;
  const plan = ctx.plan
    ? `${ctx.plan.stance}${ctx.plan.chosenToSell ? "; you picked this player to sell" : ""}`
    : "none set";
  const lines = [
    "YOUR PERSONALITY (0-100):",
    `ambition ${p.ambition}, thrift ${p.thrift}, patience ${p.patience}, trading ${p.trading}, risk ${p.risk}, youth focus ${p.youthFocus}.`,
    `YOUR STYLE: ${styleText(p)}`,
    "",
    `CLUB: budget ${czk(ctx.budget)}, ${czk(ctx.spendable)} above your reserve. A-team squad ${ctx.squadSize} players, you want about ${ctx.targetSquad}. Transfer course this week: ${plan}.`,
    `PLAYER: ${pl.position}, age ${pl.age}, rating ${pl.rating}, market value ${czk(pl.marketValue)}; for you ${IMPORTANCE_TEXT[pl.importance]}; ${others}.`,
    wishLine(pl.wish),
    `ASKED BY: a club run by ${ctx.buyer.managedBy === "human" ? "a human manager" : "a computer coach"}${ctx.buyer.sameDistrict === true ? ", from your district" : ctx.buyer.sameDistrict === false ? ", from another district" : ""}.`,
    "",
    "OPTIONS:",
    ...ctx.options.actions.map((a) => a === "quote"
      ? `- "quote": name your price, ${q && q.min === q.max ? `exactly ${czk(q.min)}` : q ? `${czk(q.min)} to ${czk(q.max)} in whole hundreds` : "a price"}.`
      : `- "not_for_sale": he is not for sale.`),
    "",
    `Return {"action": ${ctx.options.actions.map((a) => `"${a}"`).join(" or ")}, "amount": ${q ? `a whole hundred from ${q.min} to ${q.max} (put ${q.min} when not for sale)` : "0"}, "reason": "one short English sentence"}.`,
  ];
  return lines.filter((l): l is string => l !== null).join("\n");
}

export function inquirySchema(options: InquiryOptions): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      action: { type: "string", enum: options.actions.length > 0 ? options.actions : ["not_for_sale"] },
      amount: options.quote ? { type: "integer", minimum: options.quote.min, maximum: options.quote.max } : { type: "integer" },
      reason: { type: "string" },
    },
    required: ["action", "amount", "reason"],
    additionalProperties: false,
  };
}

export type InquiryCheck = { ok: true; choice: InquiryChoice; reason: string } | { ok: false; error: string };

/** Model smí vybrat jen přípustnou akci a cenu v mezích (zaokrouhlí se na stovky). */
export function validateInquiryReply(raw: unknown, options: InquiryOptions): InquiryCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "odpověď není objekt" };
  const r = raw as Record<string, unknown>;
  const action = (typeof r.action === "string" ? r.action.trim().toLowerCase() : "") as InquiryAction;
  if (!options.actions.includes(action)) return { ok: false, error: `nepřípustná akce ${JSON.stringify(r.action ?? null)}` };
  const reason = typeof r.reason === "string" ? r.reason.trim().slice(0, 300) : "";
  if (action === "not_for_sale") return { ok: true, choice: { action, price: null }, reason };
  const n = typeof r.amount === "number" ? r.amount : typeof r.amount === "string" ? Number(r.amount.replace(/[\s,]/g, "")) : NaN;
  if (!options.quote || !Number.isFinite(n)) return { ok: false, error: `cena bez platné částky (${JSON.stringify(r.amount ?? null)})` };
  const price = Math.round(n / 100) * 100;
  if (price < options.quote.min || price > options.quote.max) {
    return { ok: false, error: `cena ${price} Kč mimo meze ${options.quote.min} až ${options.quote.max} Kč` };
  }
  return { ok: true, choice: { action, price }, reason };
}
