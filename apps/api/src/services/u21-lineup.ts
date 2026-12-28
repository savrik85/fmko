/**
 * Sestava U21 podle přání trenéra: pevná formace, nejvýš pět hráčů, kteří mají nastoupit
 * v základu, a jestli se hraje na výsledek, nebo mají dostat šanci všichni. Zbytek doplní
 * automat (packages/shared/src/auto-lineup.ts). Platí do odvolání, takže trenér nemusí nic
 * dělat před každým kolem.
 *
 * Kdo z U21 odejde (áčko, přestup, věk), z výběru zmizí sám: výběr se vždy čte proti kádru.
 */

import {
  AUTO_FORMATIONS, MAX_MUST_PLAY, previewAutoEleven, type AutoLineupRules, type U21Priority,
} from "@okresni-masina/shared";
import { mostFamiliarFormation, readFamiliarity } from "../engine/chemistry";
import { getAbsentPlayersMap } from "../events/match-absences";
import { logger } from "../lib/logger";
import { currentSeasonSql } from "../lib/season";
import { loadRecentShare } from "../season/playing-time";
import type { ServiceError } from "./lineup";

/** Proč hráč v příštím zápase nenastoupí. */
export type U21Absence = "injury" | "suspension" | "leave" | "excuse";

const ABSENCE_LABEL: Record<U21Absence, string> = {
  injury: "zranění", suspension: "stopka", leave: "volno", excuse: "omluvenka",
};

export interface U21SquadMember {
  id: string;
  firstName: string;
  lastName: string;
  age: number;
  position: string;
  rating: number;
  absence: U21Absence | null;
}

export interface U21LineupView {
  /** null = formaci vybírá automat podle hráčů. */
  formation: string | null;
  mustPlay: string[];
  priority: U21Priority;
  /** Na co je tým zvyklý, při shodě ji automat upřednostní. */
  usualFormation: string | null;
  match: { scheduledAt: string; opponent: string } | null;
  /** `recentShare` = jaký díl zápasů za poslední čtyři týdny odehrál, 0 až 1. */
  squad: Array<U21SquadMember & { recentShare: number }>;
}

export interface U21Match { calendarId: string; scheduledAt: string; gameDate: string }

