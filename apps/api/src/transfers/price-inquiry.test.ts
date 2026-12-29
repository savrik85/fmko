import { describe, expect, it } from "vitest";
import {
  aiInquiryDelayHours, inquiryAnswerSms, inquiryRepeatDaysLeft, nextInquiryText, quoteCoversOffer, quotedPriceError,
  AI_INQUIRY_MAX_HOURS, AI_INQUIRY_MIN_HOURS,
} from "./price-inquiry";
import { clubList, inquiryReaction, offerReactionDueAt, reactionTone, OFFER_REACTION_FALLBACK } from "./player-offer-reaction";
import { decideInquiryByRule, inquiryOptions, validateInquiryReply, type InquiryDecisionInput } from "../ai-coach/inquiry-decision";
import { playerWishFactor, reservationPrice } from "../ai-coach/valuation";
import type { AiCoachProfile } from "../ai-coach/profile";

const plain = (amount: number) => ({ amount, upfrontPct: 100, installments: 0, sellOnPct: 0 });

describe("dotaz na cenu: opakování a cena", () => {
  const now = new Date("2026-11-29T12:00:00.000Z");
  it("na stejného hráče až po 14 dnech", () => {
    expect(inquiryRepeatDaysLeft(null, now)).toBeNull();
    expect(inquiryRepeatDaysLeft("2026-11-29T11:00:00.000Z", now)).toBe(14);
    expect(inquiryRepeatDaysLeft("2026-11-15T13:00:00.000Z", now)).toBe(1);
    expect(inquiryRepeatDaysLeft("2026-11-16T13:00:00.000Z", now)).toBe(2);
    expect(inquiryRepeatDaysLeft("2026-11-15T12:00:00.000Z", now)).toBeNull();
  });
  it("čas ve tvaru z SQLite (bez T a Z) se čte jako UTC", () => {
    expect(inquiryRepeatDaysLeft("2026-11-29 11:00:00", now)).toBe(14);
  });
  it("cena jen v celých stovkách od 500 Kč", () => {
    expect(quotedPriceError(25_000)).toBeNull();
    expect(quotedPriceError(500)).toBeNull();
    expect(quotedPriceError(400)).not.toBeNull();
    expect(quotedPriceError(25_050)).not.toBeNull();
    expect(quotedPriceError("25000")).not.toBeNull();
    expect(quotedPriceError(25_000.5)).not.toBeNull();
  });
  it("nabídka za citovanou cenu projde jen zaplacená naráz a bez výměny", () => {
    expect(quoteCoversOffer(20_000, { offerType: "transfer", terms: plain(20_000), swapCount: 0 })).toBe(true);
    expect(quoteCoversOffer(20_000, { offerType: "transfer", terms: plain(25_000), swapCount: 0 })).toBe(true);
    expect(quoteCoversOffer(20_000, { offerType: "transfer", terms: plain(19_900), swapCount: 0 })).toBe(false);
    expect(quoteCoversOffer(20_000, { offerType: "transfer", terms: { ...plain(20_000), installments: 4, upfrontPct: 50 }, swapCount: 0 })).toBe(false);
    expect(quoteCoversOffer(20_000, { offerType: "transfer", terms: plain(20_000), swapCount: 1 })).toBe(false);
    expect(quoteCoversOffer(20_000, { offerType: "loan", terms: plain(20_000), swapCount: 0 })).toBe(false);
    // Procenta z dalšího prodeje navíc jsou pro prodávajícího, nevadí.
    expect(quoteCoversOffer(20_000, { offerType: "transfer", terms: { ...plain(20_000), sellOnPct: 10 }, swapCount: 0 })).toBe(true);
  });
  it("AI odpoví za 1 až 6 hodin, pevně pro dotaz", () => {
    for (const id of ["a", "b", "c", "d", "e"]) {
      for (const patience of [0, 50, 100]) {
        const h = aiInquiryDelayHours(id, patience);
        expect(h).toBeGreaterThanOrEqual(AI_INQUIRY_MIN_HOURS);
        expect(h).toBeLessThanOrEqual(AI_INQUIRY_MAX_HOURS);
        expect(aiInquiryDelayHours(id, patience)).toBe(h);
      }
    }
  });
  it("SMS kupci řekne odpověď bez dlouhé pomlčky", () => {
    const texts = [
      inquiryAnswerSms("not_for_sale", "Čkyně", "Jan Novák", null),
      inquiryAnswerSms("price", "Čkyně", "Jan Novák", 32_000),
      inquiryAnswerSms("make_offer", "Čkyně", "Jan Novák", null),
    ];
    expect(texts[0]).toContain("na prodej není");
    expect(texts[1]).toContain("32");
    expect(texts[1]).toContain("48 hodin");
    expect(texts[2]).toContain("pošlete nabídku");
    for (const t of texts) expect(t).not.toMatch(/[—–]/);
  });
});

