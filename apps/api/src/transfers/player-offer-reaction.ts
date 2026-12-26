/**
 * Hráč se o nabídce na sebe dozví a sám napíše trenérovi (přání uživatele 2026-11-29).
 *
 * Dřív o nabídce věděl, jen když mu trenér napsal první; sám se ozval až po odmítnutí, naštvaný.
 * Teď za 1–5 hodin od nabídky napíše podle toho, jak ho láká (zájem 0–3 ze snímku nabídky):
 * - 0, nechce: „nikam nejdu, klidně to odmítni“. Uloží se postoj „zůstat“, odmítnutí ho nenaštve.
 * - 1, váhá: „ozvali se mi, co ty na to?“. Rozhodne, co mu trenér odpoví (chat zná nabídku).
 * - 2–3, chce jít: „chci to zkusit, pusť mě“. Postoj se neukládá: při odmítnutí rozhodne čerstvý
 *   zájem (co trenér mezitím udělal) a odmítnutí bez přesvědčení spustí obvyklý truc.
 * Víc nabídek naráz = jedna zpráva o všech. Hráč se slibem prodeje se ozve vlastní připomínkou
 * (promises.ts), hráč v trucu řeší přestup v rozhovoru o trucu; těm se tu nepíše.
 *
 * Dotaz na cenu (price-inquiry.ts): hráč se o odpovědi trenéra doslechne jen někdy. Kdo chtěl jít
 * a slyší „neprodám“, nebo kdo chtěl zůstat a slyší cenu, má o kus horší náladu. Trenér to ovládá
 * odpovědí na dotaz a tím, co hráči napíše.
 *
 * AI klubům hráči nepíšou (spec AI klubů 3.2): přání hráče tam bere v úvahu cena (valuation.ts).
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { stableUnit } from "../ai-coach/valuation";
import { resolveClubTeamId } from "./offer-club-scope";
import type { InquiryAnswer } from "./price-inquiry";

const M = "offer-reaction";
const HOUR_MS = 3_600_000;

/** Hráč se o nabídce dozví za 1–5 hodin. */
export const OFFER_REACTION_MIN_HOURS = 1;
export const OFFER_REACTION_MAX_HOURS = 5;
/** Nejvýš tolik hráčů za běh (běh je hodinový, model píše každou zprávu zvlášť). */
const MAX_PLAYERS_PER_RUN = 12;
/** Hráč v trucu od této úrovně řeší přestup v rozhovoru o trucu. */
const UNREST_TALK_LEVEL = 40;

export type ReactionTone = "stay" | "unsure" | "leave";

/** Kdy se hráč o nabídce dozví (pevně pro nabídku). */
export function offerReactionDueAt(offerId: string, now: Date): Date {
  const hours = OFFER_REACTION_MIN_HOURS + stableUnit(`offer-reaction|${offerId}`) * (OFFER_REACTION_MAX_HOURS - OFFER_REACTION_MIN_HOURS);
  return new Date(now.getTime() + hours * HOUR_MS);
}

export function reactionTone(level: number | null): ReactionTone {
  if (level === 0) return "stay";
  if (level !== null && level >= 2) return "leave";
  return "unsure";
}

/** Výčet klubů do věty: „Čkyně“, „Čkyně a Vimperk“, „Čkyně, Vimperk a Lhenice“. */
export function clubList(names: string[]): string {
  const unique = [...new Set(names.filter(Boolean))];
  if (unique.length <= 1) return unique[0] ?? "jiný klub";
  return `${unique.slice(0, -1).join(", ")} a ${unique[unique.length - 1]}`;
}

const OFFER_TONE_TEXT: Record<ReactionTone, string> = {
  stay: "Nikam nechceš, jsi tu spokojený. Vyzvi ho ve druhé osobě (jak si s ním tykáš nebo vykáš), ať nabídku klidně odmítne, třeba „klidně to odmítněte“.",
  unsure: "Trochu tě to láká, ale nejsi si jistý. Zeptej se ho přímo, co si o tom myslí a jestli s tebou počítá.",
  leave: "Láká tě to a rád bys šel. Napiš mu slušně, ale jasně, že bys chtěl jít, a popros ho, ať tě pustí.",
};

