/**
 * Hospoda U Pralesa — generator denních hospodských session.
 * Spouští se z daily-tick (idempotentní per team_id + game_date).
 *
 * Pravidla viz IDEAS.md #1. Fáze 1: attendees + 5% cross-team visit + 3 typy incidentů.
 */

import { logConditionStmt } from "../lib/condition-log";
import { TYPY_PRIBEHU } from "../incidents/hospoda";
import { udalostiHospody, zapisHospody } from "../incidents/hospoda-db";
import { ROZVOD_HOSPODA_NASOBEK } from "../incidents/nastaveni";
import { disciplinePubExcessMul } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { currentSeasonSql } from "../lib/season";
import { coachRelationStmts } from "../lib/coach-relation";
import { loadPubSightings, takePubSighting } from "../scouting/scout-sightings";
import { resolveWeatherForDate } from "./season-weather";
import {
  AUTOMAT_WIN_LINES, BAD_FOOD_LINES, BAR_CHAMPION_POOL, CAT_LINES, COACH_JOINS_LINES, COACH_LED_ALL_LINES, COACH_LED_ONE_LINES,
  COACH_LOST_BET_LINES, COACH_NAPS_LINES, COACH_PRAISE_LINES, COACH_SCOLD_LINES, COACH_TACTICS_LINES, CROSS_BROTHERHOOD_LINES,
  CROSS_FIGHT_LINES, CROSS_PROVOCATION_LINES, DAILY_SPECIALS_POOL, DRINK_RECORD_LINES, DRUNK_FIGHT_LINES, FIREFIGHTERS_POOL,
  FREE_ROUND_POOL, FRIENDLY_REUNION_POOL, HANGOVER_OTHERS_LINES, HUNTERS_POOL, JACKPOT_LINES, LOST_TOURIST_POOL, MUSHROOM_BRAG_POOL,
  NOBODY_LINES, OFFICIAL_SCANDAL_LINES, OFFICIAL_VISIT_LINES, PIG_SLAUGHTER_POOL, PRIEST_LINES, PUB_ACCIDENT_LINES,
  SOLO_LINES, STORM_BLACKOUT_POOL, STORY_POOL, TAB_LINES, VILLAGE_FAIR_POOL, VILLAGE_HERO_POOL, WIFE_CALL_LINES,
  pubLines, type PubDay,
} from "./pub-texts";

export interface PubAttendee {
  playerId: string;
  firstName: string;
  lastName: string;
  alcohol: number;
  teamId: string;
  isVisitor: boolean;
  fromTeamName?: string;
  avatar?: Record<string, unknown>;
  isCoach?: boolean;
}

export interface PubEffect {
  playerId: string;
  type: "condition" | "injury" | "morale" | "hangover" | "vztah";
  delta?: number; // pro condition/morale
  injuryDays?: number; // pro injury
  label: string; // pro UI: "−12 kondice", "Lehké zranění (2 d)", "+3 morálka", "Ranní kocovina"
  /** Volitelný description pro injuries — defaultně "Zranění z hospodské bitky". */
  injuryDescription?: string;
  /** Volitelný subtype injury (např. "zazivaci_potize") — defaultně "obecne". */
  injuryType?: string;
}

export interface PubIncident {
  type: string; // "drink_record" | "story" | "automat_win" | "cross_team_fight" | "cross_team_brotherhood" | "cross_team_provocation" | "lone_drinker"
  playerIds: string[];
  text: string;
  effects: PubEffect[];
  /** Příhoda o incidentu v klubu (spec incidentů, Část 9). Deník podle něj ukáže odkaz. */
  incidentId?: string;
}

interface DbPlayer {
  id: string;
  team_id: string;
  first_name: string;
  last_name: string;
  alcohol: number;
  patriotism: number;
  temper: number;
  condition: number;
  injured: boolean;
  suspended: boolean;
  recent_pub_days: number; // počet dní co byl v hospodě v posledních 3 dnech
}

interface DbTeam {
  id: string;
  name: string;
  user_id: string;
  league_id: string | null;
  last_match_result: "win" | "loss" | "draw" | null;
  next_match_in_days: number | null;
}

const DAY_WEEKDAY_MOD: Record<number, number> = {
  0: 0.8,  // Ne
  1: 0.6,  // Po
  2: 1.0,  // Út
  3: 1.0,  // St
  4: 1.0,  // Čt
  5: 1.5,  // Pá
  6: 1.5,  // So
};

function attendanceProb(p: DbPlayer, ctx: {
  dayOfWeek: number;
  lastMatchResult: "win" | "loss" | "draw" | null;
  daysToNextMatch: number | null;
  buddiesAlreadyIn: number;
  rivalsAlreadyIn: number;
  /** Hráč se rozvádí (spec incidentů 4c): doma ho nic nedrží. */
  poRozvodu?: boolean;
}): number {
  if (p.injured || p.suspended) return 0;
  let prob = (p.alcohol / 100) * 0.4;

  prob *= DAY_WEEKDAY_MOD[ctx.dayOfWeek] ?? 1.0;
  if (ctx.buddiesAlreadyIn > 0) prob *= 1.5;
  if (ctx.rivalsAlreadyIn > 0) prob *= 0.7;
  if (ctx.lastMatchResult === "win") prob *= 1.8;  // velká oslava
  if (ctx.lastMatchResult === "loss") prob *= 1.4; // smutný flám
  if (ctx.daysToNextMatch !== null && ctx.daysToNextMatch <= 1) prob *= 0.5;
  if (p.condition < 30) prob *= 0.3;
  if (p.recent_pub_days >= 2) prob *= 0.4; // cooldown — manželka
  if (ctx.poRozvodu) prob *= ROZVOD_HOSPODA_NASOBEK;

  return Math.min(0.85, prob);
}

function poleZJson<T>(raw: string | null | undefined, co: string): T[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch (e) {
    logger.warn({ module: "pub" }, `nečitelný JSON (${co})`, e);
    return [];
  }
}

/**
 * Příhody o incidentech a o cizím skautovi z dnešní session. Návštěva s trenérem je převezme beze změny:
 * stopy a SMS se už zapsaly a dopady proběhly, znovu se nesmí (spec incidentů 9). O skautovi se mluví jen jednou.
 */
export function zachovanePribehy(raw: string | undefined): PubIncident[] {
  return poleZJson<PubIncident>(raw, "dnešní příhody")
    .filter((i) => i?.type === "scout" || (typeof i?.incidentId === "string" && (TYPY_PRIBEHU as readonly string[]).includes(i.type)));
}

/**
 * Přidá příhody a jejich účastníky do dnešní session a provede dopady.
 * Jen pro admin ověření incidentů v hospodě na testingu (`POST /api/admin/incidents/hospoda`).
 */
