/**
 * Zájem hráče o přestup — deterministický výpočet (žádné rng, stejné vstupy = stejný výsledek).
 *
 * Používá se na třech místech:
 *  - snapshot při vzniku nabídky (POST /offers, generateAiOffers) → transfer_offers.player_interest
 *  - čerstvý přepočet v detailu nabídky (GET detail) včetně faktorů pro tooltip
 *  - čerstvý přepočet při reject/expire → rozhoduje o dopadu na morálku (offer-rejection-impact)
 */

import { estimateMarketValue } from "../season/economy";
import { coachTransferPull, type CoachStanding } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { canTakeJob, jobLureOf, jobLurePull } from "./job-lure";
import { sponsorJobActive } from "../sponsors/player-jobs";
import { interestPull, loadU21Reputations, YOUTH_MAX_AGE } from "../season/u21-reputation";

/** 0 = nechce odejít, 1 = váhá, 2 = chce přestoupit, 3 = velmi chce přestoupit */
export type InterestLevel = 0 | 1 | 2 | 3;

export interface InterestFactor {
  label: string;
  delta: number;
}

export interface InterestResult {
  level: InterestLevel;
  score: number; // 0-100
  factors: InterestFactor[];
  /** Směšná nabídka: hráč ji nebere vážně, odmítnutí ho nerozhodí a sám o ní nepíše. */
  joke?: boolean;
}

export const INTEREST_LABELS: Record<InterestLevel, string> = {
  0: "Nechce odejít",
  1: "Váhá",
  2: "Chce přestoupit",
  3: "Velmi chce přestoupit",
};

export interface InterestInputs {
  personality: Record<string, number>;
  morale: number;
  coachRelationship: number;
  recentMinutes: number; // odehrané minuty za posledních 30 dní
  age: number;
  overallRating: number; // pro odhad tržní hodnoty (faktor peněz)
  position?: string | null; // tržní hodnota brankáře je nižší
  currentTeamStrength: number; // AVG(overall_rating) kádru prodávajícího
  offerTeamStrength: number;   // AVG kádru kupujícího / rating virtuálního klubu
  offerAmount: number;
  /** Jméno trenéra kupujícího a prodávajícího (reputace + licence). Chybí = bez vlivu. */
  buyerCoach?: CoachStanding | null;
  sellerCoach?: CoachStanding | null;
  /** Reputace U21 obou klubů, hledí na ni jen hráč do 21 let. Chybí = klub U21 nemá. */
  buyerU21?: number | null;
  sellerU21?: number | null;
  /** Nabídka od klubu v cizině (německý klub): hráče to láká víc. */
  abroad?: boolean;
  /** Klub k nabídce přidal práci (transfers/job-lure.ts) a hráč by ji vzal. */
  jobLure?: { unemployed: boolean; sponsorJob: boolean; occupation: string } | null;
  /** Směšná nabídka (`isJokeOffer`): hráč ji nebere vážně a nikam nechce. */
  jokeOffer?: boolean;
  /** Hráč je v klubu, který ho vychoval (`players.raised_by_team_id`): odchází nerad. */
  homegrown?: boolean;
  /** Kupující je ze stejné obce (derby): k rivalovi z obce se nechodí. */
  derby?: boolean;
  /** V kupujícím klubu hraje jeho brácha nebo táta / syn. */
  familyAtBuyer?: boolean;
  /** V jeho klubu zůstává brácha nebo táta / syn. */
  familyAtHome?: boolean;
  /** Kupující ho přes známého vzal na pivo (transfers/courting.ts), platí 14 dní. */
  courted?: boolean;
}

/** O kolik bodů zvedne pivo zájem o nabídku klubu, který ho pozval (asi o stupeň). */
export const COURTED_INTEREST_BONUS = 15;

/** Derby a rodina v zájmu o přestup (přání uživatele 2026-11-29, nápad z EA FC: k rivalovi se nechodí). */
export const DERBY_INTEREST_PENALTY = 10;
export const FAMILY_AT_BUYER_BONUS = 10;
export const FAMILY_AT_HOME_PENALTY = 6;

/** O kolik bodů zájmu brzdí odchod odchovance z mateřského klubu (přání uživatele 2026-11-29). */
export const HOMEGROWN_INTEREST_PENALTY = 8;