/** Co model ví, když hráč píše o nabídce. */
export function offerReactionInstruction(tone: ReactionTone, clubs: string[], level: number | null): string {
  const many = new Set(clubs).size > 1;
  return [
    `Dozvěděl ses, že o tebe ${many ? "stojí kluby" : "stojí klub"} ${clubList(clubs)} a poslali tvému klubu nabídku. Trenér o ní ještě nerozhodl.`,
    "Píšeš trenérovi sám od sebe, ještě před jeho rozhodnutím. Píšeš jemu, oslovuj ho, nemluv o něm ve třetí osobě.",
    OFFER_TONE_TEXT[tone],
    level === 3 ? "Hodně tě to táhne, je to pro tebe velká věc." : "",
    "Částky ani podmínky nabídky neznáš, nevymýšlej si je. Netvrď, že jsi někde podepsal nebo že odejdeš bez souhlasu klubu.",
  ].filter(Boolean).join(" ");
}

/** Předem napsané varianty, když model nejede. `{clubs}` = výčet klubů. */
export const OFFER_REACTION_FALLBACK: Record<ReactionTone, readonly string[]> = {
  stay: [
    "Trenére, prý o mě stojí {clubs}. Nikam nejdu, klidně to odmítněte.",
    "Slyšel jsem, že o mě stojí {clubs}. Mně se tady líbí, za mě to klidně odmítněte.",
    "Trenére, kvůli tý nabídce ({clubs}) si nedělejte hlavu. Já zůstávám.",
    "Potěšilo mě, že o mě stojí {clubs}. Ale doma jsem tady.",
    "Jestli čekáte, co na tu nabídku ({clubs}) řeknu já, tak ne. Zůstávám.",
    "Trenére, tu nabídku klidně pošlete zpátky ({clubs}). Já nikam nechci.",
  ],
  unsure: [
    "Trenére, prý o mě stojí {clubs}. Co vy na to? Počítáte se mnou?",
    "Slyšel jsem o tý nabídce ({clubs}). Nevím, co si o tom myslet. Jak to vidíte vy?",
    "Trenére, stojí o mě {clubs}. Než se rozhodnete, řekněte mi, jestli tu pro mě je místo.",
    "Celej den přemýšlím nad tou nabídkou ({clubs}). Co byste dělal na mým místě?",
    "Doma říkají jdi, kluci říkají zůstaň. Ta nabídka ({clubs}) mi leží v hlavě. Co říkáte vy?",
    "Trenére, než na tu nabídku odpovíte ({clubs}), můžem si promluvit?",
  ],
  leave: [
    "Trenére, slyšel jsem o tý nabídce ({clubs}). Rád bych to zkusil, pusťte mě prosím.",
    "Trenére, prý o mě stojí {clubs} a já bych tam fakt rád šel. Můžete mi to dovolit?",
    "Vím o tý nabídce ({clubs}). Chtěl bych jít, prosím vás, neodmítejte to.",
    "Trenére, tohle je moje šance ({clubs}). Nestůjte mi v cestě, prosím.",
    "Mám to tu rád, ale tohle chci zkusit. Stojí o mě {clubs} a já bych šel.",
    "Řeknu to na rovinu, trenére: chci jít. Ta nabídka ({clubs}) je pro mě krok dál, tak ji prosím vezměte.",
  ],
};

export interface InquiryReaction {
  tone: "upset_kept" | "upset_priced" | "calm";
  /** Změna nálady (0 = beze změny). */
  moraleDelta: number;
}

/**
 * Jak hráč nese, co trenér odpověděl na dotaz: chtěl jít a slyší „neprodám“, nebo chtěl
 * zůstat a slyší cenu. Jinak to nechá být (napíše jen, že o tom slyšel).
 */
export function inquiryReaction(level: number | null, answer: InquiryAnswer | null): InquiryReaction {
  if (answer === "not_for_sale" && level !== null && level >= 2) return { tone: "upset_kept", moraleDelta: level === 3 ? -4 : -2 };
  if (answer === "price" && level === 0) return { tone: "upset_priced", moraleDelta: -3 };
  return { tone: "calm", moraleDelta: 0 };
}