export async function dopisDoHospody(
  db: D1Database, teamId: string, gameDate: string, attendees: PubAttendee[], incidents: PubIncident[],
): Promise<void> {
  const dnesni = await db.prepare("SELECT attendees, incidents FROM pub_sessions WHERE team_id = ? AND game_date = ?")
    .bind(teamId, gameDate).first<{ attendees: string; incidents: string }>()
    .catch((e) => { logger.warn({ module: "pub" }, "dnešní session pro admin příhody", e); return null; });
  if (dnesni) {
    const sedi = poleZJson<PubAttendee>(dnesni.attendees, "návštěvníci");
    const uzSedi = new Set(sedi.map((a) => a.playerId));
    await db.prepare("UPDATE pub_sessions SET attendees = ?, incidents = ? WHERE team_id = ? AND game_date = ?")
      .bind(
        JSON.stringify([...sedi, ...attendees.filter((a) => !uzSedi.has(a.playerId))]),
        JSON.stringify([...poleZJson<PubIncident>(dnesni.incidents, "příhody"), ...incidents]),
        teamId, gameDate,
      ).run()
      .catch((e) => logger.warn({ module: "pub" }, "doplnění dnešní session", e));
  } else {
    await db.prepare("INSERT INTO pub_sessions (team_id, game_date, attendees, incidents, daily_special) VALUES (?, ?, ?, ?, NULL)")
      .bind(teamId, gameDate, JSON.stringify(attendees), JSON.stringify(incidents)).run()
      .catch((e) => logger.warn({ module: "pub" }, "session pro admin příhody", e));
  }
  const stmts = await applyIncidentEffects(db, incidents);
  if (stmts.length > 0) await db.batch(stmts).catch((e) => logger.warn({ module: "pub" }, "dopady admin příhod", e));
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

/**
 * @param hangoverMod 0–0.45 podle kávovaru v kabině — snižuje šanci na ranní kocovinu.
 * @param excessMul disciplína trenéra (0,6–1,2): násobí rvačky a kocoviny. 1 = neutrální.
 */
function generateIncidents(attendees: PubAttendee[], rivalsMap: Map<string, Set<string>>, _buddiesMap: Map<string, Set<string>>, coachName: string, day: PubDay, hangoverMod: number = 0, excessMul: number = 1): PubIncident[] {
  const incidents: PubIncident[] = [];
  const withVisitor = (lines: Parameters<typeof pubLines>[0], local: PubAttendee, visitor: PubAttendee) =>
    pickRandom(pubLines(lines, day))
      .replaceAll("{local}", fullName(local)).replaceAll("{visitor}", fullName(visitor)).replaceAll("{club}", visitor.fromTeamName ?? "host");

  if (attendees.length === 0) {
    return [{ type: "nobody", playerIds: [], text: pickRandom(pubLines(NOBODY_LINES, day)), effects: [] }];
  }

  if (attendees.length === 1) {
    const p = attendees[0];
    return [{ type: "lone_drinker", playerIds: [p.playerId], text: pickRandom(pubLines(SOLO_LINES, day)).replaceAll("{name}", fullName(p)), effects: [] }];
  }

  const visitors = attendees.filter((a) => a.isVisitor);
  const locals = attendees.filter((a) => !a.isVisitor);

  // ── Cross-team interactions (přednost) ──
  if (visitors.length > 0 && locals.length > 0) {
    for (const v of visitors) {
      const localRival = locals.find((l) => rivalsMap.get(l.playerId)?.has(v.playerId) || rivalsMap.get(v.playerId)?.has(l.playerId));
      const partner = localRival ?? pickRandom(locals);
      const fightProb = (localRival ? 0.30 : 0.12) * excessMul;
      const roll = Math.random();

      if (roll < fightProb) {
        // Pro každého fightera: 50/50 zranění 1-3 dny | -12 condition
        const fightEffects: PubEffect[] = [];
        for (const fighter of [partner, v]) {
          if (Math.random() < 0.5) {
            const days = 1 + Math.floor(Math.random() * 3);
            fightEffects.push({ playerId: fighter.playerId, type: "injury", injuryDays: days, label: `Lehké zranění (${days} ${days === 1 ? "den" : days < 5 ? "dny" : "dní"})` });
          } else {
            fightEffects.push({ playerId: fighter.playerId, type: "condition", delta: -12, label: "−12 kondice (modřiny)" });
          }
        }
        incidents.push({
          type: "cross_team_fight",
          playerIds: [partner.playerId, v.playerId],
          text: withVisitor(CROSS_FIGHT_LINES, partner, v),
          effects: fightEffects,
        });
      } else if (roll < fightProb + 0.20) {
        incidents.push({
          type: "cross_team_brotherhood",
          playerIds: [partner.playerId, v.playerId],
          text: withVisitor(CROSS_BROTHERHOOD_LINES, partner, v),
          effects: [
            { playerId: partner.playerId, type: "morale", delta: 2, label: "+2 morálka" },
          ],
        });
      } else if (roll < fightProb + 0.20 + 0.25) {
        incidents.push({
          type: "cross_team_provocation",
          playerIds: [partner.playerId, v.playerId],
          text: withVisitor(CROSS_PROVOCATION_LINES, partner, v),
          effects: [
            { playerId: partner.playerId, type: "morale", delta: 3, label: "+3 morálka (motivace)" },
          ],
        });
      }
    }
  }

  // ── Local incidents ──
  // Ranní kocovina — per attendee s alcohol≥50, prob 10–30% dle alcohol škály.
  // Sjednocuje "drink record" mechaniku: kdo pije moc → ráno bude těžko.
  const hangoverVictims: PubAttendee[] = [];
  for (const a of locals) {
    if (a.alcohol < 50) continue;
    // Kávovar v kabině ubere až 45 % — ráno se to s kafem prostě dá.
    const prob = (0.10 + ((a.alcohol - 50) / 50) * 0.20) * (1 - hangoverMod) * excessMul; // alcohol 50→10%, 75→20%, 100→30%
    if (Math.random() < prob) hangoverVictims.push(a);
  }

  // Top opilec dostane "vypil rekord" flavour text (zachová lore)
  const topDrinker = hangoverVictims.sort((a, b) => b.alcohol - a.alcohol)[0];
  if (topDrinker) {
    const beers = 14 + Math.floor(Math.random() * 14); // 14-27 piv (vesnicky pivar)
    incidents.push({
      type: "drink_record",
      playerIds: [topDrinker.playerId],
      text: pickRandom(pubLines(DRINK_RECORD_LINES, day)).replaceAll("{name}", fullName(topDrinker)).replaceAll("{beers}", String(beers)),
      effects: [{ playerId: topDrinker.playerId, type: "hangover", label: "Ranní kocovina (−15 kondice)" }],
    });
  }

  // Ostatní opilci — souhrnný incident (méně textu)
  const others = hangoverVictims.slice(1);
  if (others.length > 0) {
    const names = others.map((o) => o.lastName).join(", ");
    incidents.push({
      type: "drink_record",
      playerIds: others.map((o) => o.playerId),
      text: pickRandom(pubLines(HANGOVER_OTHERS_LINES, day)).replaceAll("{names}", names).replaceAll("{i}", others.length === 1 ? "" : "i"),
      effects: others.map((o) => ({ playerId: o.playerId, type: "hangover" as const, label: "Ranní kocovina (−15 kondice)" })),
    });
  }

  if (Math.random() < 0.15) {
    const lucky = pickRandom(locals);
    const win = [200, 300, 500, 700, 1000][Math.floor(Math.random() * 5)];
    incidents.push({
      type: "automat_win",
      playerIds: [lucky.playerId],
      text: pickRandom(pubLines(AUTOMAT_WIN_LINES, day)).replaceAll("{name}", fullName(lucky)).replaceAll("{win}", String(win)),
      effects: [{ playerId: lucky.playerId, type: "morale", delta: 2, label: "+2 morálka" }],
    });
  }

  if (Math.random() < 0.5) {
    const teller = pickRandom(locals);
    incidents.push({
      type: "story",
      playerIds: [teller.playerId],
      text: pickRandom(pubLines(STORY_POOL, day)).replaceAll("{name}", fullName(teller)),
      effects: [],
    });
  }

  // ── Hospodská kočka — 5% prob ──
  if (Math.random() < 0.05) {
    const target = pickRandom(locals);
    incidents.push({
      type: "cat",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(CAT_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: [],
    });
  }

  // ── Pan farář Antonín — 5% prob, +1 morale všem attendees ──
  if (Math.random() < 0.05) {
    const target = pickRandom(locals);
    incidents.push({
      type: "priest",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(PRIEST_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 1, label: "+1 morálka" })),
    });
  }

  // ── Manželka volá — 8% prob na hráče s alcohol≥50 (proxy pro "ten, koho doma řeší") ──
  const wifeTargets = locals.filter((a) => a.alcohol >= 50);
  if (wifeTargets.length > 0 && Math.random() < 0.08) {
    const target = pickRandom(wifeTargets);
    incidents.push({
      type: "wife_call",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(WIFE_CALL_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: [{ playerId: target.playerId, type: "morale", delta: -2, label: "−2 morálka" }],
    });
  }

  // ── Zkažený guláš / kuchyňské hrůzy — 4% prob, 1 den mimo (zažívací potíže) ──
  if (locals.length > 0 && Math.random() < 0.04) {
    const target = pickRandom(locals);
    incidents.push({
      type: "bad_food",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(BAD_FOOD_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: [{
        playerId: target.playerId,
        type: "injury",
        injuryDays: 1,
        injuryType: "zazivaci_potize",
        injuryDescription: "Zažívací potíže z hospody",
        label: "Zažívací potíže (1 den mimo)",
      }],
    });
  }

  // ── Drobné hospodské nehody (uklouznutí, šipky, schody) — 4% prob, 1 den mimo ──
  if (locals.length > 0 && Math.random() < 0.04) {
    const target = pickRandom(locals);
    incidents.push({
      type: "pub_accident",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(PUB_ACCIDENT_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: [{
        playerId: target.playerId,
        type: "injury",
        injuryDays: 1,
        injuryType: "drobne",
        injuryDescription: "Úraz v hospodě",
        label: "Drobný úraz (1 den mimo)",
      }],
    });
  }

  // ── Vnitřní rvačka mezi opilými spoluhráči — 5% prob pokud sou aspoň 2 lokálové
  //    s temper-proxy (alcohol≥45) — oba dostanou 1 den injury + morálka -2 ──
  const fightCandidates = locals.filter((a) => a.alcohol >= 45);
  if (fightCandidates.length >= 2 && Math.random() < 0.05 * excessMul) {
    const f1 = pickRandom(fightCandidates);
    const f2 = pickRandom(fightCandidates.filter((a) => a.playerId !== f1.playerId));
    if (f2) {
      const tpl = pickRandom(pubLines(DRUNK_FIGHT_LINES, day))
        .replaceAll("{name1}", fullName(f1))
        .replaceAll("{name2}", fullName(f2));
      incidents.push({
        type: "drunk_fight",
        playerIds: [f1.playerId, f2.playerId],
        text: tpl,
        effects: [
          { playerId: f1.playerId, type: "injury", injuryDays: 1, injuryType: "drobne", injuryDescription: "Modřiny po hospodské rvačce", label: "Modřiny (1 den mimo)" },
          { playerId: f2.playerId, type: "injury", injuryDays: 1, injuryType: "drobne", injuryDescription: "Modřiny po hospodské rvačce", label: "Modřiny (1 den mimo)" },
          { playerId: f1.playerId, type: "morale", delta: -2, label: "−2 morálka" },
          { playerId: f2.playerId, type: "morale", delta: -2, label: "−2 morálka" },
        ],
      });
    }
  }

  // ── Dluh na účtu — 3% narativní incident (bez efektu) ──
  if (locals.length > 0 && Math.random() < 0.03) {
    const target = pickRandom(locals);
    incidents.push({
      type: "tab",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(TAB_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: [],
    });
  }

  // ── POZITIVNÍ ──

  // ── Jackpot — 2% prob, +5 morálka jednomu hráči ──
  if (locals.length > 0 && Math.random() < 0.02) {
    const target = pickRandom(locals);
    incidents.push({
      type: "jackpot",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(JACKPOT_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: [{ playerId: target.playerId, type: "morale", delta: 5, label: "+5 morálka" }],
    });
  }

  // ── Někdo platí rundu — 4% prob, +1 morálka pro VŠECHNY lokály ──
  if (locals.length > 0 && Math.random() < 0.04) {
    incidents.push({
      type: "free_round",
      playerIds: locals.map((a) => a.playerId),
      text: pickRandom(pubLines(FREE_ROUND_POOL, day)),
      effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 1, label: "+1 morálka" })),
    });
  }

  // ── Vítěz baru (šipky / kvíz / fotbálek / karaoke) — 4% prob, +3 morálka ──
  if (locals.length > 0 && Math.random() < 0.04) {
    const target = pickRandom(locals);
    incidents.push({
      type: "bar_champion",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(BAR_CHAMPION_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: [{ playerId: target.playerId, type: "morale", delta: 3, label: "+3 morálka" }],
    });
  }

  // ── Vesnický hrdina — 3% prob, +3 morálka jednomu hráči ──
  if (locals.length > 0 && Math.random() < 0.03) {
    const target = pickRandom(locals);
    incidents.push({
      type: "village_hero",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(VILLAGE_HERO_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: [{ playerId: target.playerId, type: "morale", delta: 3, label: "+3 morálka" }],
    });
  }

  // ── Šťastné setkání — 4% prob, +2 morálka jednomu hráči ──
  if (locals.length > 0 && Math.random() < 0.04) {
    const target = pickRandom(locals);
    incidents.push({
      type: "friendly_reunion",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(FRIENDLY_REUNION_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: [{ playerId: target.playerId, type: "morale", delta: 2, label: "+2 morálka" }],
    });
  }

  // ── Myslivecký spolek — 3% prob, +2 morálka VŠEM lokálům ──
  if (locals.length > 0 && pubLines(HUNTERS_POOL, day).length > 0 && Math.random() < 0.03) {
    const target = pickRandom(locals);
    incidents.push({
      type: "hunters",
      playerIds: locals.map((a) => a.playerId),
      text: pickRandom(pubLines(HUNTERS_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 2, label: "+2 morálka" })),
    });
  }

  // ── Zabíjačka — 2% prob, +3 morálka VŠEM lokálům + 10% sub-roll na zažívačku targetu ──
  if (locals.length > 0 && pubLines(PIG_SLAUGHTER_POOL, day).length > 0 && Math.random() < 0.02) {
    const target = pickRandom(locals);
    const effects: PubEffect[] = locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 3, label: "+3 morálka" }));
    if (Math.random() < 0.10) {
      effects.push({
        playerId: target.playerId,
        type: "injury",
        injuryDays: 1,
        injuryType: "zazivaci_potize",
        injuryDescription: "Přejedl se na zabíjačce",
        label: "Zažívací potíže (1 den mimo)",
      });
    }
    incidents.push({
      type: "pig_slaughter",
      playerIds: locals.map((a) => a.playerId),
      text: pickRandom(pubLines(PIG_SLAUGHTER_POOL, day)).replaceAll("{name}", fullName(target)),
      effects,
    });
  }

  // ── Zabloudilý turista — 3% prob, narativ ──
  if (locals.length > 0 && Math.random() < 0.03) {
    const target = pickRandom(locals);
    incidents.push({
      type: "lost_tourist",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(LOST_TOURIST_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: [],
    });
  }

  // ── Dobrovolní hasiči — 3% prob, +2 morálka VŠEM lokálům ──
  if (locals.length > 0 && pubLines(FIREFIGHTERS_POOL, day).length > 0 && Math.random() < 0.03) {
    const target = pickRandom(locals);
    incidents.push({
      type: "firefighters",
      playerIds: locals.map((a) => a.playerId),
      text: pickRandom(pubLines(FIREFIGHTERS_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 2, label: "+2 morálka" })),
    });
  }

  // ── Pouť / Slavnosti Zlaté stezky — 3% prob, +2 morálka VŠEM lokálům ──
  if (locals.length > 0 && pubLines(VILLAGE_FAIR_POOL, day).length > 0 && Math.random() < 0.03) {
    const target = pickRandom(locals);
    incidents.push({
      type: "village_fair",
      playerIds: locals.map((a) => a.playerId),
      text: pickRandom(pubLines(VILLAGE_FAIR_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 2, label: "+2 morálka" })),
    });
  }

  // ── Šumavská vichřice / blackout — 2% prob, narativ ──
  if (locals.length > 0 && pubLines(STORM_BLACKOUT_POOL, day).length > 0 && Math.random() < 0.02) {
    const target = pickRandom(locals);
    incidents.push({
      type: "storm_blackout",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(STORM_BLACKOUT_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: [],
    });
  }

  // ── Houbaři — 2% prob, narativ ──
  if (locals.length > 0 && Math.random() < 0.02) {
    const target = pickRandom(locals);
    incidents.push({
      type: "mushroom_brag",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(MUSHROOM_BRAG_POOL, day)).replaceAll("{name}", fullName(target)),
      effects: [],
    });
  }

  // ── Starosta / zastupitel zaskočil — 4% prob, +1 morálka VŠEM lokálům ──
  if (locals.length > 0 && Math.random() < 0.04) {
    const target = pickRandom(locals);
    incidents.push({
      type: "official_visit",
      playerIds: locals.map((a) => a.playerId),
      text: pickRandom(pubLines(OFFICIAL_VISIT_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 1, label: "+1 morálka" })),
    });
  }

  // ── Politický trapas — 2% prob, narativ (bez efektu) ──
  if (locals.length > 0 && Math.random() < 0.02) {
    const target = pickRandom(locals);
    incidents.push({
      type: "official_scandal",
      playerIds: [target.playerId],
      text: pickRandom(pubLines(OFFICIAL_SCANDAL_LINES, day)).replaceAll("{name}", fullName(target)),
      effects: [],
    });
  }

  // ── TRENÉR ZASKOČIL DO HOSPODY — 20% nocí, max 1 coach event za noc ──
  if (locals.length > 0 && Math.random() < 0.20) {
    // Pick which kind of coach event happens (vážené pravděpodobnosti)
    const roll = Math.random();
    if (roll < 0.18) {
      // Trenér se přidá k týmu — +1 morálka VŠEM
      incidents.push({
        type: "coach_joins",
        playerIds: locals.map((a) => a.playerId),
        text: pickRandom(pubLines(COACH_JOINS_LINES, day)).replace(/Trenér/g, coachName),
        effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 1, label: "+1 morálka" })),
      });
    } else if (roll < 0.36) {
      // Trenér pochválí hráče — +3 morálka tomu hráči
      const target = pickRandom(locals);
      incidents.push({
        type: "coach_praise",
        playerIds: [target.playerId],
        text: pickRandom(pubLines(COACH_PRAISE_LINES, day)).replaceAll("{name}", fullName(target)).replace(/Trenér/g, coachName),
        effects: [{ playerId: target.playerId, type: "morale", delta: 3, label: "+3 morálka" }],
      });
    } else if (roll < 0.54) {
      // Trenér vynadá hráči s alcohol≥50 (pokud takový je) — −2 morálka
      const scoldTargets = locals.filter((a) => a.alcohol >= 50);
      if (scoldTargets.length > 0) {
        const target = pickRandom(scoldTargets);
        incidents.push({
          type: "coach_scold",
          playerIds: [target.playerId],
          text: pickRandom(pubLines(COACH_SCOLD_LINES, day)).replaceAll("{name}", fullName(target)).replace(/Trenér/g, coachName),
          effects: [{ playerId: target.playerId, type: "morale", delta: -2, label: "−2 morálka" }],
        });
      } else {
        // Fallback: tactics narativ
        const target = pickRandom(locals);
        incidents.push({
          type: "coach_tactics",
          playerIds: [target.playerId],
          text: pickRandom(pubLines(COACH_TACTICS_LINES, day)).replaceAll("{name}", fullName(target)).replace(/Trenér/g, coachName),
          effects: [],
        });
      }
    } else if (roll < 0.70) {
      // Trenér nakreslí taktiku — narativ, bez efektu
      const target = pickRandom(locals);
      incidents.push({
        type: "coach_tactics",
        playerIds: [target.playerId],
        text: pickRandom(pubLines(COACH_TACTICS_LINES, day)).replaceAll("{name}", fullName(target)).replace(/Trenér/g, coachName),
        effects: [],
      });
    } else if (roll < 0.85) {
      // Trenér prohrál sázku — +2 morálka VŠEM
      incidents.push({
        type: "coach_lost_bet",
        playerIds: locals.map((a) => a.playerId),
        text: pickRandom(pubLines(COACH_LOST_BET_LINES, day)).replace(/Trenér/g, coachName),
        effects: locals.map((a) => ({ playerId: a.playerId, type: "morale" as const, delta: 2, label: "+2 morálka" })),
      });
    } else {
      // Trenér chrápe — narativ
      incidents.push({
        type: "coach_naps",
        playerIds: [],
        text: pickRandom(pubLines(COACH_NAPS_LINES, day)).replace(/Trenér/g, coachName),
        effects: [],
      });
    }
  }

  return incidents;
}