/**
 * Nabídka pod polovinou tržní hodnoty je pro hráče vtip (přání uživatele 2026-11-29): nebere ji
 * vážně, nechce kvůli ní odejít a po odmítnutí se nezlobí. Jinak šlo soupeři kazit náladu
 * nabídkami za 1 Kč. Stejná hranice jako dřívější „Urážlivě málo“. Hostování (poplatek bývá
 * malý nebo nulový) a výměna hráčů (hodnotu nese hráč, ne peníze) se neposuzují.
 */
export const JOKE_OFFER_RATIO = 0.5;

export function isJokeOffer(amount: number, marketValueOfPlayer: number, opts: { isLoan: boolean; swapCount: number }): boolean {
  if (opts.isLoan || opts.swapCount > 0) return false;
  return amount < marketValueOfPlayer * JOKE_OFFER_RATIO;
}

/** O kolik víc láká hráče nabídka německého klubu (vyšší soutěž, jiný svět než okres). */
export const ABROAD_INTEREST_BONUS = 10;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function computePlayerInterest(input: InterestInputs): InterestResult {
  const p = input.personality ?? {};
  const factors: InterestFactor[] = [];
  let score = 48; // většina hráčů zváží dobrou nabídku; brzdí je jen věrnost + spokojenost

  const add = (label: string, delta: number) => {
    if (Math.round(delta) === 0) return;
    factors.push({ label, delta: Math.round(delta) });
    score += delta;
  };

  // Atraktivita nabízejícího klubu vs. současný tým
  const strengthDiff = clamp((input.offerTeamStrength - input.currentTeamStrength) * 1.3, -20, 30);
  add(strengthDiff >= 0 ? "Lepší klub" : "Slabší klub", strengthDiff);

  // Peníze — na vesnici hlavní motiv, výrazný přeplatek táhne nejvíc. Tržní hodnota je
  // skutečná cena z trhu (sdílený vzorec), takže už nabídka za tržní cenu je „slušná".
  // Prahy dřív stály na 1,1 / 1,35 / 1,6× hodnoty, která byla 2–4× pod skutečným trhem.
  const marketValue = estimateMarketValue(input.overallRating, input.age, input.position);
  if (input.offerAmount >= marketValue * 1.25) add("Balík peněz", 22);
  else if (input.offerAmount >= marketValue * 1.12) add("Lákavé peníze", 15);
  else if (input.offerAmount >= marketValue * 0.95) add("Slušné peníze", 8);
  else if (input.jokeOffer) add("Směšná nabídka", -100);
  else if (input.offerAmount > 0 && input.offerAmount <= marketValue * 0.5) add("Urážlivě málo", -6);

  if (input.abroad) add("Fotbal v Německu", ABROAD_INTEREST_BONUS);
  if (input.jobLure) add("Práce u nich", jobLurePull(input.jobLure));

  // Spokojenost brzdí — jen opravdu spokojený a spřízněný hráč zůstane
  add("Morálka", (50 - input.morale) * 0.4);
  add("Vztah s trenérem", (50 - input.coachRelationship) * 0.3);
  if (input.buyerCoach && input.sellerCoach) {
    add("Jméno trenéra", coachTransferPull(input.buyerCoach, input.sellerCoach));
  }
  if (input.age <= YOUTH_MAX_AGE) {
    const pull = interestPull(input.buyerU21 ?? null, input.sellerU21 ?? null);
    add(pull > 0 ? "Lepší dorost" : "Slabší dorost", pull);
  }
  add("Vztah k obci", (50 - (p.patriotism ?? 50)) * 0.4);
  if (input.homegrown) add("Odchovanec klubu", -HOMEGROWN_INTEREST_PENALTY);
  if (input.derby) add("K rivalovi z obce", -DERBY_INTEREST_PENALTY);
  if (input.familyAtBuyer) add("Hraje tam rodina", FAMILY_AT_BUYER_BONUS);
  if (input.familyAtHome && !input.familyAtBuyer) add("Doma nechá rodinu", -FAMILY_AT_HOME_PENALTY);
  if (input.courted) add("Byli s ním na pivu", COURTED_INTEREST_BONUS);

  // Herní vytížení
  if (input.recentMinutes < 90) add("Skoro nehraje", 15);
  else if (input.recentMinutes < 180) add("Hraje málo", 8);
  else if (input.recentMinutes > 300) add("Hraje pravidelně", -5);

  // Ambice / věk / povaha
  if ((p.workRate ?? 50) > 60 && input.age < 28) add("Ambice", 6);
  if (input.age > 33) add("Zvyk a věk", -8);
  if ((p.discipline ?? 50) < 35) add("Nestálost", 5);

  score = clamp(Math.round(score), 0, 100);
  const level: InterestLevel = score >= 75 ? 3 : score >= 55 ? 2 : score >= 35 ? 1 : 0;
  return input.jokeOffer ? { level: 0, score: 0, factors, joke: true } : { level, score, factors };
}

