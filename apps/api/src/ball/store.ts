/** Okresní ples: tvary řádků a drobné dotazy sdílené mezi pozvánkou, večerem a hlasováním. */

import type { Bindings } from "../index";
import type { OptionalPushKeys } from "../community/phone-push";
import type { EventChoice } from "../events/district-event";
import { EVENT_PARTICIPANT_PREFIX, systemMessageStmts } from "../events/district-event-db";
import { logger } from "../lib/logger";
import { ensureSponsorOwner } from "../sponsors/favor";
import { rowEffectiveness, type StaffEffectRow } from "../staff/staff-effects";
import { ensureVillageOfficials } from "../villages/officials-store";
import type { RaffleGift } from "./money";
import type { GuestKind } from "./scenes";

export const M = "district-ball";
export const BALL_TITLE = "Okresní fotbalový ples";
export const BALL_COMMITTEE = "Výbor plesu";
/** `off` v CACHE_KV: žádný další ples se sám neohlásí. Ohlášený doběhne. */
export const BALL_SWITCH_KEY = "district_ball";

export type BallEnv = Pick<Bindings, "DB" | "CACHE_KV" | "GEMINI_API_KEY" | "AI" | "AI_GATEWAY_URL" | "MATCH_QUEUE"> & OptionalPushKeys;

export interface BallRow {
  id: string;
  place: string;
  status: "announced" | "resolving" | "done" | "failed";
  event_date: string;
  season_number: number;
  deadline_at: string;
  resolving_at: string | null;
  vote_until: string | null;
  king_player_id: string | null;
  king_team_id: string | null;
  king_decided_at: string | null;
  report: string | null;
  created_at: string;
}

export interface BallClub {
  team_id: string;
  name: string;
  league_id: string | null;
  village_id: string | null;
  game_date: string | null;
  coach: string | null;
  conv_id: string;
  choice: EventChoice | null;
  raffle_gift: RaffleGift;
  guest: GuestKind | null;
}

/** Plesy, na kterých ještě zbývá něco udělat (až do vyhlášení krále). */
export async function openBalls(db: D1Database): Promise<BallRow[]> {
  const rows = await db.prepare(
    "SELECT * FROM district_events WHERE kind = 'ball' AND (status IN ('announced', 'resolving') OR (status = 'done' AND king_decided_at IS NULL)) ORDER BY id",
  ).all<BallRow>();
  return rows.results;
}

export async function loadBall(db: D1Database, eventId: string): Promise<BallRow | null> {
  return db.prepare("SELECT * FROM district_events WHERE id = ? AND kind = 'ball'").bind(eventId).first<BallRow>();
}

/** Pozvané kluby, které pořád vede člověk. Uvolněný nebo AI klub ples vynechá. */
export async function ballClubs(db: D1Database, eventId: string): Promise<BallClub[]> {
  const rows = await db.prepare(
    `SELECT dt.team_id, dt.conv_id, dt.choice, dt.raffle_gift, dt.guest, t.name, t.league_id, t.village_id, t.game_date,
            (SELECT m.name FROM managers m WHERE m.team_id = t.id LIMIT 1) AS coach
       FROM district_event_teams dt JOIN teams t ON t.id = dt.team_id
      WHERE dt.event_id = ? AND t.user_id IS NOT NULL AND t.user_id != 'ai' ORDER BY dt.team_id`,
  ).bind(eventId).all<BallClub>();
  return rows.results;
}

/**
 * Zpráva výboru klubu, jako příkazy do dávky. Když vlákno mezitím zmizelo, založí se znovu
 * pod stejným id: jediný klub bez konverzace by jinak zastavil ples celého kraje.
 */
export function committeeStmts(db: D1Database, ball: BallRow, club: BallClub, body: string, metadata?: Record<string, unknown>): D1PreparedStatement[] {
  return [
    db.prepare(
      `INSERT INTO conversations (id, team_id, type, title, participant_id, ai_thread_active, pinned, unread_count, last_message_text, last_message_at, created_at)
       SELECT ?1, ?2, 'system', ?3, ?4, 0, 0, 0, '', strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now')
        WHERE NOT EXISTS (SELECT 1 FROM conversations WHERE id = ?1)`,
    ).bind(club.conv_id, club.team_id, BALL_COMMITTEE, `${EVENT_PARTICIPANT_PREFIX}${ball.id}`),
    ...systemMessageStmts(db, club.conv_id, BALL_COMMITTEE, body, true, metadata),
  ];
}

export interface BallGuests {
  sponsor: { sponsorId: number; name: string; company: string } | null;
  mayor: { officialId: string; villageId: string; name: string } | null;
}

/** Koho může klub pozvat ke stolu: majitel firmy hlavního sponzora a starosta obce. */
export async function loadGuests(db: D1Database, teamId: string): Promise<BallGuests> {
  const row = await db.prepare(
    `SELECT t.village_id, sc.sponsor_id, sc.sponsor_name FROM teams t
       LEFT JOIN sponsor_contracts sc ON sc.team_id = t.id AND sc.status = 'active' AND sc.category = 'main' AND sc.sponsor_id IS NOT NULL
      WHERE t.id = ? ORDER BY sc.signed_at DESC LIMIT 1`,
  ).bind(teamId).first<{ village_id: string | null; sponsor_id: number | null; sponsor_name: string | null }>();
  const [owner, officials] = await Promise.all([
    row?.sponsor_id ? ensureSponsorOwner(db, row.sponsor_id) : null,
    row?.village_id ? ensureVillageOfficials(db, row.village_id) : [],
  ]).catch((e) => { logger.warn({ module: M, teamId }, "hosté na ples", e); return [null, []] as const; });
  const mayor = officials.find((o) => o.role === "starosta");
  return {
    sponsor: owner && row?.sponsor_id ? { sponsorId: row.sponsor_id, name: `${owner.firstName} ${owner.lastName}`, company: row.sponsor_name ?? "" } : null,
    mayor: mayor ? { officialId: mayor.id, villageId: mayor.village_id, name: `${mayor.first_name} ${mayor.last_name}` } : null,
  };
}

/** Kolik posledních domácích zápasů se počítá do návštěvnosti. */
const HOME_MATCHES = 5;

export interface ClubEconomy {
  /** null = klub ještě doma nehrál. */
  averageAttendance: number | null;
  /** Schopnost zaměstnance 0 až 20, null = klub ho nemá. */
  economist: number | null;
  fanLeader: number | null;
}

export async function loadClubEconomy(db: D1Database, teamId: string): Promise<ClubEconomy> {
  const [attendance, staff] = await Promise.all([
    db.prepare(
      `SELECT AVG(attendance) AS average FROM (
         SELECT attendance FROM matches WHERE home_team_id = ? AND status = 'simulated' AND league_id IS NOT NULL AND attendance IS NOT NULL
          ORDER BY simulated_at DESC LIMIT ${HOME_MATCHES})`,
    ).bind(teamId).first<{ average: number | null }>(),
    db.prepare("SELECT * FROM staff_members WHERE team_id = ? AND role IN ('ekonom', 'sef_fanklubu')").bind(teamId).all<StaffEffectRow>(),
  ]);
  const skill = (role: "ekonom" | "sef_fanklubu") => {
    const row = staff.results.find((s) => s.role === role);
    return row ? rowEffectiveness(row, role) : null;
  };
  return { averageAttendance: attendance?.average ?? null, economist: skill("ekonom"), fanLeader: skill("sef_fanklubu") };
}