/**
 * Aplikuje effects pub incidentů (kondice, morale, zranění, condition_log).
 * Single source of truth: incident.effects[]. Generator je vyrobil, applier jen aplikuje.
 */
export async function applyIncidentEffects(
  db: D1Database,
  incidents: PubIncident[],
): Promise<D1PreparedStatement[]> {
  const stmts: D1PreparedStatement[] = [];

  // Sběr unique player IDs napříč všemi effects pro 1 read condition+team
  const affectedIds = new Set<string>();
  for (const inc of incidents) for (const ef of inc.effects) affectedIds.add(ef.playerId);
  if (affectedIds.size === 0) return stmts;

  const placeholders = [...affectedIds].map(() => "?").join(",");
  const rows = await db.prepare(
    `SELECT id, team_id,
       json_extract(life_context, '$.condition') as cond,
       json_extract(life_context, '$.morale') as morale
     FROM players WHERE id IN (${placeholders})`,
  ).bind(...[...affectedIds]).all<{ id: string; team_id: string; cond: number; morale: number }>()
    .catch((e) => { logger.warn({ module: "pub" }, "load player state for incidents", e); return { results: [] }; });
  const stateMap = new Map(rows.results.map((r) => [r.id, { teamId: r.team_id, cond: r.cond ?? 100, morale: r.morale ?? 50 }]));

  for (const inc of incidents) {
    for (const ef of inc.effects) {
      const cur = stateMap.get(ef.playerId);
      if (!cur) continue;

      if (ef.type === "condition" && ef.delta != null) {
        const newCond = Math.max(15, Math.min(100, cur.cond + ef.delta));
        if (newCond === cur.cond) continue;
        stmts.push(db.prepare(
          `UPDATE players SET life_context = json_set(life_context, '$.condition', ?) WHERE id = ?`,
        ).bind(newCond, ef.playerId));
        stmts.push(logConditionStmt(db, ef.playerId, cur.teamId, cur.cond, newCond, "pub", inc.text.slice(0, 100)));
        cur.cond = newCond;
      } else if (ef.type === "morale" && ef.delta != null) {
        const newMorale = Math.max(0, Math.min(100, cur.morale + ef.delta));
        if (newMorale === cur.morale) continue;
        stmts.push(db.prepare(
          `UPDATE players SET life_context = json_set(life_context, '$.morale', ?) WHERE id = ?`,
        ).bind(newMorale, ef.playerId));
        cur.morale = newMorale;
      } else if (ef.type === "hangover") {
        // Ranní kocovina: -15 condition + life_context.hangover=1 (vyčistí daily-tick).
        // V condition_logu se zaloguje jako source='hangover' (separátní od jiných pub effects).
        const newCond = Math.max(15, cur.cond - 15);
        stmts.push(db.prepare(
          `UPDATE players SET life_context = json_set(life_context, '$.condition', ?, '$.hangover', 1) WHERE id = ?`,
        ).bind(newCond, ef.playerId));
        stmts.push(logConditionStmt(db, ef.playerId, cur.teamId, cur.cond, newCond, "hangover", "Ranní kocovina po hospodě"));
        cur.cond = newCond;
      } else if (ef.type === "injury" && ef.injuryDays != null) {
        const injType = ef.injuryType ?? "obecne";
        const injDesc = ef.injuryDescription ?? "Zranění z hospodské bitky";
        stmts.push(db.prepare(
          `INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES (?, ?, ?, ?, ?, 'lehke', ?, ?)`,
        ).bind(crypto.randomUUID(), ef.playerId, cur.teamId, injType, injDesc, ef.injuryDays, ef.injuryDays));
        // Plus mírný condition drop
        const newCond = Math.max(20, cur.cond - 8);
        stmts.push(db.prepare(
          `UPDATE players SET life_context = json_set(life_context, '$.condition', ?) WHERE id = ?`,
        ).bind(newCond, ef.playerId));
        stmts.push(logConditionStmt(db, ef.playerId, cur.teamId, cur.cond, newCond, "pub", `${injDesc} (${ef.injuryDays} d)`));
        cur.cond = newCond;
      } else if (ef.type === "vztah" && ef.delta != null) {
        stmts.push(...coachRelationStmts(db, {
          playerId: ef.playerId,
          delta: ef.delta,
          source: "pub",
          description: `V hospodě: ${inc.text}`,
        }));
      }
    }
  }

  return stmts;
}