const INQUIRY_TONE_TEXT: Record<InquiryReaction["tone"], string> = {
  upset_kept: "Rád bys šel a mrzí tě, že řekl, že nejsi na prodej. Napiš mu to přímo, ale bez výhrůžek.",
  upset_priced: "Nechceš odejít a mrzí tě, že za tebe rovnou řekl cenu. Zeptej se ho přímo, jestli tě chce prodat.",
  calm: "Bereš to v klidu, jen se ho přímo zeptej, jak to s tebou vidí.",
};

const ANSWER_TEXT: Record<InquiryAnswer, string> = {
  not_for_sale: "Trenér jim odpověděl, že nejsi na prodej.",
  price: "Trenér jim řekl cenu, za kterou by tě pustil.",
  make_offer: "Trenér jim odpověděl, ať pošlou nabídku.",
};

export function inquiryReactionInstruction(club: string, answer: InquiryAnswer, reaction: InquiryReaction): string {
  return [
    `Doslechl ses, že se klub ${club} ptal tvého trenéra, jestli by tě prodal. Nabídku zatím neposlali.`,
    ANSWER_TEXT[answer],
    "Píšeš trenérovi, oslovuj ho, nemluv o něm ve třetí osobě.",
    INQUIRY_TONE_TEXT[reaction.tone],
    "Částku neznáš, nevymýšlej si ji. Netvrď, že jsi někde podepsal.",
  ].join(" ");
}

export const INQUIRY_REACTION_FALLBACK: Record<InquiryReaction["tone"], readonly string[]> = {
  upset_kept: [
    "Trenére, slyšel jsem, že se po mně ptal {club} a vy jste řekl, že nejsem na prodej. Mě by to docela lákalo.",
    "Prej se po mně ptal {club}. Škoda, že jste to hned odbyl, já bych to zvážil.",
    "Tak {club} o mě stojí a vy jste to utnul bez jedinýho slova ke mně. To mě mrzí, trenére.",
    "Volal vám {club}, že jo? A já se to dozvím od kluků. Já bych do toho šel.",
  ],
  upset_priced: [
    "Trenére, slyšel jsem, že se ptal {club} a vy jste rovnou řekl, za kolik mě pustíte. Vy mě chcete prodat?",
    "Prej se na mě ptal {club} a vy jste řekl cenu. To mě dost zarazilo, já odsud nechci.",
    "Takže mám cenovku? Kluci říkali, že se ptal {club}. Mně se odsud nechce, trenére.",
    "Zeptá se {club} a vy hned řeknete částku. To už se mnou nepočítáte?",
  ],
  calm: [
    "Trenére, slyšel jsem, že se po mně ptal {club}. Jak to se mnou vidíte?",
    "Prej se o mě zajímá {club}. Jen ať vím, co se děje.",
    "Trenére, v kabině se povídá, že se ptal {club}. Je na tom něco?",
    "Kluci mě popichujou, že mě chce {club}. Mám to brát vážně?",
  ],
};

interface ReactionPlayer {
  id: string; first_name: string; last_name: string; nickname: string | null; avatar: string | null;
  team_id: string | null; life_context: string | null;
}

async function loadPlayer(db: D1Database, playerId: string): Promise<ReactionPlayer | null> {
  return db.prepare("SELECT id, first_name, last_name, nickname, avatar, team_id, life_context FROM players WHERE id = ?")
    .bind(playerId).first<ReactionPlayer>();
}

function unrestLevel(lifeContext: string | null): number {
  try {
    const lc = JSON.parse(lifeContext ?? "{}") as { transferUnrest?: { level?: number } };
    return typeof lc.transferUnrest?.level === "number" ? lc.transferUnrest.level : 0;
  } catch (e) {
    logger.warn({ module: M }, "neplatný life_context hráče", e);
    return 0;
  }
}

