/**
 * Klub se někdy dozví, že se na jeho hráče byl podívat cizí skaut (přání uživatele 2026-12-30):
 * někdy si toho někdo všimne a někdy ne.
 *
 * Hned při vzniku hlášení (scout-work.ts) se rozhodne, jestli si skauta někdo všiml, jestli poznal
 * klub a jestli se to rozneslo po hospodě. Uloží se to do `player_data.seen`, klubu, který skauta
 * poslal, se to neukazuje. Za 3 až 30 hodin to trenérovi někdo napíše (`tellAboutScouts`, hodinový
 * běh telefonu), nebo to druhý den najde na stránce Hospoda (season/pub.ts). Kdo to bude, se určí
 * až při odeslání podle toho, koho klub zaměstnává.
 *
 * Redakce Zpravodaje má vlastní zdroje: ví o části skautů (`pressKnows`), ať si jich v klubu někdo
 * všiml, nebo ne (news/press-scandals.ts, news/scout-investigation.ts).
 */

import type { StaffRole } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { stableUnit } from "../ai-coach/valuation";
import { logger } from "../lib/logger";
import { isPhoneHour } from "../messaging/phone-hours";
import { plainWords } from "../messaging/squad-talk";
import type { ClubStaff } from "../staff/staff-member";
import { GAME_PLAYER_ID_SQL } from "./game-player-report";
import {
  PLAYER_SIGHTING_LINES, PUB_SIGHTING_LINES, STAFF_SIGHTING_LINES, fillSighting, playerSightingInstruction, sightingFact, sightingTextProblem,
  type Gender, type SightingSource, type StaffSpotter,
} from "./scout-sighting-texts";

const M = "scout-sightings";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Šance, že si skauta někdo všimne: u nejslabšího 60 %, u nejlepšího 30 %. */
const NOTICE_CHANCE_WORST = 0.6;
const NOTICE_CHANCE_BEST = 0.3;
/** Jak často pozorovatel pozná i klub. */
const CLUB_KNOWN_CHANCE = 0.5;
/** Jaká část zpozorovaných návštěv kvůli hráči áčka se roznese po hospodě místo zprávy trenérovi. */
const PUB_CHANCE = 0.25;
/** O jaké části skautů se dozví Zpravodaj. */
const PRESS_KNOWS_CHANCE = 0.45;
const TELL_MIN_HOURS = 3;
const TELL_MAX_HOURS = 30;
/** Starší návštěvu už nikdo nehlásí (běh telefonu několik dní nejel). */
const TELL_MAX_DAYS = 5;
/** Jak dlouho se o skautovi v hospodě mluví, než se to dostane k trenérovi. */
const PUB_MAX_DAYS = 7;
/** Jak dlouho o návštěvě hráč a zaměstnanci vědí v rozhovoru. */
const TALK_DAYS = 14;
const TALK_VISITS = 2;
/** Nejvýš tolik zpráv za běh, zprávu hráče píše model. */
const MAX_PER_RUN = 12;

/** Co se u klubu ví o návštěvě skauta (`scout_reports.player_data.seen`). */
export interface ScoutSighting {
  /** Pozorovatel poznal, ze kterého klubu skaut je. */
  clubKnown: boolean;
  /** Rozneslo se to po hospodě (jen u hráče áčka), zpráva trenérovi nechodí. */
  pub?: boolean;
  /** Od koho se to trenér dozvěděl; vyplní se, až se to dozví. */
  by?: SightingSource;
  /** Zpráva se právě posílá. Zůstane jen po utnutém běhu: podruhé se neposílá a nikdo o ní nemluví. */
  claimed?: 1;
}

export function noticeChance(eff: number): number {
  const skill = Math.max(0, Math.min(20, eff)) / 20;
  return NOTICE_CHANCE_WORST - (NOTICE_CHANCE_WORST - NOTICE_CHANCE_BEST) * skill;
}

/** Všiml si skauta někdo? Podle čísla hlášení, takže pokaždé stejně. Bez pozorovatele `undefined`. */
export function rollSighting(o: {
  reportId: string;
  /** Schopnost skauta 0 až 20 (`scoutEffectiveness`). */
  eff: number;
  scoutingClubId: string;
  /** Klub hráče, u U21 mateřský. */
  clubId: string | null;
  isU21: boolean;
}): ScoutSighting | undefined {
  if (!o.clubId || o.clubId === o.scoutingClubId) return undefined;
  if (stableUnit(`sighting|${o.reportId}`) >= noticeChance(o.eff)) return undefined;
  const pub = !o.isU21 && stableUnit(`sighting-pub|${o.reportId}`) < PUB_CHANCE;
  return { clubKnown: stableUnit(`sighting-club|${o.reportId}`) < CLUB_KNOWN_CHANCE, ...(pub ? { pub } : {}) };
}