/**
 * Coach-led pub session — trenér aktivně rozhodne "Pojedeme na jedno".
 * Volá se z `POST /api/teams/:id/pub-visit`.
 * Vytvoří pub_session pro dnešek (idempotentně přepíše emergent), aplikuje effects.
 *
 * Pro choice="all": všichni active+healthy, +8 morale + −15 cond, vyšší prob hangoveru
 * Pro choice="one": hráč s nejnižší morale, +3 morale, −5 cond, žádné drama
 * Pro choice="invited": trenér přišel na pozvání z SMS (casual-messages.ts) za partou,
 *   která už v hospodě sedí: kdo pozval a pár pijáků, +5 morale, −8 cond, kocovina jen pijákům
 */
export async function createCoachLedSession(
  db: D1Database,
  teamId: string,
  gameDate: string,
  choice: "all" | "one" | "invited",
  opts: { inviterId?: string } = {},
): Promise<{ ok: true; attendeesCount: number; incidentsCount: number; stories: string[] } | { ok: false; reason: string }> {
  // Načti aktivní non-injured non-suspended hráče
  const players = await db.prepare(
    `SELECT p.id, p.first_name, p.last_name,
       json_extract(p.personality, '$.alcohol') as alcohol,
       json_extract(p.life_context, '$.morale') as morale
     FROM players p
     WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active')
       AND p.id NOT IN (SELECT player_id FROM injuries WHERE days_remaining > 0)
       AND COALESCE(p.suspended_matches, 0) = 0`,
  ).bind(teamId).all<{ id: string; first_name: string; last_name: string; alcohol: number; morale: number }>()
    .catch((e) => { logger.warn({ module: "pub" }, "load players for coach-led", e); return { results: [] }; });

  if (players.results.length === 0) return { ok: false, reason: "Žádní dostupní hráči" };

  const districtRow = await db.prepare(
    "SELECT v.district, t.league_id FROM teams t LEFT JOIN villages v ON t.village_id = v.id WHERE t.id = ?",
  ).bind(teamId).first<{ district: string | null; league_id: string | null }>()
    .catch((e) => { logger.warn({ module: "pub" }, "load district for coach-led", e); return null; });
  const day: PubDay = {
    gameDate, district: districtRow?.district ?? undefined,
    temperature: (await resolveWeatherForDate(db, gameDate))?.temperature,
  };

  const attendees: PubAttendee[] = [];
  const incidents: PubIncident[] = [];

  if (choice === "all") {
    for (const p of players.results) {
      attendees.push({
        playerId: p.id, firstName: p.first_name, lastName: p.last_name,
        alcohol: p.alcohol ?? 30, teamId, isVisitor: false,
      });
    }
    // Marker incident: trenér vzal celý tým
    incidents.push({
      type: "coach_led_visit",
      playerIds: attendees.map((a) => a.playerId),
      text: pickRandom(pubLines(COACH_LED_ALL_LINES, day)),
      effects: attendees.flatMap((a) => [
        { playerId: a.playerId, type: "morale" as const, delta: 8, label: "+8 morálka" },
        { playerId: a.playerId, type: "condition" as const, delta: -15, label: "−15 kondice" },
      ]),
    });
    // Vyšší prob hangoveru — týmový binge. Jeden souhrn, ne řádek na hráče:
    // „dal si víc než ostatní" pod sebou u sedmi lidí si samo odporuje.
    const prebrali: PubAttendee[] = [];
    for (const a of attendees) {
      if (a.alcohol < 50) continue;
      const prob = 0.25 + ((a.alcohol - 50) / 50) * 0.30; // 50→25%, 100→55%
      if (Math.random() < prob) prebrali.push(a);
    }
    if (prebrali.length > 0) {
      const prvni = prebrali[0];
      incidents.push({
        type: "drink_record",
        playerIds: prebrali.map((o) => o.playerId),
        text: prebrali.length === 1
          ? `${prvni.firstName} ${prvni.lastName} to vzal za celou kabinu. Ráno to pozná.`
          : `Přebrali ${prebrali.map((o) => o.lastName).join(", ")}. Ráno bude v kabině ticho.`,
        effects: prebrali.map((o) => ({
          playerId: o.playerId, type: "hangover" as const,
          label: "Ranní kocovina (−15 kondice)",
        })),
      });
    }
  } else if (choice === "invited") {
    // Parta, která trenéra pozvala: kdo psal, a k němu pár lidí, co rádi pijí.
    const inviter = players.results.find((p) => p.id === opts.inviterId);
    if (!inviter) return { ok: false, reason: "Kdo zval, není k dispozici" };
    const buddies = players.results
      .filter((p) => p.id !== inviter.id && (p.alcohol ?? 30) >= 45)
      .sort(() => Math.random() - 0.5)
      .slice(0, 5);
    for (const p of [inviter, ...buddies]) {
      attendees.push({
        playerId: p.id, firstName: p.first_name, lastName: p.last_name,
        alcohol: p.alcohol ?? 30, teamId, isVisitor: false,
      });
    }
    incidents.push({
      type: "coach_invited",
      playerIds: attendees.map((a) => a.playerId),
      // Jméno v prvním pádě jako podmět, šablony neskloňují (reference_generovane_ceske_texty).
      text: `${inviter.first_name} ${inviter.last_name} pozval trenéra za partou do hospody a trenér opravdu dorazil. Zaplatil rundu.`,
      effects: attendees.flatMap((a) => [
        { playerId: a.playerId, type: "morale" as const, delta: 5, label: "+5 morálka" },
        { playerId: a.playerId, type: "condition" as const, delta: -8, label: "−8 kondice" },
      ]),
    });
    const overdid = attendees.filter((a) => a.alcohol >= 60 && Math.random() < 0.2 + ((a.alcohol - 60) / 40) * 0.25);
    if (overdid.length > 0) {
      incidents.push({
        type: "drink_record",
        playerIds: overdid.map((o) => o.playerId),
        text: overdid.length === 1
          ? `${overdid[0].firstName} ${overdid[0].lastName} si s trenérem připíjel až do zavíračky. Ráno to pozná.`
          : `S trenérem vydrželi do zavíračky ${overdid.map((o) => o.lastName).join(", ")}. Ráno bude ticho.`,
        effects: overdid.map((o) => ({
          playerId: o.playerId, type: "hangover" as const,
          label: "Ranní kocovina (−15 kondice)",
        })),
      });
    }
  } else {
    // choice === "one" — vyber hráče s nejnižší morale (cílená motivace)
    const target = [...players.results].sort((a, b) => (a.morale ?? 50) - (b.morale ?? 50))[0];
    attendees.push({
      playerId: target.id, firstName: target.first_name, lastName: target.last_name,
      alcohol: target.alcohol ?? 30, teamId, isVisitor: false,
    });
    incidents.push({
      type: "coach_led_one",
      playerIds: [target.id],
      text: pickRandom(pubLines(COACH_LED_ONE_LINES, day)).replaceAll("{name}", `${target.first_name} ${target.last_name}`),
      effects: [
        { playerId: target.id, type: "morale", delta: 3, label: "+3 morálka" },
        { playerId: target.id, type: "condition", delta: -5, label: "−5 kondice" },
      ],
    });
  }

  // Trenér poslouchá (spec incidentů 9): drby padají s dvojnásobnou šancí. Co dnes o incidentech
  // už zaznělo, zůstane v deníku a nezopakuje se: stopy, SMS i dopady se už zapsaly.
  const dnesni = await db.prepare("SELECT incidents FROM pub_sessions WHERE team_id = ? AND game_date = ?")
    .bind(teamId, gameDate).first<{ incidents: string }>()
    .catch((e) => { logger.warn({ module: "pub" }, "dnešní session před návštěvou s trenérem", e); return null; });
  const zachovane = zachovanePribehy(dnesni?.incidents);
  const hospoda = await udalostiHospody(db, { teamId, leagueId: districtRow?.league_id ?? null, gameDate }, attendees, {
    trener: true, jiste: false, uzZaznelo: new Set(zachovane.map((i) => `${i.type}|${i.incidentId}`)),
  });
  incidents.push(...hospoda.pribehy);

  // Idempotentně: pokud už dnes existuje (emergent), přepiš ji coach-led variantou.
  await db.prepare(
    `DELETE FROM pub_sessions WHERE team_id = ? AND game_date = ?`,
  ).bind(teamId, gameDate).run().catch((e) => logger.warn({ module: "pub" }, "delete existing emergent session", e));

  await db.prepare(
    `INSERT INTO pub_sessions (team_id, game_date, attendees, incidents, daily_special) VALUES (?, ?, ?, ?, ?)`,
  ).bind(teamId, gameDate, JSON.stringify(attendees), JSON.stringify([...incidents, ...zachovane]), pickRandom(pubLines(DAILY_SPECIALS_POOL, day))).run()
    .catch((e) => logger.warn({ module: "pub" }, "insert coach-led session", e));

  // Apply effects
  const effectStmts = await applyIncidentEffects(db, incidents);
  if (effectStmts.length > 0) await db.batch(effectStmts).catch((e) => logger.warn({ module: "pub" }, "apply coach-led effects", e));

  if (hospoda.seasonNumber !== null) {
    await zapisHospody(db, { teamId, leagueId: districtRow?.league_id ?? null, gameDate, seasonNumber: hospoda.seasonNumber }, hospoda.zapisy)
      .catch((e) => logger.warn({ module: "pub" }, "zápis incidentů z návštěvy s trenérem", e));
  }

  return { ok: true, attendeesCount: attendees.length, incidentsCount: incidents.length, stories: incidents.map((i) => i.text).filter(Boolean) };
}

