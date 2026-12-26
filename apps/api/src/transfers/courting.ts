/**
 * Pivo pro známého z jiného klubu (přání uživatele 2026-11-29: „řekni našemu hráči, ať přemluví kámoše“).
 *
 * Hráč z mého kádru, který se zná s hráčem jiného klubu (vazba v `relationships`: brácha, spolužák,
 * kámoš od piva, kolega, soused…), ho vezme na pivo a přemlouvá. Stojí to 300 Kč a SMS za 3 Kč.
 * Známý pak 14 dní víc stojí o nabídku mého klubu (`courtedBonus` v zájmu o přestup, player-interest.ts).
 * Můj hráč mi napíše, jak to dopadlo. S šancí 40 % se to doslechne trenér známého.
 * Jednoho hráče jde pozvat jednou za 14 dní. Rival (vazba `rivals`) na pivo nejde.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { marketValue } from "@okresni-masina/shared";
import { stableUnit } from "../ai-coach/valuation";
import { resolveClubTeamId } from "./offer-club-scope";
import type { TransferActionResult } from "../services/transfer-actions";

const M = "courting";
const DAY_MS = 86_400_000;

export const COURTING_COST = 300;
export const COURTING_DAYS = 14;
export const COURTING_LEAK_CHANCE = 0.4;

const TIE_WORDS: Record<string, string> = {
  brothers: "brácha", father_son: "rodina", in_laws: "švagr", classmates: "spolužák", coworkers: "kolega z práce",
  neighbors: "soused", drinking_buddies: "kámoš od piva", mentor_pupil: "starý parťák",
};

export interface Acquaintance {
  playerId: string;
  name: string;
  position: string;
  age: number;
  avatar: string | null;
  clubName: string;
  via: { playerId: string; name: string; tie: string };
  /** Za kolik dní jde pozvat znovu, nebo null. */
  retryInDays: number | null;
}

interface TieRow {
  player_id: string; first_name: string; last_name: string; position: string; age: number; avatar: string | null;
  club_id: string; club_name: string; club_user: string | null;
  mate_id: string; mate_first: string; mate_last: string; mate_nickname: string | null; mate_avatar: string | null; type: string;
}

async function loadTies(db: D1Database, clubTeamId: string, playerId?: string): Promise<TieRow[]> {
  const rows = await db.prepare(
    `SELECT o.id AS player_id, o.first_name, o.last_name, o.position, o.age, o.avatar,
            COALESCE(ot.parent_team_id, ot.id) AS club_id, oc.name AS club_name, oc.user_id AS club_user,
            m.id AS mate_id, m.first_name AS mate_first, m.last_name AS mate_last, m.nickname AS mate_nickname, m.avatar AS mate_avatar, r.type
       FROM relationships r
       JOIN players m ON m.id IN (r.player_a_id, r.player_b_id)
       JOIN teams mt ON mt.id = m.team_id
       JOIN players o ON o.id IN (r.player_a_id, r.player_b_id) AND o.id != m.id
       JOIN teams ot ON ot.id = o.team_id
       JOIN teams oc ON oc.id = COALESCE(ot.parent_team_id, ot.id)
      WHERE COALESCE(mt.parent_team_id, mt.id) = ?
        AND COALESCE(ot.parent_team_id, ot.id) != ?
        -- Vlastní hráč na hostování jinde není „známý z jiného klubu“.
        AND (o.loan_from_team_id IS NULL OR o.loan_from_team_id NOT IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?))
        AND r.type != 'rivals'
        AND (m.status IS NULL OR m.status = 'active') AND (o.status IS NULL OR o.status = 'active')
        ${playerId ? "AND o.id = ?" : ""}
      ORDER BY o.overall_rating DESC LIMIT 60`,
  ).bind(...(playerId ? [clubTeamId, clubTeamId, clubTeamId, clubTeamId, playerId] : [clubTeamId, clubTeamId, clubTeamId, clubTeamId])).all<TieRow>();
  return rows.results;
}

async function lastCourting(db: D1Database, clubTeamId: string, playerId: string): Promise<string | null> {
  const row = await db.prepare(
    "SELECT created_at FROM player_courting WHERE team_id = ? AND player_id = ? ORDER BY julianday(created_at) DESC LIMIT 1",
  ).bind(clubTeamId, playerId).first<{ created_at: string }>();
  return row?.created_at ?? null;
}

function retryDays(lastAt: string | null, now: Date): number | null {
  if (!lastAt) return null;
  const left = COURTING_DAYS * DAY_MS - (now.getTime() - Date.parse(lastAt));
  return left > 0 ? Math.max(1, Math.ceil(left / DAY_MS)) : null;
}

