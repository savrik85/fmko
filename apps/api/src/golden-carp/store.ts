/** O zlatého kapra: tvary řádků a drobné dotazy sdílené mezi moduly turnaje. */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import type { OptionalPushKeys } from "../community/phone-push";
import { finalDay } from "./calendar";
import type { CarpBracket, CarpStage } from "./format";
import type { FirstFourShare, HallStyle, TimeoutRule, VenueKey } from "./engine";
import type { FinalPlace } from "./prizes";

export const M = "golden-carp";
export const CARP_TITLE = "O zlatého kapra";
export const CARETAKER = "Správce haly";
/** Vlákno se správcem haly má `participant_id` = `gc-<id turnaje>`. */
export const CARP_PARTICIPANT_PREFIX = "gc-";
export const CARP_PATH = "/kapr";

export type CarpEnv = Pick<Bindings, "DB" | "AI" | "MATCH_QUEUE"> & Partial<Pick<Bindings, "CACHE_KV" | "CARP_TEST_CLOCK">> & OptionalPushKeys;

export interface CarpRow {
  id: string;
  year: number;
  season_number: number;
  status: "planned" | "registration" | "drawing" | "groups" | "knockout" | "finished" | "cancelled";
  invite_at: string;
  deadline_at: string;
  first_day: string;
  entry_fee: number;
  team_count: number | null;
  invited_at: string | null;
  drawn_at: string | null;
  finished_at: string | null;
  winner_team_id: string | null;
  salad_winner_team_id: string | null;
  carp_fate: "river" | "dinner" | "bathtub" | null;
  mascot_name: string | null;
}

export type AfterMatch = "home" | "one_beer" | "pub";

export interface EntryRow {
  carp_id: string;
  team_id: string;
  conv_id: string | null;
  status: "invited" | "registered" | "declined";
  answered_at: string | null;
  group_code: string | null;
  keeper_id: string | null;
  first_four: string | null;
  second_four: string | null;
  third_four: string | null;
  joker_id: string | null;
  spares: string | null;
  /** Vlastní sestava na večerní zápas (JSON); null = stejná jako v poledne. */
  evening_roster: string | null;
  style: HallStyle | null;
  first_share: FirstFourShare;
  /** Totéž pro druhý zápas hracího dne. */
  second_style: HallStyle | null;
  second_share: FirstFourShare;
  timeout_rule: TimeoutRule;
  flying_keeper: number;
  after_match: AfterMatch;
  morning_day: string | null;
  planned_kickoff: string | null;
  final_place: FinalPlace | null;
}

export interface EntrantRow extends EntryRow {
  name: string;
  user_id: string | null;
  reputation: number;
  village_id: string | null;
  district: string | null;
  captain_id: string | null;
}

export interface CarpMatchRow {
  id: string;
  carp_id: string;
  bracket: CarpBracket | "group";
  stage: CarpStage;
  group_code: string | null;
  bracket_pos: number;
  play_day: string;
  kickoff_at: string;
  venue: VenueKey;
  home_team_id: string;
  away_team_id: string;
  status: "scheduled" | "live" | "done";
  setup: string | null;
  home_score: number | null;
  away_score: number | null;
  home_pens: number | null;
  away_pens: number | null;
  winner_team_id: string | null;
  events: string | null;
  finished_at: string | null;
  home_seen_at: string | null;
  away_seen_at: string | null;
}

export async function latestCarp(db: D1Database): Promise<CarpRow | null> {
  return db.prepare("SELECT * FROM golden_carps ORDER BY year DESC LIMIT 1").first<CarpRow>();
}

/** Přihlášené kluby v pořadí, v jakém se přihlásily. */
export async function loadEntrants(db: D1Database, carpId: string): Promise<EntrantRow[]> {
  const rows = await db.prepare(
    `SELECT e.*, t.name, t.user_id, COALESCE(t.reputation, 50) AS reputation, t.village_id, t.captain_id, v.district
       FROM golden_carp_entries e JOIN teams t ON t.id = e.team_id LEFT JOIN villages v ON v.id = t.village_id
      WHERE e.carp_id = ? AND e.status = 'registered' ORDER BY e.answered_at, e.team_id`,
  ).bind(carpId).all<EntrantRow>();
  return rows.results;
}