/**
 * Backfill — vygeneruje jednu pub_session pro daný tým pro **včerejšek** (game_date - 1 day).
 * Slouží k tomu, aby noví uživatelé / čerstvý deploy neměli prázdnou hospodu.
 * Idempotentní: skipuje pokud session pro daný den už existuje.
 *
 * Volá se z onboarding flow po vytvoření týmu, plus jako one-shot pro existing teams.
 */
export async function backfillYesterdayPubSession(
  db: D1Database,
  teamId: string,
  todayGameDate: string,
): Promise<{ created: boolean }> {
  // Včerejší game date
  const yesterday = new Date(todayGameDate);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const yesterdayStr = yesterday.toISOString().slice(0, 10);

  // Zaplň jen tento jeden den. Reuse plné generator logiky:
  const all = await generatePubSessionsForAllTeams(db, yesterdayStr);
  return { created: all.sessionsCreated > 0 };
}

export async function generatePubSessionsForAllTeams(db: D1Database, gameDate: string): Promise<{ sessionsCreated: number }> {
  // Načti všechny lidské týmy + AI týmy (visitors můžou být i AI)
  const allTeams = await db.prepare(
    `SELECT t.id, t.name, t.user_id, t.league_id, v.district FROM teams t LEFT JOIN villages v ON t.village_id = v.id`,
  ).all<{ id: string; name: string; user_id: string; league_id: string | null; district: string | null }>()
    .catch((e) => { logger.warn({ module: "pub" }, "load teams", e); return { results: [] }; });

  const humanTeams = allTeams.results.filter((t) => t.user_id !== "ai");
  if (humanTeams.length === 0) return { sessionsCreated: 0 };

  const dayOfWeek = new Date(gameDate).getDay();
  const temperature = (await resolveWeatherForDate(db, gameDate))?.temperature;
  const scoutTalk = await loadPubSightings(db, gameDate)
    .catch((e) => { logger.warn({ module: "pub" }, "skauti do hospody", e); return new Map<string, never[]>(); });
  let created = 0;

  for (const team of humanTeams) {
    const day: PubDay = { gameDate, temperature, district: team.district ?? undefined };
    // Idempotence — skip pokud session pro (team, game_date) už existuje
    const existing = await db.prepare(
      `SELECT id FROM pub_sessions WHERE team_id = ? AND game_date = ?`,
    ).bind(team.id, gameDate).first().catch((e) => { logger.warn({ module: "pub" }, "check pub_session existence", e); return null; });
    if (existing) continue;

    // Načti hráče týmu s alcohol/temper/condition + injury/suspension/recent pub days
    const players = await db.prepare(
      `SELECT
         p.id, p.team_id, p.first_name, p.last_name,
         json_extract(p.personality, '$.alcohol') as alcohol,
         json_extract(p.personality, '$.patriotism') as patriotism,
         json_extract(p.personality, '$.temper') as temper,
         json_extract(p.life_context, '$.condition') as condition,
         CASE WHEN EXISTS(SELECT 1 FROM injuries WHERE player_id = p.id AND days_remaining > 0) THEN 1 ELSE 0 END as injured,
         CASE WHEN p.suspended_matches > 0 THEN 1 ELSE 0 END as suspended,
         (SELECT COUNT(*) FROM pub_sessions ps WHERE ps.team_id = p.team_id AND ps.game_date >= date(?, '-3 days')
            AND ps.attendees LIKE '%' || p.id || '%') as recent_pub_days
       FROM players p
       WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active')`,
    ).bind(gameDate, team.id).all<DbPlayer>().catch((e) => { logger.warn({ module: "pub" }, "load players for pub", e); return { results: [] }; });

    if (players.results.length === 0) continue;

    // Načti trenéra (pro coach incidenty + případný attendee); fallback "Trenér"
    const managerRow = await db.prepare("SELECT id, name, avatar, discipline FROM managers WHERE team_id = ? LIMIT 1")
      .bind(team.id).first<{ id: string; name: string; avatar: string; discipline: number }>()
      .catch((e) => { logger.warn({ module: "pub" }, "load manager for pub", e); return null; });
    const coachName = managerRow?.name ?? "Trenér";
    let coachAvatar: Record<string, unknown> | undefined;
    if (managerRow?.avatar) {
      try { coachAvatar = JSON.parse(managerRow.avatar); } catch (e) {
        logger.warn({ module: "pub" }, `parse manager avatar for ${team.id}`, e);
      }
    }

    // Last match result
    const lastMatch = await db.prepare(
      `SELECT home_team_id, away_team_id, home_score, away_score FROM matches
       WHERE (home_team_id = ? OR away_team_id = ?) AND status = 'simulated'
       ORDER BY simulated_at DESC LIMIT 1`,
    ).bind(team.id, team.id).first<{ home_team_id: string; away_team_id: string; home_score: number; away_score: number }>().catch((e) => { logger.warn({ module: "pub" }, "load last match", e); return null; });
    let lastMatchResult: "win" | "loss" | "draw" | null = null;
    if (lastMatch) {
      const isHome = lastMatch.home_team_id === team.id;
      const ours = isHome ? lastMatch.home_score : lastMatch.away_score;
      const theirs = isHome ? lastMatch.away_score : lastMatch.home_score;
      lastMatchResult = ours > theirs ? "win" : ours < theirs ? "loss" : "draw";
    }

    // Next match — daysTo
    const nextMatch = await db.prepare(
      `SELECT scheduled_at FROM season_calendar sc JOIN matches m ON m.calendar_id = sc.id
       WHERE (m.home_team_id = ? OR m.away_team_id = ?) AND sc.status = 'scheduled'
         AND ${currentSeasonSql("sc")}
       ORDER BY sc.scheduled_at ASC LIMIT 1`,
    ).bind(team.id, team.id).first<{ scheduled_at: string }>().catch((e) => { logger.warn({ module: "pub" }, "load next match", e); return null; });
    const daysToNextMatch = nextMatch ? Math.max(0, Math.ceil((new Date(nextMatch.scheduled_at).getTime() - new Date(gameDate).getTime()) / 86400000)) : null;

    // Načti relationships pro buddies/rivals
    const playerIds = players.results.map((p) => p.id);
    const placeholders = playerIds.map(() => "?").join(",");
    const rels = await db.prepare(
      `SELECT player_a_id, player_b_id, type FROM relationships
       WHERE (player_a_id IN (${placeholders}) OR player_b_id IN (${placeholders}))
         AND type IN ('drinking_buddies', 'rivals')`,
    ).bind(...playerIds, ...playerIds).all<{ player_a_id: string; player_b_id: string; type: string }>().catch((e) => { logger.warn({ module: "pub" }, "load relationships for pub", e); return { results: [] }; });

    const buddiesMap = new Map<string, Set<string>>();
    const rivalsMap = new Map<string, Set<string>>();
    for (const r of rels.results) {
      const map = r.type === "drinking_buddies" ? buddiesMap : rivalsMap;
      if (!map.has(r.player_a_id)) map.set(r.player_a_id, new Set());
      if (!map.has(r.player_b_id)) map.set(r.player_b_id, new Set());
      map.get(r.player_a_id)!.add(r.player_b_id);
      map.get(r.player_b_id)!.add(r.player_a_id);
    }

    // Kdo se rozvádí, chodí do hospody častěji (spec incidentů 9).
    const rozvody = await db.prepare(
      `SELECT subject_player_id AS id FROM club_incidents
        WHERE team_id = ? AND status = 'probiha' AND kind = 'rozvod' AND subject_player_id IS NOT NULL`,
    ).bind(team.id).all<{ id: string }>()
      .catch((e) => { logger.warn({ module: "pub" }, "rozvody pro hospodu", e); return { results: [] as Array<{ id: string }> }; });
    const poRozvodu = new Set(rozvody.results.map((r) => r.id));

    // Iterativně rozhodni účast (buddies bonus se aplikuje za běhu)
    const attendees: PubAttendee[] = [];
    const ctx = { dayOfWeek, lastMatchResult, daysToNextMatch };
    // Sort by alcohol DESC — top pijani jdou první → buddies bonus mají nižší
    const sorted = [...players.results].sort((a, b) => b.alcohol - a.alcohol);
    for (const p of sorted) {
      const buddiesIn = (buddiesMap.get(p.id) ?? new Set()).size > 0
        ? attendees.filter((a) => buddiesMap.get(p.id)!.has(a.playerId)).length : 0;
      const rivalsIn = (rivalsMap.get(p.id) ?? new Set()).size > 0
        ? attendees.filter((a) => rivalsMap.get(p.id)!.has(a.playerId)).length : 0;
      const prob = attendanceProb(p, { ...ctx, buddiesAlreadyIn: buddiesIn, rivalsAlreadyIn: rivalsIn, poRozvodu: poRozvodu.has(p.id) });
      if (Math.random() < prob) {
        attendees.push({
          playerId: p.id, firstName: p.first_name, lastName: p.last_name,
          alcohol: p.alcohol, teamId: team.id, isVisitor: false,
        });
      }
    }

    // Cross-team visitors — 5 % per local attendee, vyber random z téže ligy
    if (attendees.length > 0 && team.league_id) {
      const otherTeams = allTeams.results.filter((t) => t.league_id === team.league_id && t.id !== team.id);
      for (let i = 0; i < attendees.length; i++) {
        if (Math.random() >= 0.05) continue;
        if (otherTeams.length === 0) break;
        const otherTeam = pickRandom(otherTeams);
        // Vyber 1 random hráče z otherTeam s alcohol >= 30 a low patriotism
        const visitor = await db.prepare(
          `SELECT id, first_name, last_name,
             json_extract(personality, '$.alcohol') as alcohol,
             json_extract(personality, '$.patriotism') as patriotism
           FROM players
           WHERE team_id = ? AND (status IS NULL OR status = 'active')
             AND json_extract(personality, '$.alcohol') >= 30
             AND json_extract(personality, '$.patriotism') <= 70
             AND NOT EXISTS(SELECT 1 FROM injuries WHERE player_id = players.id AND days_remaining > 0)
           ORDER BY RANDOM() LIMIT 1`,
        ).bind(otherTeam.id).first<{ id: string; first_name: string; last_name: string; alcohol: number }>().catch((e) => { logger.warn({ module: "pub" }, "load visitor candidate", e); return null; });
        if (visitor) {
          attendees.push({
            playerId: visitor.id, firstName: visitor.first_name, lastName: visitor.last_name,
            alcohol: visitor.alcohol, teamId: otherTeam.id, isVisitor: true, fromTeamName: otherTeam.name,
          });
        }
      }
    }

    // Kávovar v kabině — tlumí ranní kocovinu po posezení.
    const coffee = await db.prepare("SELECT coffee_maker, coffee_maker_condition FROM equipment WHERE team_id = ?")
      .bind(team.id).first<{ coffee_maker: number; coffee_maker_condition: number }>()
      .catch((e) => { logger.warn({ module: "pub" }, "load coffee maker", e); return null; });
    const hangoverMod = (coffee?.coffee_maker ?? 0) * ((coffee?.coffee_maker_condition ?? 50) / 100) * 0.15;

    // Generate incidents
    const excessMul = managerRow ? disciplinePubExcessMul(managerRow.discipline) : 1;
    const incidents = generateIncidents(attendees, rivalsMap, buddiesMap, coachName, day, hangoverMod, excessMul);

    // Incidenty v klubu: drby, chlubení, ohlášené činy (spec incidentů, Část 9). Nikdy nehází.
    const hospoda = await udalostiHospody(db, { teamId: team.id, leagueId: team.league_id, gameDate }, attendees, { trener: false, jiste: false });
    incidents.push(...hospoda.pribehy);

    // Cizí skaut, kterého si štamgasti všimli (scouting/scout-sightings.ts). Nejvýš jeden za večer.
    const visit = attendees.some((a) => !a.isVisitor) ? scoutTalk.get(team.id)?.[0] : undefined;
    const scoutStory = visit && await takePubSighting(db, visit)
      .catch((e) => { logger.warn({ module: "pub" }, "příběh o skautovi", e); return null; });
    if (scoutStory) incidents.push({ type: "scout", playerIds: [scoutStory.playerId], text: scoutStory.text, effects: [] });

    // Vůdci fanoušků. Hospoda je jediné místo, kde se v okrese potkává kabina
    // s tribunou, takže se tam potkat musí i v číslech: hráči si odnesou
    // morálku, parta náladu a vůdce vztah k trenérovi.
    const fanStmts = await pridejVudceDoHospody(db, team.id, gameDate, attendees, incidents, team.district ?? undefined, hospoda.zlodeji);

    // Pokud incidents obsahují coach_*, přidej trenéra mezi attendees s avatarem
    const hasCoach = incidents.some((inc) => inc.type.startsWith("coach_"));
    if (hasCoach && managerRow) {
      const coachFirstName = coachName.split(" ")[0] ?? coachName;
      const coachLastName = coachName.split(" ").slice(1).join(" ") || "(trenér)";
      attendees.push({
        playerId: `coach-${managerRow.id}`,
        firstName: coachFirstName,
        lastName: coachLastName,
        alcohol: 60,
        teamId: team.id,
        isVisitor: false,
        avatar: coachAvatar,
        isCoach: true,
      });
    }

    // Persist session
    await db.prepare(
      `INSERT INTO pub_sessions (team_id, game_date, attendees, incidents, daily_special) VALUES (?, ?, ?, ?, ?)`,
    ).bind(team.id, gameDate, JSON.stringify(attendees), JSON.stringify(incidents), pickRandom(pubLines(DAILY_SPECIALS_POOL, day))).run().catch((e) => logger.warn({ module: "pub" }, "insert pub_session", e));

    // Apply effects
    const effectStmts = await applyIncidentEffects(db, incidents);
    const vsechny = [...effectStmts, ...fanStmts];
    if (vsechny.length > 0) await db.batch(vsechny).catch((e) => logger.warn({ module: "pub" }, "batch incident effects", e));

    if (hospoda.seasonNumber !== null) {
      await zapisHospody(db, { teamId: team.id, leagueId: team.league_id, gameDate, seasonNumber: hospoda.seasonNumber }, hospoda.zapisy)
        .catch((e) => logger.warn({ module: "pub" }, "zápis incidentů z hospody", e));
    }

    created++;
  }

  return { sessionsCreated: created };
}