/** Nabídka, ke které se zájem počítá. U virtuálního klubu jeho síla a země (`DE` = německý klub). */
export interface InterestOffer {
  fromTeamId: string;
  offerAmount: number;
  virtualRating?: number | null;
  virtualCountry?: string | null;
  /** Virtuální klub k nabídce přidal práci („práce na pile"). */
  virtualJob?: boolean;
  /** Hostování: směšnou nabídku neposuzuje (`isJokeOffer`). */
  isLoan?: boolean;
  /** Počet hráčů na výměnu, když je známý; jinak se dohledá podle `offerId`. */
  swapCount?: number;
  /** Nabídka v databázi (k dohledání hráčů na výměnu). */
  offerId?: string;
}

/**
 * Nabídka pro výpočet zájmu z řádku `transfer_offers`: platí naposledy navržená částka, u cizího
 * klubu jeho síla a země z `virtual_team_data`. Sdílí ji dopad odmítnutí a propadnutí
 * i připomínka lhůty, ať připomínka slibuje stejný následek, jaký pak opravdu přijde.
 */
export function interestOfferOf(offer: {
  id?: unknown; from_team_id?: unknown; offer_amount?: unknown; counter_amount?: unknown; virtual_team_data?: unknown; offer_type?: unknown;
}): InterestOffer {
  const fromTeamId = offer.from_team_id as string;
  const offerAmount = (offer.counter_amount != null ? offer.counter_amount : offer.offer_amount) as number;
  let virtualRating: number | null = null;
  let virtualCountry: string | null = null;
  if (fromTeamId === "virtual_ai" && offer.virtual_team_data) {
    try {
      const vd = JSON.parse(offer.virtual_team_data as string) as { rating?: number; country?: string } | null;
      if (vd?.rating) virtualRating = vd.rating;
      if (vd?.country) virtualCountry = vd.country;
    } catch (e) { logger.warn({ module: "player-interest" }, "parse virtual_team_data", e); }
  }
  const virtualJob = fromTeamId === "virtual_ai" && jobLureOf(offer.virtual_team_data) !== null;
  return {
    fromTeamId, offerAmount, virtualRating, virtualCountry, ...(virtualJob ? { virtualJob } : {}),
    isLoan: offer.offer_type === "loan",
    ...(typeof offer.id === "string" ? { offerId: offer.id } : {}),
  };
}

/**
 * Načte vstupy pro computePlayerInterest z DB.
 * offerTeam: id lidského kupujícího, nebo { virtualRating } pro virtuální klub.
 */