/** Dozvěděl se o skautovi Zpravodaj? Pokaždé stejně, ať se ptá na totéž, co píše. */
export function pressKnows(reportId: string): boolean {
  return stableUnit(`sighting-press|${reportId}`) < PRESS_KNOWS_CHANCE;
}

/** Kdy se to trenér dozví. */
export function sightingDueAt(reportId: string, createdAt: string): Date {
  const hours = TELL_MIN_HOURS + stableUnit(`sighting-due|${reportId}`) * (TELL_MAX_HOURS - TELL_MIN_HOURS);
  return new Date(Date.parse(createdAt) + hours * HOUR_MS);
}

type Teller = Exclude<SightingSource, "pub">;

const TELLERS: Record<"u21" | "senior", ReadonlyArray<readonly [Teller, number]>> = {
  u21: [["u21_coach", 65], ["player", 35]],
  senior: [["player", 40], ["team_manager", 20], ["groundskeeper", 15]],
};

const SPOTTER_ROLE: Record<StaffSpotter, StaffRole> = { u21_coach: "u21_coach", team_manager: "team_manager", groundskeeper: "spravce_hriste" };

/** Kdo to trenérovi napíše: hráč, nebo zaměstnanec, kterého klub má (`hired`). */
export function pickTeller(reportId: string, isU21: boolean, hired: ReadonlySet<StaffSpotter>): Teller {
  const pool = TELLERS[isU21 ? "u21" : "senior"].filter(([who]) => who === "player" || hired.has(who));
  let at = stableUnit(`sighting-by|${reportId}`) * pool.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [who, weight] of pool) {
    at -= weight;
    if (at < 0) return who;
  }
  return "player";
}

/** Zpozorovaná návštěva skauta u hráče, který v klubu pořád je. */
export interface Sighting {
  reportId: string;
  createdAt: string;
  seen: ScoutSighting;
  player: { id: string; firstName: string; lastName: string; nickname: string | null; avatar: string | null };
  /** Klub hráče, u U21 mateřský. */
  clubTeamId: string;
  isU21: boolean;
  scoutClub: string;
  scoutGender: Gender;
}

/** Klub skauta, když ho pozorovatel poznal. */
export const knownClub = (s: Sighting): string | null => (s.seen.clubKnown ? s.scoutClub : null);

const SEEN_SQL = "(CASE WHEN json_valid(r.player_data) THEN json_extract(r.player_data, '$.seen') END)";
const SEEN_BY_SQL = "(CASE WHEN json_valid(r.player_data) THEN json_extract(r.player_data, '$.seen.by') END)";
const SEEN_PUB_SQL = "(CASE WHEN json_valid(r.player_data) THEN json_extract(r.player_data, '$.seen.pub') END)";
/** Trenér o návštěvě neví a nikdo mu ji právě nepíše. */
const UNTOLD_SQL = `${SEEN_BY_SQL} IS NULL AND (CASE WHEN json_valid(r.player_data) THEN json_extract(r.player_data, '$.seen.claimed') END) IS NULL`;

/**
 * Hlášení skautů (`r`) o hráčích ve hře (`p`), dokud jsou v týmu (`t`), kde je skaut viděl: po přestupu by to nový
 * trenér slyšel od lidí, kteří u toho nebyli. `c` = klub hráče (u U21 mateřský), `l` = jeho liga, `s` = klub skauta,
 * `a` = úkol, `m` = skaut.
 */
export const SCOUT_VISITS_SQL = `scout_reports r
       JOIN players p ON p.id = ${GAME_PLAYER_ID_SQL}
       JOIN teams t ON t.id = p.team_id AND t.name = r.club_name
       JOIN teams c ON c.id = COALESCE(t.parent_team_id, t.id)
       JOIN teams s ON s.id = r.team_id
       LEFT JOIN leagues l ON l.id = c.league_id
       LEFT JOIN scout_assignments a ON a.id = r.assignment_id
       LEFT JOIN staff_members m ON m.id = a.staff_id`;