/**
 * Vůdci fanoušků v hospodě.
 *
 * Přidá je mezi hosty a do incidentů. Vrací příkazy, které dopady zapíšou;
 * hráčská část jde přes `effects` v incidentu jako u všeho ostatního, dopad na
 * partu a na vůdce sem, protože `PubEffect` umí jen hráče.
 *
 * Nikdy nehází: hospoda nesmí spadnout kvůli fanouškům.
 */
async function pridejVudceDoHospody(
  db: D1Database,
  teamId: string,
  gameDate: string,
  attendees: PubAttendee[],
  incidents: PubIncident[],
  okres?: string,
  zlodeji: ReadonlyArray<{ playerId: string; jmeno: string }> = [],
): Promise<D1PreparedStatement[]> {
  const stmts: D1PreparedStatement[] = [];
  try {
    const { createRng } = await import("../generators/rng");
    const { seedFromString } = await import("../lib/seed");
    const { dorazilDoHospody, scenaSVudcem, scenaSTrenerem, scenaOZapase, scenaOIncidentu } = await import("./pub-fan-leaders");
    type VudceVHospode = Parameters<typeof dorazilDoHospody>[0];
    type HospodskaScena = NonNullable<ReturnType<typeof scenaSVudcem>>;

    const rows = await db.prepare(
      `SELECT l.id, l.first_name, l.last_name, l.nickname, l.archetype, l.radikalnost,
              l.vyjednavani, l.sentiment, l.avatar, l.gender, g.id AS group_id, g.kind,
              g.mood, g.heat
       FROM fan_leaders l JOIN fan_groups g ON g.id = l.group_id
       WHERE l.team_id = ? AND l.status = 'active'`,
    ).bind(teamId).all<{
      id: string; first_name: string; last_name: string; nickname: string | null;
      archetype: string; radikalnost: number; vyjednavani: number; sentiment: number;
      avatar: string | null; gender: string | null; group_id: string; kind: string;
      mood: number; heat: number;
    }>().catch((e) => { logger.warn({ module: "pub" }, "vůdci do hospody", e); return { results: [] as never[] }; });
    if (rows.results.length === 0) return stmts;

    // Hraje se zítra? Den před zápasem je plná hospoda něco jiného než ve středu.
    //
    // Sloupec je `scheduled_at`, ne `match_date`. Dokud tu stálo to druhé,
    // dotaz pokaždé spadl do catch, `zapasZitra` byl vždycky null a scéna
    // „vůdce našel hráče v hospodě den před zápasem" ve hře nikdy nenastala.
    // `LEFT JOIN` a `COALESCE` jsou podle `daily-tick.ts`: zápas nemusí mít
    // řádek v kalendáři. Pohár se ptá zvlášť, ten svoje datum drží u sebe.
    const zitra = new Date(gameDate);
    zitra.setUTCDate(zitra.getUTCDate() + 1);
    const zitraKey = zitra.toISOString().slice(0, 10);
    const zapasZitra = await db.prepare(
      `SELECT 1 FROM matches m
         LEFT JOIN season_calendar sc ON sc.id = m.calendar_id
        WHERE (m.home_team_id = ? OR m.away_team_id = ?) AND m.home_score IS NULL
          AND substr(COALESCE(sc.scheduled_at, m.created_at), 1, 10) = ?
       UNION ALL
       SELECT 1 FROM cup_matches cm
         JOIN cup_teams ct ON ct.id IN (cm.home_cup_team_id, cm.away_cup_team_id)
        WHERE ct.team_id = ? AND cm.home_score IS NULL
          AND substr(cm.scheduled_at, 1, 10) = ?
       LIMIT 1`,
    ).bind(teamId, teamId, zitraKey, teamId, zitraKey).first()
      .catch((e) => { logger.warn({ module: "pub" }, "zápas zítra", e); return null; });

    const hraci = attendees
      .filter((a) => !a.isVisitor && !a.isCoach)
      .map((a) => ({ playerId: a.playerId, jmeno: `${a.firstName} ${a.lastName}` }));
    const trenerJeTu = attendees.some((a) => a.isCoach);

    // Co se probírá: poslední zápas a kdo v něm jak hrál. Hospoda je od toho,
    // aby se tyhle věci řekly nahlas tomu, koho se týkají.
    const { zapas, vykony } = await posledniZapasProHospodu(db, teamId, hraci.map((h) => h.playerId));

    // Co už dnes v hospodě zaznělo. Stav klubu je pro všechny vůdce stejný,
    // takže bez tohohle by nad jednou remízou kroutili hlavou tři lidi po sobě.
    const uzZaznelo = new Set(incidents.map((i) => i.type));

    for (const r of rows.results) {
      const rng = createRng(seedFromString(`pubvudce|${teamId}|${gameDate}|${r.id}`));
      const v: VudceVHospode = {
        leaderId: r.id, groupId: r.group_id, groupKind: r.kind as never,
        jmeno: `${r.first_name}${r.nickname ? ` „${r.nickname}"` : ""} ${r.last_name}`,
        archetype: r.archetype, radikalnost: r.radikalnost, vyjednavani: r.vyjednavani,
        mood: r.mood, heat: r.heat, sentiment: r.sentiment,
        gender: r.gender === "f" ? "f" : "m",
      };
      if (!dorazilDoHospody(v, rng.random())) continue;

      // Pořadí je záměrné: trenér, pak čerstvý zápas, teprve pak obecné řeči.
      // Den před zápasem má ale přednost výtka za plnou hospodu. Vybírá se
      // první scéna, jejíž téma dnes večer ještě nepadlo: druhý rozbor téhož
      // zápasu se zahodí a vůdce sáhne po tom, co má u stolu.
      const text = { varianta: rng.int(0, 999), okres };
      const kandidati: Array<HospodskaScena | null> = trenerJeTu
        ? [scenaSTrenerem(v, rng.random(), text)]
        : [
          zapasZitra ? null : scenaOZapase(v, zapas, vykony, {
            roll: rng.random(), vyber: rng.int(0, 999), ...text,
          }),
          scenaSVudcem(v, hraci, {
            predZapasem: !!zapasZitra,
            roll: rng.random(),
            vyberHrace: rng.int(0, 999),
            ...text,
          }),
        ];
      // Zloděj u stolu má přednost před rozborem zápasu (spec incidentů 17h).
      if (!trenerJeTu && zlodeji.length > 0) {
        kandidati.unshift(scenaOIncidentu(v, zlodeji, { roll: rng.random(), vyber: rng.int(0, 999), ...text }));
      }
      const scena = kandidati.find(
        (x): x is HospodskaScena => x !== null && !uzZaznelo.has(x.type),
      ) ?? null;

      // Do hospody přijde, i když se nic nesemele. Prázdný stůl s vůdcem je
      // taky informace: vidíš, že tam byl.
      attendees.push({
        playerId: `fan-${r.id}`,
        firstName: r.first_name,
        lastName: r.last_name,
        alcohol: 70,
        teamId,
        isVisitor: false,
        avatar: bezpecnyAvatarVudce(r.avatar),
      });
      if (!scena) continue;
      uzZaznelo.add(scena.type);

      incidents.push({
        type: scena.type,
        playerIds: scena.playerIds,
        text: scena.text,
        effects: scena.moraleDelta !== 0
          ? scena.playerIds.map((id) => ({
            playerId: id, type: "morale" as const, delta: scena.moraleDelta,
            label: `${scena.moraleDelta > 0 ? "+" : ""}${scena.moraleDelta} morálka (hospoda)`,
          }))
          : [],
      });

      const f = scena.fan;
      if (f.mood !== 0 || f.heat !== 0) {
        stmts.push(db.prepare(
          `UPDATE fan_groups SET mood = MAX(0, MIN(100, mood + ?)), heat = MAX(0, MIN(100, heat + ?)),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`,
        ).bind(f.mood, f.heat, f.groupId));
      }
      if (f.sentiment !== 0) {
        stmts.push(db.prepare(
          `UPDATE fan_leaders SET sentiment = MAX(-100, MIN(100, sentiment + ?)), duvod = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`,
        ).bind(f.sentiment, f.duvod || "Potkali jste se v hospodě.", f.leaderId));
      }
    }
  } catch (e) {
    logger.warn({ module: "pub" }, `vůdci v hospodě u ${teamId}`, e);
  }
  return stmts;
}