describe("reakce hráče", () => {
  it("tón podle zájmu", () => {
    expect(reactionTone(0)).toBe("stay");
    expect(reactionTone(1)).toBe("unsure");
    expect(reactionTone(null)).toBe("unsure");
    expect(reactionTone(2)).toBe("leave");
    expect(reactionTone(3)).toBe("leave");
  });
  it("dozví se za 1 až 5 hodin", () => {
    const now = new Date("2026-11-29T12:00:00.000Z");
    for (const id of ["x", "y", "z"]) {
      const h = (offerReactionDueAt(id, now).getTime() - now.getTime()) / 3_600_000;
      expect(h).toBeGreaterThanOrEqual(1);
      expect(h).toBeLessThanOrEqual(5);
    }
  });
  it("víc klubů jedním výčtem bez opakování", () => {
    expect(clubList(["Čkyně"])).toBe("Čkyně");
    expect(clubList(["Čkyně", "Vimperk"])).toBe("Čkyně a Vimperk");
    expect(clubList(["Čkyně", "Vimperk", "Čkyně", "Lhenice"])).toBe("Čkyně, Vimperk a Lhenice");
    expect(clubList([])).toBe("jiný klub");
  });
  it("dotaz: chtěl jít a slyší neprodám, nebo chtěl zůstat a slyší cenu", () => {
    expect(inquiryReaction(3, "not_for_sale")).toEqual({ tone: "upset_kept", moraleDelta: -4 });
    expect(inquiryReaction(2, "not_for_sale")).toEqual({ tone: "upset_kept", moraleDelta: -2 });
    expect(inquiryReaction(0, "price")).toEqual({ tone: "upset_priced", moraleDelta: -3 });
    expect(inquiryReaction(0, "not_for_sale").moraleDelta).toBe(0);
    expect(inquiryReaction(3, "price").moraleDelta).toBe(0);
    expect(inquiryReaction(1, "make_offer").moraleDelta).toBe(0);
  });
  it("předem napsané texty bez dlouhé pomlčky a se zástupným klubem", () => {
    for (const pool of Object.values(OFFER_REACTION_FALLBACK)) {
      for (const t of pool) { expect(t).toContain("{clubs}"); expect(t).not.toMatch(/[—–]/); }
    }
  });
});

const profile: AiCoachProfile = { ambition: 50, thrift: 50, patience: 50, trading: 50, risk: 50, youthFocus: 50 } as AiCoachProfile;

describe("přání hráče v ceně AI", () => {
  it("kdo chce pryč, je levnější; kdo chce zůstat, dražší", () => {
    expect(playerWishFactor(3)).toBeLessThan(playerWishFactor(2));
    expect(playerWishFactor(2)).toBeLessThan(playerWishFactor(1));
    expect(playerWishFactor(1)).toBe(1);
    expect(playerWishFactor(null)).toBe(1);
    expect(playerWishFactor(0)).toBeGreaterThan(1);
    const base = { marketValue: 40_000, age: 25, importance: "rotation" as const, profile, playerId: "p1", now: new Date("2026-11-29T12:00:00Z") };
    expect(reservationPrice({ ...base, playerInterest: 3 })).toBeLessThan(reservationPrice(base));
    expect(reservationPrice({ ...base, playerInterest: 0 })).toBeGreaterThan(reservationPrice(base));
  });
  it("ani hodně chtivý hráč nejde pod 60 % tržní hodnoty", () => {
    const low = reservationPrice({ marketValue: 40_000, age: 25, importance: "surplus", profile: { ...profile, trading: 100, ambition: 0 }, playerId: "p2", now: new Date(), playerInterest: 3 });
    expect(low).toBeGreaterThanOrEqual(24_000);
  });
});