/** Zpozorované návštěvy od `since`, nejstarší první. Jen u lidských klubů, jejichž liga už hraje. */
async function loadSightings(db: D1Database, since: Date, filter: string, binds: string[] = []): Promise<Sighting[]> {
  const rows = await db.prepare(
    `SELECT r.id, r.created_at, ${SEEN_SQL} AS seen, s.name AS scout_club, m.gender AS scout_gender,
            p.id AS player_id, p.first_name, p.last_name, p.nickname, p.avatar, c.id AS club_id, t.parent_team_id IS NOT NULL AS is_u21
       FROM ${SCOUT_VISITS_SQL}
      WHERE r.created_at >= ? AND ${SEEN_SQL} IS NOT NULL AND c.user_id != 'ai' AND c.id != r.team_id
        AND COALESCE(l.waiting, 0) = 0 AND ${filter}
      ORDER BY r.created_at, r.id`,
  ).bind(since.toISOString().slice(0, 19) + "Z", ...binds).all<{
    id: string; created_at: string; seen: string; scout_club: string; scout_gender: string | null; player_id: string; first_name: string;
    last_name: string; nickname: string | null; avatar: string | null; club_id: string; is_u21: number;
  }>();
  return rows.results.map((r) => ({
    reportId: r.id, createdAt: r.created_at, seen: JSON.parse(r.seen) as ScoutSighting,
    player: { id: r.player_id, firstName: r.first_name, lastName: r.last_name, nickname: r.nickname, avatar: r.avatar },
    clubTeamId: r.club_id, isU21: r.is_u21 === 1, scoutClub: r.scout_club, scoutGender: r.scout_gender === "f" ? "f" : "m",
  }));
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** Zabere návštěvu pro tenhle běh, ať se nenahlásí dvakrát. `false`, když ji mezitím zabral jiný. */
async function claimSighting(db: D1Database, reportId: string): Promise<boolean> {
  const res = await db.prepare(
    `UPDATE scout_reports AS r SET player_data = json_set(r.player_data, '$.seen.claimed', 1)
      WHERE r.id = ? AND ${SEEN_SQL} IS NOT NULL AND ${UNTOLD_SQL}`,
  ).bind(reportId).run();
  return (res.meta?.changes ?? 0) === 1;
}

/** Zapíše, od koho se to trenér dozvěděl. Teprve pak o tom hráč nebo zaměstnanec v rozhovoru mluví. */
async function markTold(db: D1Database, reportId: string, by: SightingSource): Promise<void> {
  await db.prepare("UPDATE scout_reports SET player_data = json_remove(json_set(player_data, '$.seen.by', ?), '$.seen.claimed') WHERE id = ?")
    .bind(by, reportId).run();
}

async function loadSpotters(db: D1Database, s: Sighting): Promise<Map<StaffSpotter, ClubStaff>> {
  const { loadStaffInRole } = await import("../staff/staff-member");
  const spotters: StaffSpotter[] = s.isU21 ? ["u21_coach"] : ["team_manager", "groundskeeper"];
  const staff = await Promise.all(spotters.map((who) => loadStaffInRole(db, s.clubTeamId, SPOTTER_ROLE[who])));
  return new Map(spotters.flatMap((who, i) => (staff[i] ? [[who, staff[i]] as const] : [])));
}

async function sendStaffSighting(db: D1Database, who: StaffSpotter, staff: ClubStaff, s: Sighting): Promise<void> {
  const club = knownClub(s);
  const name = `${s.player.firstName} ${s.player.lastName}`;
  const [{ staffConversationId }, { sendAsStaff }, { TEMPLATE_HISTORY_LIMIT, pickFreshVariant }] = await Promise.all([
    import("../staff/staff-conversation"), import("../staff/staff-member"), import("../messaging/repetition"),
  ]);
  const convId = await staffConversationId(db, s.clubTeamId, staff);
  const sent = await db.prepare("SELECT body FROM messages WHERE conversation_id = ? AND sender_type != 'user' ORDER BY sent_at DESC, rowid DESC LIMIT ?")
    .bind(convId, TEMPLATE_HISTORY_LIMIT).all<{ body: string }>();
  const lines = STAFF_SIGHTING_LINES[who][club ? "known" : "unknown"]
    .map((line) => fillSighting(line, { name, club, scoutGender: s.scoutGender, writerGender: staff.gender }));
  const body = pickFreshVariant(lines, sent.results.map((m) => m.body).reverse(), `sighting-text|${s.reportId}`).text;
  await sendAsStaff(db, staff, body, { type: "guide", href: `/hrac/${s.player.id}`, label: "Otevřít profil hráče" });
}

async function sendPlayerSighting(env: Bindings, s: Sighting): Promise<void> {
  const club = knownClub(s);
  const { sendEventSms } = await import("../messaging/event-sms");
  await sendEventSms(env.DB, env, {
    clubTeamId: s.clubTeamId,
    player: s.player,
    instruction: playerSightingInstruction(club, s.scoutGender),
    fallback: PLAYER_SIGHTING_LINES[club ? "known" : "unknown"].map((line) => fillSighting(line, { name: "", club, scoutGender: s.scoutGender })),
    seed: `sighting-text|${s.reportId}`,
    scenarioId: "scout_sighting",
    metadata: { reportId: s.reportId },
    reject: (body) => sightingTextProblem(body, club),
  });
}

/** Hodinový běh telefonu: hráči a zaměstnanci napíšou trenérům o skautech, kterých si všimli. Vrací počet zpráv. */
export async function tellAboutScouts(env: Bindings, now: Date = new Date()): Promise<number> {
  if (!isPhoneHour(now)) return 0;
  const db = env.DB;
  const waiting = await loadSightings(db, daysBefore(now, TELL_MAX_DAYS), `${UNTOLD_SQL} AND ${SEEN_PUB_SQL} IS NULL`);
  let told = 0;
  for (const s of waiting) {
    if (told >= MAX_PER_RUN) break;
    if (sightingDueAt(s.reportId, s.createdAt) > now) continue;
    try {
      const spotters = await loadSpotters(db, s);
      const by = pickTeller(s.reportId, s.isU21, new Set(spotters.keys()));
      if (!(await claimSighting(db, s.reportId))) continue;
      const staff = by === "player" ? undefined : spotters.get(by);
      if (by !== "player" && staff) await sendStaffSighting(db, by, staff, s);
      else await sendPlayerSighting(env, s);
      await markTold(db, s.reportId, by);
      told++;
    } catch (e) {
      logger.error({ module: M, teamId: s.clubTeamId }, `zpráva o skautovi (hlášení ${s.reportId})`, e);
    }
  }
  return told;
}

/** O kterých skautech se tenhle večer v hospodě může mluvit, podle klubu hráče. */
export async function loadPubSightings(db: D1Database, gameDate: string): Promise<Map<string, Sighting[]>> {
  const waiting = await loadSightings(db, daysBefore(new Date(gameDate), PUB_MAX_DAYS), `${UNTOLD_SQL} AND ${SEEN_PUB_SQL} = 1`);
  const byClub = new Map<string, Sighting[]>();
  for (const s of waiting) byClub.set(s.clubTeamId, [...(byClub.get(s.clubTeamId) ?? []), s]);
  return byClub;
}

/** Příběh o skautovi do dnešní hospody; zároveň zapíše, že se to trenér dozvěděl tam. Podruhé `null`. */
export async function takePubSighting(db: D1Database, s: Sighting): Promise<{ playerId: string; text: string } | null> {
  if (!(await claimSighting(db, s.reportId))) return null;
  await markTold(db, s.reportId, "pub");
  const club = knownClub(s);
  const lines = PUB_SIGHTING_LINES[club ? "known" : "unknown"];
  const line = lines[Math.floor(stableUnit(`sighting-text|${s.reportId}`) * lines.length)];
  return { playerId: s.player.id, text: fillSighting(line, { name: `${s.player.firstName} ${s.player.lastName}`, club, scoutGender: s.scoutGender }) };
}

/** Co o návštěvě skauta ví hráč v rozhovoru (messaging/player-memory.ts). */
export interface KnownVisit { by: SightingSource; club: string | null; scoutGender: Gender }

/** Návštěvy kvůli hráči, o kterých trenér ví, nejnovější první. */
export async function loadPlayerSightings(db: D1Database, playerId: string, now: Date = new Date()): Promise<KnownVisit[]> {
  const told = await loadSightings(db, daysBefore(now, TALK_DAYS), `${SEEN_BY_SQL} IS NOT NULL AND p.id = ?`, [playerId]);
  return told.reverse().slice(0, TALK_VISITS).flatMap((s) => (s.seen.by ? [{ by: s.seen.by, club: knownClub(s), scoutGender: s.scoutGender }] : []));
}

export interface StaffSightingFact { id: string; name: string; text: string }

/** O kterých skautech trenérovi napsal zaměstnanec v téhle roli, nejnovější první. */
export async function staffSightingFacts(db: D1Database, teamId: string, role: StaffRole, now: Date = new Date()): Promise<StaffSightingFact[]> {
  const spotter = (Object.keys(SPOTTER_ROLE) as StaffSpotter[]).find((who) => SPOTTER_ROLE[who] === role);
  if (!spotter) return [];
  const told = await loadSightings(db, daysBefore(now, TALK_DAYS), `${SEEN_BY_SQL} = ? AND c.id = ?`, [spotter, teamId]);
  return told.reverse().map((s) => {
    const name = `${s.player.firstName} ${s.player.lastName}`;
    return { id: s.player.id, name, text: sightingFact({ name, club: knownClub(s), scoutGender: s.scoutGender }) };
  });
}

/** Ptá se trenér na skauta? */
export const asksAboutScout = (text: string): boolean => plainWords(text).some((word) => word.startsWith("skaut"));