/** Avatar vůdce je volný JSON. Rozbitý nesmí shodit celou hospodu. */
function bezpecnyAvatarVudce(raw: string | null): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
  } catch (e) {
    logger.warn({ module: "pub" }, "rozbitý avatar vůdce", e);
    return undefined;
  }
}


/**
 * Poslední odehraný zápas a výkony hráčů, kteří sedí v hospodě.
 *
 * Bez výkonů by se v hospodě dal rozebrat jen výsledek, což je polovina toho,
 * co se v okrese po nedělním zápase řeší.
 */
async function posledniZapasProHospodu(
  db: D1Database,
  teamId: string,
  playerIds: string[],
): Promise<{
  zapas: import("./pub-fan-leaders").PosledniZapas | null;
  vykony: import("./pub-fan-leaders").VykonHrace[];
}> {
  const prazdno = { zapas: null, vykony: [] };
  try {
    const m = await db.prepare(
      `SELECT m.id, m.home_team_id, m.away_team_id, m.home_score, m.away_score,
              th.name AS home_name, ta.name AS away_name
       FROM matches m
       JOIN teams th ON th.id = m.home_team_id
       JOIN teams ta ON ta.id = m.away_team_id
       WHERE (m.home_team_id = ?1 OR m.away_team_id = ?1) AND m.home_score IS NOT NULL
       ORDER BY COALESCE(m.simulated_at, m.created_at) DESC LIMIT 1`,
    ).bind(teamId).first<{
      id: string; home_team_id: string; away_team_id: string;
      home_score: number; away_score: number; home_name: string; away_name: string;
    }>().catch((e) => { logger.warn({ module: "pub" }, "poslední zápas pro hospodu", e); return null; });
    if (!m) return prazdno;

    const doma = m.home_team_id === teamId;
    const gf = doma ? m.home_score : m.away_score;
    const ga = doma ? m.away_score : m.home_score;
    const zapas = {
      vyhra: gf > ga,
      remiza: gf === ga,
      gf, ga,
      souper: doma ? m.away_name : m.home_name,
      doma,
    };

    if (playerIds.length === 0) return { zapas, vykony: [] };

    const placeholders = playerIds.map(() => "?").join(",");
    const st = await db.prepare(
      `SELECT player_id, goals, assists, rating, red_cards, minutes_played
       FROM match_player_stats WHERE match_id = ? AND player_id IN (${placeholders})`,
    ).bind(m.id, ...playerIds).all<{
      player_id: string; goals: number; assists: number;
      rating: number | null; red_cards: number; minutes_played: number;
    }>().catch((e) => { logger.warn({ module: "pub" }, "výkony pro hospodu", e); return { results: [] as never[] }; });

    const jmena = await db.prepare(
      `SELECT id, first_name, last_name FROM players WHERE id IN (${placeholders})`,
    ).bind(...playerIds).all<{ id: string; first_name: string; last_name: string }>()
      .catch((e) => { logger.warn({ module: "pub" }, "jména pro hospodu", e); return { results: [] as never[] }; });
    const jmeno = new Map(jmena.results.map((j) => [j.id, `${j.first_name} ${j.last_name}`]));

    const vykony = playerIds.map((id) => {
      const s = st.results.find((x) => x.player_id === id);
      return {
        playerId: id,
        jmeno: jmeno.get(id) ?? "hráč",
        odehral: (s?.minutes_played ?? 0) > 0,
        goly: s?.goals ?? 0,
        asistence: s?.assists ?? 0,
        znamka: s?.rating ?? null,
        cervena: (s?.red_cards ?? 0) > 0,
      };
    });
    return { zapas, vykony };
  } catch (e) {
    logger.warn({ module: "pub" }, `poslední zápas pro hospodu u ${teamId}`, e);
    return prazdno;
  }
}