/** GET /teams/:teamId/acquaintances — známí mých hráčů z jiných klubů. */
export async function listAcquaintances(db: D1Database, actorTeamId: string, now: Date = new Date()): Promise<Acquaintance[]> {
  const club = (await resolveClubTeamId(db, actorTeamId)) ?? actorTeamId;
  const ties = await loadTies(db, club);
  const courted = await db.prepare(
    "SELECT player_id, MAX(created_at) AS at FROM player_courting WHERE team_id = ? GROUP BY player_id",
  ).bind(club).all<{ player_id: string; at: string }>()
    .catch((e) => { logger.warn({ module: M }, "pozvaní hráči", e); return { results: [] as { player_id: string; at: string }[] }; });
  const lastAt = new Map(courted.results.map((r) => [r.player_id, r.at]));
  const seen = new Set<string>();
  const out: Acquaintance[] = [];
  for (const t of ties) {
    if (seen.has(t.player_id)) continue;
    seen.add(t.player_id);
    out.push({
      playerId: t.player_id, name: `${t.first_name} ${t.last_name}`, position: t.position, age: t.age, avatar: t.avatar,
      clubName: t.club_name,
      via: { playerId: t.mate_id, name: `${t.mate_first} ${t.mate_last}`, tie: TIE_WORDS[t.type] ?? "známý" },
      retryInDays: retryDays(lastAt.get(t.player_id) ?? null, now),
    });
  }
  return out;
}

/** Má můj klub u hráče platné pozvání na pivo (zájem o nabídku mého klubu je vyšší)? */
export async function isCourted(db: D1Database, buyerClubTeamId: string, playerId: string, now: Date = new Date()): Promise<boolean> {
  const row = await db.prepare(
    "SELECT 1 AS x FROM player_courting WHERE team_id = ? AND player_id = ? AND julianday(boost_until) > julianday(?) LIMIT 1",
  ).bind(buyerClubTeamId, playerId, now.toISOString()).first<{ x: number }>();
  return !!row;
}

const LEVEL_TEXT: Record<number, string> = {
  0: "Známý se smál, nikam nechce, je spokojený tam, kde je.",
  1: "Známý byl zvědavý, ale váhá. Kdyby přišla slušná nabídka, možná by to zvážil.",
  2: "Známý by to u nás docela zkusil, kdyby přišla nabídka.",
  3: "Známý je nadšený, kdyby přišla nabídka, šel by hned.",
};

const FALLBACK: Record<number, readonly string[]> = {
  0: [
    "Trenére, byli jsme na pivu a {name} nikam nechce, je tam spokojenej.",
    "Pivo dobrý, výsledek horší. {name} k nám nepůjde, smál se mi.",
    "Trenére, zkusil jsem to. {name} prej mění jen pneumatiky, klub ne.",
    "Zaplatil jsem tři piva a dozvěděl se, že {name} zůstává, kde je.",
  ],
  1: [
    "Trenére, seděli jsme spolu u piva a {name} váhá. Kdyby přišla slušná nabídka, asi by to zvážil.",
    "Byli jsme na pivu. {name} prej uvidí, záleží na nabídce.",
    "Trenére, {name} neřekl ano ani ne. U třetího piva se ale začal ptát na naši kabinu.",
    "{name} se drbal na hlavě a pak řekl: ať se ukážou. Myslel nabídku.",
  ],
  2: [
    "Trenére, {name} by k nám docela šel, pivo zabralo. Pošlete mu nabídku.",
    "Byli jsme na pivu a {name} by to u nás zkusil.",
    "Trenére, dobrá zpráva z hospody. {name} by o tom vážně uvažoval, chce to nabídku.",
    "{name} se ptal, kdy trénujeme. To je podle mě napůl ano.",
  ],
  3: [
    "Trenére, {name} je hotovej, chce k nám! Pošlete nabídku, než si to rozmyslí.",
    "{name} by k nám šel hned, stačí poslat nabídku.",
    "Trenére, nestihl jsem ani dopít. {name} chce k nám, teď je to na vás.",
    "{name} už si vybírá číslo dresu. Pošlete tu nabídku, trenére.",
  ],
};