export async function loadInterestInputs(
  db: D1Database,
  playerId: string,
  offer: InterestOffer,
): Promise<InterestInputs | null> {
  const player = await db.prepare(
    `SELECT p.team_id, p.age, p.position, p.overall_rating, p.coach_relationship, p.personality, p.life_context,
            (SELECT COALESCE(rt.parent_team_id, rt.id) FROM teams rt WHERE rt.id = p.raised_by_team_id) AS raised_club,
            (SELECT COALESCE(ct.parent_team_id, ct.id) FROM teams ct WHERE ct.id = p.team_id) AS current_club,
            COALESCE(stats.recent_minutes, 0) as recent_minutes
     FROM players p
     LEFT JOIN (
       SELECT mps.player_id, SUM(mps.minutes_played) as recent_minutes
       FROM match_player_stats mps
       JOIN matches m ON mps.match_id = m.id
       WHERE m.status = 'simulated' AND m.simulated_at >= datetime('now', '-30 days')
       GROUP BY mps.player_id
     ) stats ON stats.player_id = p.id
     WHERE p.id = ?`
  ).bind(playerId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: "player-interest" }, "load player", e); return null; });
  if (!player) return null;

  let personality: Record<string, number> = {};
  let morale = 50;
  let occupation = "";
  let sponsorJob = false;
  try { personality = player.personality ? JSON.parse(player.personality as string) : {}; } catch (e) { logger.warn({ module: "player-interest" }, "parse personality", e); }
  try {
    const lc = player.life_context ? JSON.parse(player.life_context as string) : {};
    morale = typeof lc.morale === "number" ? lc.morale : 50;
    occupation = typeof lc.occupation === "string" ? lc.occupation : "";
    sponsorJob = sponsorJobActive(lc.sponsorJob, (player.team_id as string | null) ?? null);
  } catch (e) { logger.warn({ module: "player-interest" }, "parse life_context", e); }

  // Práce od soupeře: bez práce je hráč, kterému běží „přišel o práci", nebo nezaměstnaný.
  let jobLure: InterestInputs["jobLure"] = null;
  if (offer.virtualJob && canTakeJob((player.age as number) ?? 25, occupation)) {
    const lost = await db.prepare(
      "SELECT 1 AS x FROM club_incidents WHERE subject_player_id = ? AND kind = 'prisel_o_praci' AND status = 'probiha' LIMIT 1",
    ).bind(playerId).first<{ x: number }>()
      .catch((e) => { logger.warn({ module: "player-interest" }, "ztráta práce u hráče", e); return null; });
    jobLure = { unemployed: !!lost || occupation === "Nezaměstnaný", sponsorJob, occupation };
  }

  const avgStrength = async (teamId: string): Promise<number> => {
    const row = await db.prepare(
      "SELECT AVG(overall_rating) as avg_rating FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')"
    ).bind(teamId).first<{ avg_rating: number | null }>()
      .catch((e) => { logger.warn({ module: "player-interest" }, "avg strength", e); return null; });
    return row?.avg_rating ?? 40;
  };

  const currentTeamStrength = await avgStrength(player.team_id as string);
  const offerTeamStrength = offer.fromTeamId === "virtual_ai"
    ? (offer.virtualRating ?? 45)
    : await avgStrength(offer.fromTeamId);

  // Trenéři obou klubů (rezerva spadá pod trenéra áčka). Virtuální klub trenéra nemá.
  const coaches = offer.fromTeamId === "virtual_ai" ? new Map<string, CoachStanding>() : await loadCoachStandings(
    db, [player.team_id as string, offer.fromTeamId],
  );

  const u21Reputations = ((player.age as number) ?? 25) <= YOUTH_MAX_AGE
    ? await loadU21Reputations(db, [player.team_id as string, offer.fromTeamId]) : new Map<string, number>();

  // Derby a rodina: obec kupujícího klubu a kde hrají bratři, otec nebo syn (vazby `relationships`).
  const currentClub = (player.current_club as string | null) ?? null;
  let derby = false;
  let familyAtBuyer = false;
  let familyAtHome = false;
  let courted = false;
  if (offer.fromTeamId !== "virtual_ai" && currentClub) {
    const buyerClub = await db.prepare("SELECT COALESCE(parent_team_id, id) AS id FROM teams WHERE id = ?").bind(offer.fromTeamId)
      .first<{ id: string }>()
      .catch((e) => { logger.warn({ module: "player-interest" }, "klub kupujícího", e); return null; });
    if (buyerClub) {
      const villages = await db.prepare(
        "SELECT (SELECT village_id FROM teams WHERE id = ?) AS buyer_village, (SELECT village_id FROM teams WHERE id = ?) AS own_village",
      ).bind(buyerClub.id, currentClub).first<{ buyer_village: string | null; own_village: string | null }>()
        .catch((e) => { logger.warn({ module: "player-interest" }, "obce klubů", e); return null; });
      derby = !!villages?.buyer_village && villages.buyer_village === villages.own_village;
      const family = await db.prepare(
        `SELECT COALESCE(t.parent_team_id, t.id) AS club
           FROM relationships r
           JOIN players o ON o.id = CASE WHEN r.player_a_id = ? THEN r.player_b_id ELSE r.player_a_id END
           JOIN teams t ON t.id = o.team_id
          WHERE (r.player_a_id = ? OR r.player_b_id = ?) AND r.type IN ('brothers', 'father_son')`,
      ).bind(playerId, playerId, playerId).all<{ club: string }>()
        .catch((e) => { logger.warn({ module: "player-interest" }, "rodina hráče", e); return { results: [] as { club: string }[] }; });
      familyAtBuyer = family.results.some((f) => f.club === buyerClub.id);
      familyAtHome = family.results.some((f) => f.club === currentClub);
      const { isCourted } = await import("./courting");
      courted = await isCourted(db, buyerClub.id, playerId)
        .catch((e) => { logger.warn({ module: "player-interest" }, "pivo s kupujícím", e); return false; });
    }
  }

  // Směšná nabídka: jen když víme, že nejde o výměnu hráčů (počet známe, nebo ho dohledáme).
  let swapCount: number | null = offer.swapCount ?? null;
  if (swapCount === null && offer.offerId) {
    const row = await db.prepare("SELECT COUNT(*) AS n FROM transfer_offer_swap_players WHERE offer_id = ?").bind(offer.offerId)
      .first<{ n: number }>()
      .catch((e) => { logger.warn({ module: "player-interest" }, "hráči na výměnu u nabídky", e); return null; });
    swapCount = row ? row.n : null;
  }
  const jokeOffer = swapCount !== null && isJokeOffer(offer.offerAmount, estimateMarketValue(
    (player.overall_rating as number) ?? 40, (player.age as number) ?? 25, (player.position as string) ?? null,
  ), { isLoan: offer.isLoan === true, swapCount });

  return {
    jokeOffer,
    homegrown: !!player.raised_club && player.raised_club === player.current_club,
    derby,
    familyAtBuyer,
    familyAtHome,
    courted,
    personality,
    morale,
    coachRelationship: (player.coach_relationship as number) ?? 50,
    recentMinutes: (player.recent_minutes as number) ?? 0,
    age: (player.age as number) ?? 25,
    overallRating: (player.overall_rating as number) ?? 40,
    position: (player.position as string) ?? null,
    currentTeamStrength,
    offerTeamStrength,
    offerAmount: offer.offerAmount,
    buyerCoach: coaches.get(offer.fromTeamId) ?? null,
    sellerCoach: coaches.get(player.team_id as string) ?? null,
    buyerU21: u21Reputations.get(offer.fromTeamId) ?? null,
    sellerU21: u21Reputations.get(player.team_id as string) ?? null,
    abroad: offer.fromTeamId === "virtual_ai" && !!offer.virtualCountry && offer.virtualCountry !== "CZ",
    jobLure,
  };
}