function parseIds(raw: string): string[] {
  const ids: unknown = JSON.parse(raw);
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

const PRIORITIES: readonly U21Priority[] = ["result", "chances"];

async function readRules(db: D1Database, u21TeamId: string): Promise<{ formation: string | null; mustPlay: string[]; priority: U21Priority }> {
  const row = await db.prepare("SELECT formation, must_play, priority FROM u21_lineup_rules WHERE team_id = ?")
    .bind(u21TeamId).first<{ formation: string | null; must_play: string; priority: U21Priority }>();
  return { formation: row?.formation ?? null, mustPlay: row ? parseIds(row.must_play) : [], priority: row?.priority ?? "result" };
}

/**
 * Pravidla pro skládání sestavy na zápas. Jen U21 klubu, který vede člověk: áčko si sestavu
 * skládá samo a po odchodu trenéra hraje rezerva zase podle automatu. Chyba zápas nezastaví.
 */
export async function lineupRulesForMatch(db: D1Database, teamId: string): Promise<AutoLineupRules> {
  try {
    const team = await db.prepare("SELECT game_date AS gameDate FROM teams WHERE id = ? AND team_type = 'u21' AND user_id <> 'ai'")
      .bind(teamId).first<{ gameDate: string | null }>();
    if (!team) return {};
    const rules = await readRules(db, teamId);
    if (rules.priority !== "chances" || !team.gameDate) return rules;
    return { ...rules, recentShare: await loadRecentShare(db, teamId, team.gameDate.slice(0, 10)) };
  } catch (e) {
    logger.warn({ module: "u21-lineup" }, `přání k sestavě U21 ${teamId}, skládá automat`, e);
    return {};
  }
}

async function u21TeamOf(db: D1Database, clubId: string): Promise<{ id: string; leagueId: string | null; gameDate: string | null } | null> {
  return db.prepare("SELECT id, league_id AS leagueId, game_date AS gameDate FROM teams WHERE parent_team_id = ? AND team_type = 'u21'")
    .bind(clubId).first<{ id: string; leagueId: string | null; gameDate: string | null }>();
}

/** Kádr U21 a kdo z něj v daném zápase nemůže. Bez zápasu platí dnešní stav. */
export async function u21Squad(db: D1Database, u21TeamId: string, match: U21Match | null): Promise<U21SquadMember[]> {
  const daysToMatch = match
    ? Math.max(0, Math.round((new Date(match.scheduledAt).getTime() - new Date(match.gameDate).getTime()) / 86_400_000))
    : 0;
  const [players, injuries, excused] = await Promise.all([
    db.prepare(
      `SELECT id, first_name, last_name, age, position, overall_rating, suspended_matches FROM players
        WHERE team_id = ? AND (status IS NULL OR status = 'active') ORDER BY overall_rating DESC`,
    ).bind(u21TeamId).all<{
      id: string; first_name: string; last_name: string; age: number; position: string; overall_rating: number | null; suspended_matches: number | null;
    }>(),
    // Do zápasu se zranění každou noc o den zkrátí. Kdo se do té doby uzdraví, nastoupí.
    db.prepare(
      "SELECT player_id, osobni_volno FROM injuries WHERE days_remaining > ? AND player_id IN (SELECT id FROM players WHERE team_id = ?)",
    ).bind(daysToMatch, u21TeamId).all<{ player_id: string; osobni_volno: number }>(),
    match
      ? getAbsentPlayersMap(db, u21TeamId, { matchKey: match.calendarId, isFriendly: false, scheduledAt: match.scheduledAt, gameDate: match.gameDate })
      : new Map<string, unknown>(),
  ]);
  const onLeave = new Map(injuries.results.map((r) => [r.player_id, r.osobni_volno === 1]));
  const absenceOf = (id: string, suspended: number | null): U21Absence | null => {
    if ((suspended ?? 0) > 0) return "suspension";
    if (onLeave.has(id)) return onLeave.get(id) ? "leave" : "injury";
    return excused.has(id) ? "excuse" : null;
  };
  return players.results.map((p) => ({
    id: p.id, firstName: p.first_name, lastName: p.last_name, age: p.age, position: p.position,
    rating: p.overall_rating ?? 0, absence: absenceOf(p.id, p.suspended_matches),
  }));
}

/** U21 klubu, její nejbližší zápas (nebo null) a kádr s tím, kdo v něm nemůže. null = klub U21 nemá. */
export async function u21NextMatch(db: D1Database, clubId: string) {
  const team = await u21TeamOf(db, clubId);
  if (!team) return null;
  const next = team.leagueId ? await db.prepare(
    `SELECT sc.id AS calendarId, sc.scheduled_at AS scheduledAt, opponent.name AS opponent
       FROM season_calendar sc
       JOIN matches m ON m.calendar_id = sc.id AND ?1 IN (m.home_team_id, m.away_team_id)
       JOIN teams opponent ON opponent.id = CASE WHEN m.home_team_id = ?1 THEN m.away_team_id ELSE m.home_team_id END
      WHERE sc.league_id = ?2 AND sc.status = 'scheduled' AND ${currentSeasonSql()}
      ORDER BY julianday(sc.scheduled_at) LIMIT 1`,
  ).bind(team.id, team.leagueId).first<{ calendarId: string; scheduledAt: string; opponent: string }>() : null;
  const match = next && { ...next, gameDate: team.gameDate ?? next.scheduledAt };
  return { team, match, squad: await u21Squad(db, team.id, match) };
}

/** Všechno, co karta Sestava U21 potřebuje. null = klub U21 nemá. */
export async function u21LineupView(db: D1Database, clubId: string): Promise<U21LineupView | null> {
  const next = await u21NextMatch(db, clubId);
  if (!next) return null;
  const { team, match, squad } = next;
  // Minuty ke dni zápasu, ať náhled sedí s tím, co před ním složí hra.
  const day = (match?.scheduledAt ?? team.gameDate)?.slice(0, 10);
  const [rules, familiarity, recentShare] = await Promise.all([
    readRules(db, team.id), readFamiliarity(db, team.id), day ? loadRecentShare(db, team.id, day) : {} as Record<string, number>,
  ]);
  const here = new Set(squad.map((p) => p.id));
  return {
    formation: rules.formation,
    mustPlay: rules.mustPlay.filter((id) => here.has(id)),
    priority: rules.priority,
    usualFormation: mostFamiliarFormation(familiarity.formation),
    match: match && { scheduledAt: match.scheduledAt, opponent: match.opponent },
    squad: squad.map((p) => ({ ...p, recentShare: recentShare[p.id] ?? 0 })),
  };
}

/** Uloží přání trenéra. Prázdný výběr a `formation: null` = skládá automat jako dřív, bez `priority` zůstane, co platí. */
export async function saveU21Lineup(db: D1Database, clubId: string, body: unknown): Promise<{ ok: true } | ServiceError> {
  const { formation = null, mustPlay, priority = null } = (body ?? {}) as { formation?: unknown; mustPlay?: unknown; priority?: unknown };
  if (formation !== null && !(AUTO_FORMATIONS as readonly unknown[]).includes(formation)) {
    return { ok: false, status: 400, error: "Neplatná formace." };
  }
  if (!Array.isArray(mustPlay) || mustPlay.some((id) => typeof id !== "string") || new Set(mustPlay).size !== mustPlay.length) {
    return { ok: false, status: 400, error: "Neplatný výběr hráčů." };
  }
  if (mustPlay.length > MAX_MUST_PLAY) {
    return { ok: false, status: 400, error: `Vybrat jde nejvýš ${MAX_MUST_PLAY} hráčů.` };
  }
  if (priority !== null && !(PRIORITIES as readonly unknown[]).includes(priority)) {
    return { ok: false, status: 400, error: "Neplatná volba, jak se má hrát." };
  }
  const team = await u21TeamOf(db, clubId);
  if (!team) return { ok: false, status: 404, error: "Klub nemá U21." };

  const playing = team.leagueId ? await db.prepare(`SELECT 1 AS ok FROM season_calendar sc WHERE sc.league_id = ? AND sc.status = 'lineup_locked' AND ${currentSeasonSql()} LIMIT 1`)
    .bind(team.leagueId).first<{ ok: number }>() : null;
  if (playing) return { ok: false, status: 409, error: "Kolo U21 se už hraje, sestavu teď změnit nejde." };

  const chosen = await db.prepare(
    `SELECT position FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active') AND id IN (SELECT value FROM json_each(?))`,
  ).bind(team.id, JSON.stringify(mustPlay)).all<{ position: string }>();
  if (chosen.results.length !== mustPlay.length) {
    return { ok: false, status: 400, error: "Někdo z vybraných už v U21 není. Obnov stránku a vyber znovu." };
  }
  if (chosen.results.filter((p) => p.position === "GK").length > 1) {
    return { ok: false, status: 400, error: "Brankáře můžeš vybrat jen jednoho." };
  }
  await db.prepare(
    `INSERT INTO u21_lineup_rules (team_id, formation, must_play, priority) VALUES (?1, ?2, ?3, COALESCE(?4, 'result'))
     ON CONFLICT(team_id) DO UPDATE SET formation = excluded.formation, must_play = excluded.must_play,
       priority = COALESCE(?4, u21_lineup_rules.priority), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
  ).bind(team.id, formation, JSON.stringify(mustPlay), priority).run();
  return { ok: true };
}

/** „Jan Novák, Petr Malý a Jiří Kos“ */
export function joinNames(names: string[]): string {
  return names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} a ${names.at(-1)}`;
}

/**
 * Věta o sestavě do upozornění den před zápasem: kdo z vybraných nastoupí a kdo nemůže.
 * Bez výběru skládá sestavu automat.
 */
export async function u21LineupSentence(db: D1Database, u21TeamId: string, match: U21Match): Promise<string> {
  const automatic = "Sestava se složí sama.";
  const rules = await lineupRulesForMatch(db, u21TeamId);
  if (!rules.mustPlay?.length) return rules.formation ? `Hraje se ${rules.formation}, sestava se složí sama.` : automatic;
  const [squad, familiarity] = await Promise.all([u21Squad(db, u21TeamId, match), readFamiliarity(db, u21TeamId)]);
  const chosen = squad.filter((p) => rules.mustPlay!.includes(p.id));
  if (!chosen.length) return automatic;

  // Dva hráče stejného příjmení odliší křestní jméno.
  const nameOf = (p: U21SquadMember) => (squad.some((o) => o.id !== p.id && o.lastName === p.lastName) ? `${p.firstName} ${p.lastName}` : p.lastName);
  const starting = new Set(previewAutoEleven(
    squad.map((p) => ({ ...p, available: !p.absence })), mostFamiliarFormation(familiarity.formation), rules,
  ).picks.map((p) => p.playerId));
  const playing = chosen.filter((p) => starting.has(p.id)).map(nameOf);
  const missing = chosen.filter((p) => p.absence).map((p) => `${nameOf(p)} (${ABSENCE_LABEL[p.absence!]})`);
  return [
    playing.length ? `V základu: ${joinNames(playing)}.` : null,
    missing.length ? `Nemůže: ${joinNames(missing)}.` : null,
  ].filter(Boolean).join(" ") || automatic;
}