/** Píše hráč lidského klubu, kterému nabídka patří? Vrací klub, nebo null. */
async function humanClubOf(db: D1Database, player: ReactionPlayer, sellerTeamId: string): Promise<string | null> {
  if (!player.team_id) return null;
  const club = await resolveClubTeamId(db, player.team_id);
  const seller = await resolveClubTeamId(db, sellerTeamId) ?? sellerTeamId;
  if (!club || club !== seller) return null;
  const { isAiTeam } = await import("../services/transfer-actions");
  return (await isAiTeam(db, club)) ? null : club;
}

function sender(p: ReactionPlayer) {
  return { id: p.id, firstName: p.first_name, lastName: p.last_name, nickname: p.nickname, avatar: p.avatar };
}

/** Hráči, kteří se o nabídce právě dozvěděli, napíšou trenérovi. Vrací počet zpráv. */
async function reactToOffers(env: Bindings, now: Date, budget: { left: number }): Promise<number> {
  const db = env.DB;
  const due = await db.prepare(
    `SELECT DISTINCT player_id FROM transfer_offers
      WHERE status IN ('pending','countered') AND player_reacted = 0 AND player_reaction_due_at IS NOT NULL
        AND julianday(player_reaction_due_at) <= julianday(?)
      LIMIT ?`,
  ).bind(now.toISOString(), MAX_PLAYERS_PER_RUN).all<{ player_id: string }>();
  let sent = 0;
  for (const { player_id: playerId } of due.results) {
    if (budget.left <= 0) break;
    // Všechny čekající nabídky hráče naráz (i ty, o kterých by se dozvěděl až později): jedna zpráva.
    const offers = await db.prepare(
      `SELECT o.id, o.to_team_id, o.player_interest, t.name AS buyer_name
         FROM transfer_offers o LEFT JOIN teams t ON t.id = o.from_team_id
        WHERE o.player_id = ? AND o.status IN ('pending','countered') AND o.player_reacted = 0
          AND o.player_reaction_due_at IS NOT NULL`,
    ).bind(playerId).all<{ id: string; to_team_id: string; player_interest: number | null; buyer_name: string | null }>();
    if (offers.results.length === 0) continue;
    const ids = offers.results.map((o) => o.id);
    const claimed = await db.prepare(
      `UPDATE transfer_offers SET player_reacted = 1 WHERE id IN (${ids.map(() => "?").join(",")}) AND player_reacted = 0`,
    ).bind(...ids).run();
    if ((claimed.meta?.changes ?? 0) === 0) continue;

    const player = await loadPlayer(db, playerId);
    if (!player) continue;
    const club = await humanClubOf(db, player, offers.results[0].to_team_id);
    if (!club) continue;
    if (unrestLevel(player.life_context) >= UNREST_TALK_LEVEL) continue;
    const { activeTransferPromise } = await import("./promises");
    const promise = await activeTransferPromise(db, playerId)
      .catch((e) => { logger.warn({ module: M }, `slib prodeje hráče ${playerId}`, e); return null; });
    if (promise?.type === "transfer") continue;

    const levels = offers.results.map((o) => o.player_interest).filter((l): l is number => typeof l === "number");
    const level = levels.length > 0 ? Math.max(...levels) : null;
    const tone = reactionTone(level);
    const clubs = offers.results.map((o) => o.buyer_name ?? "jiný klub");
    // „Zůstanu“ platí při odmítnutí (offer-rejection-impact.ts, `stanceForOffer`): kdo sám řekl
    // „odmítněte to“, ten se nezlobí. „Chci jít“ se neukládá: o dopadu rozhodne čerstvý zájem
    // při odmítnutí, takže co trenér mezitím udělá (plat, sestava, rozhovor), se počítá.
    if (tone === "stay") {
      const { offerStanceStmt } = await import("../messaging/player-memory");
      await offerStanceStmt(db, playerId, "stay", ids).run()
        .catch((e) => logger.warn({ module: M }, `postoj hráče ${playerId} k nabídce`, e));
    }
    try {
      const { sendEventSms } = await import("../messaging/event-sms");
      const list = clubList(clubs);
      await sendEventSms(db, env, {
        clubTeamId: club,
        player: sender(player),
        instruction: offerReactionInstruction(tone, clubs, level),
        fallback: OFFER_REACTION_FALLBACK[tone].map((t) => t.replaceAll("{clubs}", list)),
        seed: `offer-reaction|${ids[0]}`,
        scenarioId: "offer_reaction",
        metadata: { offerIds: ids, interest: level, stance: tone },
      });
      sent++;
      budget.left--;
    } catch (e) {
      logger.error({ module: M }, `zpráva hráče ${playerId} o nabídce`, e);
    }
  }
  return sent;
}