/** Klub, který drží zlatého kapra: vítěz posledního dohraného ročníku. Do příštích Vánoc má 🐟 za jménem. */
export async function carpHolder(db: D1Database): Promise<string | null> {
  try {
    const row = await db.prepare("SELECT winner_team_id FROM golden_carps WHERE status = 'finished' ORDER BY year DESC LIMIT 1").first<{ winner_team_id: string | null }>();
    return row?.winner_team_id ?? null;
  } catch (e) {
    logger.warn({ module: M }, "držitel zlatého kapra", e);
    return null;
  }
}

export const isAiClub = (t: { user_id: string | null }) => !t.user_id || t.user_id === "ai";

export function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch (e) {
    logger.warn({ module: M }, "nečitelný seznam hráčů", e);
    return [];
  }
}

export function money(amount: number): string {
  return `${amount.toLocaleString("cs-CZ").replace(/\u00a0|\u202f/g, " ")} Kč`;
}

/** Stálé semínko z textu (los, příhody): opakovaný běh vyjde stejně. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Zpráva správce haly do vlákna klubu. `options` jsou hotové odpovědi pod zprávou. */
export async function sendCaretakerMessage(
  db: D1Database, convId: string, body: string, metadata: Record<string, unknown> = { type: "guide", href: CARP_PATH, label: "Otevřít turnaj" },
): Promise<void> {
  await db.batch([
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at)
       VALUES (?, ?, 'system', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
    ).bind(crypto.randomUUID(), convId, CARETAKER, body, JSON.stringify(metadata)),
    db.prepare(
      // Hotové odpovědi ukazuje Telefon, jen dokud na ně správce haly čeká.
      `UPDATE conversations SET last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'), unread_count = unread_count + 1, ai_thread_active = ? WHERE id = ?`,
    ).bind(body.slice(0, 100), Array.isArray(metadata.options) ? 1 : 0, convId),
  ]);
}

/**
 * Platba, která se podle `referenceId` provede nejvýš jednou, i když o ni usilují dva běhy naráz:
 * řádek v účetnictví má pevné id a zůstatek se změní jen s jeho zápisem.
 */
export async function payOnce(
  db: D1Database, teamId: string, type: "carp_fee" | "carp_prize" | "carp_raffle" | "scout_travel" | "ball_tickets" | "ball_raffle" | "ball_gift", amount: number, description: string, referenceId: string, day: string,
  onlyIfCovered = false,
): Promise<boolean> {
  const [inserted] = await db.batch([
    db.prepare(
      `INSERT OR IGNORE INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date)
       SELECT ?, id, ?, ?, budget + ?, ?, ?, ? FROM teams WHERE id = ? AND (? = 0 OR budget + ? >= 0)`,
    ).bind(`${referenceId}:${teamId}`, type, amount, amount, description, referenceId, day, teamId, onlyIfCovered ? 1 : 0, amount),
    db.prepare("UPDATE teams SET budget = budget + ? WHERE id = ? AND changes() = 1").bind(amount, teamId),
  ]);
  return inserted.meta.changes > 0;
}

/**
 * Startovné. Při losu (`account`) ho zaplatí jen klub, který na něj má; ostatním se strhne až spolu
 * s odměnou (`prize`), ta je vždycky vyšší. Vrací, jestli je zaplacené, ať už teď, nebo dřív.
 */
export async function payFee(db: D1Database, carp: CarpRow, teamId: string, day: string, from: "account" | "prize"): Promise<boolean> {
  const reference = `${carp.id}-fee`;
  if (await payOnce(db, teamId, "carp_fee", -carp.entry_fee, `${CARP_TITLE}: startovné`, reference, day, from === "account")) return true;
  return !!(await db.prepare("SELECT 1 AS paid FROM transactions WHERE id = ?").bind(`${reference}:${teamId}`).first());
}

/** Skauti, kteří mají mezi začátkem turnaje a finálem jinou práci než pondělní objížďku. */
export async function scoutsAtCarp(db: D1Database, day: string): Promise<Set<string>> {
  try {
    const rows = await db.prepare(
      `SELECT s.staff_id, c.first_day FROM golden_carp_scouts s JOIN golden_carps c ON c.id = s.carp_id
        JOIN golden_carp_entries e ON e.carp_id = s.carp_id AND e.team_id = s.team_id AND e.group_code IS NOT NULL
       WHERE s.task != 'home' AND c.status IN ('groups','knockout') AND c.first_day <= ?`,
    ).bind(day).all<{ staff_id: string; first_day: string }>();
    return new Set(rows.results.filter((r) => day <= finalDay(r.first_day)).map((r) => r.staff_id));
  } catch (e) {
    logger.warn({ module: M }, "skauti na turnaji", e);
    return new Set();
  }
}