describe("odpověď AI na dotaz", () => {
  const input: InquiryDecisionInput = {
    reservation: 30_000, currentAsk: 40_000, listed: null, importance: "rotation", block: null, salePromise: false, chosenToSell: false,
  };
  it("cena od poloviny cesty k požadavku po požadavek", () => {
    const o = inquiryOptions(input);
    expect(o.actions).toEqual(["quote", "not_for_sale"]);
    expect(o.quote).toEqual({ min: 35_000, max: 40_000 });
    expect(o.forced).toBeNull();
  });
  it("blokovaný hráč: kód rovnou neprodá", () => {
    const o = inquiryOptions({ ...input, block: "last_goalkeeper" });
    expect(o.forced).toEqual({ action: "not_for_sale", price: null });
  });
  it("hráč na inzerátu: zopakuje cenu inzerátu", () => {
    expect(inquiryOptions({ ...input, listed: 33_000 }).forced).toEqual({ action: "quote", price: 33_000 });
    // Opora se za inzerát nepouští, rozhoduje se normálně.
    expect(inquiryOptions({ ...input, listed: 33_000, importance: "key" }).forced).toBeNull();
  });
  it("slib prodeje: jen cena, i u opory bez náhrady", () => {
    const o = inquiryOptions({ ...input, salePromise: true, block: "key_without_replacement" });
    expect(o.forced).toEqual({ action: "quote", price: 40_000 });
  });
  it("pravidlo: opora mimo plán prodeje se neprodává", () => {
    const key = { ...input, importance: "key" as const };
    expect(decideInquiryByRule(key, inquiryOptions(key))).toEqual({ action: "not_for_sale", price: null });
    const sell = { ...key, chosenToSell: true };
    expect(decideInquiryByRule(sell, inquiryOptions(sell))).toEqual({ action: "quote", price: 40_000 });
  });
  it("model smí jen v mezích, cena se zaokrouhlí na stovky", () => {
    const o = inquiryOptions(input);
    expect(validateInquiryReply({ action: "quote", amount: 37_040, reason: "ok" }, o)).toEqual({ ok: true, choice: { action: "quote", price: 37_000 }, reason: "ok" });
    expect(validateInquiryReply({ action: "quote", amount: 20_000, reason: "" }, o).ok).toBe(false);
    expect(validateInquiryReply({ action: "quote", amount: 99_000, reason: "" }, o).ok).toBe(false);
    expect(validateInquiryReply({ action: "sell_cheap", amount: 0, reason: "" }, o).ok).toBe(false);
    expect(validateInquiryReply({ action: "not_for_sale", amount: 35_000, reason: "key" }, o)).toEqual({ ok: true, choice: { action: "not_for_sale", price: null }, reason: "key" });
    expect(validateInquiryReply("nesmysl", o).ok).toBe(false);
  });
});

describe("denní strop: kdy půjde poslat další dotaz", () => {
  // Zimní čas: Praha = UTC + 1.
  const now = new Date("2026-12-29T09:00:00.000Z");

  it("řekne, za jak dlouho a od kolika hodin", () => {
    expect(nextInquiryText("2026-12-28T12:20:00.000Z", now)).toBe("Další půjde poslat za 3 h 21 min (dnes od 13:21).");
    expect(nextInquiryText("2026-12-28T23:30:00.000Z", now)).toBe("Další půjde poslat za 14 h 31 min (zítra od 0:31).");
  });

  it("celé hodiny a pár minut bez nul navíc", () => {
    expect(nextInquiryText("2026-12-28T11:59:30.000Z", now)).toBe("Další půjde poslat za 3 h (dnes od 13:00).");
    expect(nextInquiryText("2026-12-28T09:00:10.000Z", now)).toBe("Další půjde poslat za 1 min (dnes od 10:01).");
  });
});