/** POST /teams/:teamId/acquaintances/:playerId/invite — můj hráč vezme známého na pivo. */
export async function inviteForBeer(
  env: Bindings, actorTeamId: string, playerId: string, now: Date = new Date(),
): Promise<TransferActionResult<{ conversationId: string | null; level: number | null }>> {
  const db = env.DB;
  const club = await resolveClubTeamId(db, actorTeamId);
  if (!club) return { ok: false, status: 404, error: "Klub nenalezen" };
  const tie = (await loadTies(db, club, playerId))[0];
  if (!tie) return { ok: false, status: 404, error: "Tohohle hráče nikdo z tvého kádru nezná" };
  const left = retryDays(await lastCourting(db, club, playerId), now);
  if (left !== null) return { ok: false, status: 429, error: `Na pivu s ním byli nedávno. Znovu za ${left} ${left === 1 ? "den" : left < 5 ? "dny" : "dní"}.`, retryInDays: left };

  const team = await db.prepare("SELECT budget, game_date FROM teams WHERE id = ?").bind(club).first<{ budget: number; game_date: string | null }>();
  if (!team || team.budget < COURTING_COST) return { ok: false, status: 400, error: `Na pivo potřebuješ ${COURTING_COST} Kč.` };
  const { spendCredit, returnCredit } = await import("../messaging/phone-credit");
  if (!(await spendCredit(db, club))) return { ok: false, status: 400, error: "Došel kredit na telefonu, SMS se dobije zítra." };
  const name = `${tie.first_name} ${tie.last_name}`;
  try {
    const { recordTransaction } = await import("../season/finance-processor");
    await recordTransaction(db, club, "manager_social", -COURTING_COST, `Pivo: ${name} (${tie.club_name})`, team.game_date ?? now.toISOString());
  } catch (e) {
    await returnCredit(db, club, 3).catch((err) => logger.warn({ module: M }, "vrácení kreditu", err));
    logger.warn({ module: M }, `platba za pivo ${club}`, e);
    return { ok: false, status: 400, error: "Na pivo teď nejsou peníze." };
  }

  const id = crypto.randomUUID();
  const leaked = stableUnit(`courting-leak|${id}`) < COURTING_LEAK_CHANCE;
  await db.prepare(
    "INSERT INTO player_courting (id, team_id, player_id, via_player_id, boost_until, leaked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, club, playerId, tie.mate_id, new Date(now.getTime() + COURTING_DAYS * DAY_MS).toISOString(), leaked ? 1 : 0, now.toISOString()).run();

  // Jak ho to láká k nám teď (už s pivem): stejný výpočet jako u nabídky za tržní cenu.
  const player = await db.prepare("SELECT overall_rating, age, position FROM players WHERE id = ?").bind(playerId)
    .first<{ overall_rating: number; age: number; position: string }>();
  const { computeInterestForOffer } = await import("./player-interest");
  const interest = player
    ? await computeInterestForOffer(db, playerId, { fromTeamId: club, offerAmount: marketValue(player.overall_rating, player.age, player.position), swapCount: 0 })
      .catch((e) => { logger.warn({ module: M }, `zájem ${playerId}`, e); return null; })
    : null;
  const level = interest?.level ?? 1;

  let conversationId: string | null = null;
  try {
    const { sendEventSms } = await import("../messaging/event-sms");
    const sent = await sendEventSms(db, env, {
      clubTeamId: club,
      player: { id: tie.mate_id, firstName: tie.mate_first, lastName: tie.mate_last, nickname: tie.mate_nickname, avatar: tie.mate_avatar },
      instruction: [
        `Trenér tě poslal, abys vzal svého známého (${TIE_WORDS[tie.type] ?? "známý"}) ${name} z klubu ${tie.club_name} na pivo a přemluvil ho, ať přestoupí k vám. Byli jste spolu na pivu.`,
        LEVEL_TEXT[level],
        "Napiš trenérovi přímo, jak to dopadlo. Částky ani nabídky si nevymýšlej, žádná nabídka zatím není.",
      ].join(" "),
      fallback: (FALLBACK[level] ?? FALLBACK[1]).map((t) => t.replaceAll("{name}", tie.first_name)),
      seed: `courting|${id}`,
      scenarioId: "courting_report",
      metadata: { courtingId: id, playerId, level },
    });
    conversationId = sent.convId;
  } catch (e) {
    logger.error({ module: M }, `zpráva o pivu s ${playerId}`, e);
  }

  if (leaked && tie.club_user !== "ai") {
    const buyer = await db.prepare("SELECT name FROM teams WHERE id = ?").bind(club).first<{ name: string }>()
      .catch((e) => { logger.warn({ module: M }, "jméno klubu", e); return null; });
    const { smsToClub } = await import("../services/transfer-actions");
    await smsToClub(db, tie.club_id,
      `🍺 Prý byl ${name} na pivu s klukama z ${buyer?.name ?? "jiného klubu"} a platili mu. Asi ho lanaří.`,
      "SMS o lanaření na pivu");
  }
  logger.info({ module: M }, `pivo: klub ${club} přes ${tie.mate_id} pro ${playerId}, zájem ${level}, doslechne se ${leaked}`);
  return { ok: true, conversationId, level };
}