/** Hráči, kteří se doslechli o dotazu na sebe a o odpovědi trenéra. Vrací počet zpráv. */
async function reactToInquiries(env: Bindings, now: Date, budget: { left: number }): Promise<number> {
  const db = env.DB;
  const due = await db.prepare(
    `SELECT i.id, i.player_id, i.seller_team_id, i.answer, i.player_interest, t.name AS buyer_name
       FROM transfer_inquiries i LEFT JOIN teams t ON t.id = i.buyer_team_id
      WHERE i.status = 'answered' AND i.player_reacted = 0 AND i.player_reaction_due_at IS NOT NULL
        AND julianday(i.player_reaction_due_at) <= julianday(?)
      LIMIT ?`,
  ).bind(now.toISOString(), MAX_PLAYERS_PER_RUN).all<{
    id: string; player_id: string; seller_team_id: string; answer: InquiryAnswer | null; player_interest: number | null; buyer_name: string | null;
  }>();
  let sent = 0;
  for (const r of due.results) {
    if (budget.left <= 0) break;
    const claimed = await db.prepare("UPDATE transfer_inquiries SET player_reacted = 1 WHERE id = ? AND player_reacted = 0").bind(r.id).run();
    if ((claimed.meta?.changes ?? 0) !== 1 || !r.answer) continue;
    const player = await loadPlayer(db, r.player_id);
    if (!player) continue;
    const club = await humanClubOf(db, player, r.seller_team_id);
    if (!club) continue;
    if (unrestLevel(player.life_context) >= UNREST_TALK_LEVEL) continue;
    // Mezitím přišla nabídka: hráč se ozve k ní, o dotazu už psát nemusí.
    const offer = await db.prepare(
      "SELECT 1 AS x FROM transfer_offers WHERE player_id = ? AND status IN ('pending','countered') LIMIT 1",
    ).bind(r.player_id).first<{ x: number }>()
      .catch((e) => { logger.warn({ module: M }, `čekající nabídka na ${r.player_id}`, e); return null; });
    if (offer) continue;

    const reaction = inquiryReaction(r.player_interest, r.answer);
    if (reaction.moraleDelta !== 0) {
      await db.prepare(
        `UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.morale',
           MAX(0, MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?))) WHERE id = ?`,
      ).bind(reaction.moraleDelta, r.player_id).run()
        .catch((e) => logger.warn({ module: M }, `nálada hráče ${r.player_id} po dotazu`, e));
    }
    try {
      const clubName = r.buyer_name ?? "jiný klub";
      const { sendEventSms } = await import("../messaging/event-sms");
      await sendEventSms(db, env, {
        clubTeamId: club,
        player: sender(player),
        instruction: inquiryReactionInstruction(clubName, r.answer, reaction),
        fallback: INQUIRY_REACTION_FALLBACK[reaction.tone].map((t) => t.replaceAll("{club}", clubName)),
        seed: `inquiry-reaction|${r.id}`,
        scenarioId: "inquiry_reaction",
        metadata: { inquiryId: r.id, answer: r.answer, interest: r.player_interest, moraleDelta: reaction.moraleDelta },
      });
      sent++;
      budget.left--;
    } catch (e) {
      logger.error({ module: M }, `zpráva hráče ${r.player_id} o dotazu`, e);
    }
  }
  return sent;
}

/** Hodinový běh telefonu: hráči píšou o nabídkách a dotazech na sebe. */
export async function runPlayerOfferReactions(env: Bindings, now: Date = new Date()): Promise<{ offers: number; inquiries: number }> {
  const budget = { left: MAX_PLAYERS_PER_RUN };
  const offers = await reactToOffers(env, now, budget);
  const inquiries = await reactToInquiries(env, now, budget);
  return { offers, inquiries };
}