/** Reputace (a licence) trenérů daných týmů. Klub bez uloženého trenéra v mapě chybí. */
export async function loadCoachStandings(db: D1Database, teamIds: string[]): Promise<Map<string, CoachStanding>> {
  const ids = teamIds.filter(Boolean);
  if (ids.length === 0) return new Map();
  const rows = await db.prepare(
    `SELECT t.id AS team_id, m.reputation, m.licence_level
       FROM teams t
       JOIN managers m ON m.team_id = COALESCE(t.parent_team_id, t.id)
      WHERE t.id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).all<{ team_id: string; reputation: number; licence_level: number | null }>()
    .catch((e) => {
      logger.warn({ module: "player-interest" }, "load coach standings", e);
      return { results: [] as Array<{ team_id: string; reputation: number; licence_level: number | null }> };
    });
  return new Map(rows.results.map((r) => [r.team_id, { reputation: r.reputation ?? 30, licence: r.licence_level ?? 0 }]));
}

/** Pohodlný wrapper: načti vstupy + spočítej. Vrací null, když hráč neexistuje. */
export async function computeInterestForOffer(
  db: D1Database,
  playerId: string,
  offer: InterestOffer,
): Promise<InterestResult | null> {
  const inputs = await loadInterestInputs(db, playerId, offer);
  return inputs ? computePlayerInterest(inputs) : null;
}
