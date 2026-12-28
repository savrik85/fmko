/**
 * Vlastní reputace U21 (`teams.reputation` jejího týmu): jaké má klub jméno mezi mladými.
 * Hýbou jí výsledky U21 a kluci, kteří se prosadili v áčku, a rozhoduje o tom, kdo do 21 let
 * do klubu půjde (docs/superpowers/specs/2026-12-28-u21-coach-design.md, oddíl 7).
 * Klub bez U21 nic nezíská ani neztratí.
 */
import { logger } from "../lib/logger";
import { appliedDelta, applyReputationDelta, gainFactor, reputationBaseline, seasonPlaceDelta, type ReputationEntry } from "../lib/reputation";
import { calculateStandings } from "../stats/standings";
import type { AgencyFactor } from "../transfers/player-agency";
import { applyStreakReputation, LOSS_STREAK, lossStreakEntry, winMilestone, winStreakEntry } from "./reputation-sources";

const M = "u21-reputation";

export const U21_REPUTATION = { start: 45, graduateGain: 2, graduateMatches: 5, u21Matches: 5, minMinutes: 45, graduatesPerSeason: 3 } as const;

/** Do kolika let hráč hledí na to, jaké jméno má U21 klubu. */
export const YOUTH_MAX_AGE = 21;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Body šance, že volný hráč nebo hráč od skauta do 21 let kývne. */
export function signingFactor(rep: number | null): number {
  return rep === null ? 0 : clamp(Math.round((rep - U21_REPUTATION.start) * 0.4), -8, 12);
}

/** Zájem hráče do 21 let o přestup nebo hostování. Klub bez U21 i klub mimo hru se bere jako 45. */
export function interestPull(buyer: number | null, seller: number | null): number {
  return clamp(Math.round(((buyer ?? U21_REPUTATION.start) - (seller ?? U21_REPUTATION.start)) * 0.25), -8, 8);
}

/** Kolikrát víc dětí přijde do akademie. */
export function academyDraw(rep: number | null): number {
  return rep === null ? 1 : clamp(1 + (rep - U21_REPUTATION.start) / 100, 0.85, 1.3);
}

/** Zájem žáka jiné akademie. Když jeden z klubů U21 nemá, rozhoduje jen to, jestli ji má (viz `poachBaseInterest`). */
export function poachPull(to: number | null, from: number | null): number {
  return to === null || from === null ? 0 : clamp(Math.round((to - from) * 0.4), -12, 12);
}

/** Reputace U21 podle předaných id, bere id klubu i jeho U21. Klub bez U21 v mapě chybí. */
export async function loadU21Reputations(db: D1Database, clubIds: string[]): Promise<Map<string, number>> {
  if (clubIds.length === 0) return new Map();
  const rows = await db.prepare(
    `SELECT t.id, y.reputation FROM teams t JOIN teams y ON y.team_type = 'u21' AND t.id IN (y.id, y.parent_team_id)
      WHERE t.id IN (${clubIds.map(() => "?").join(",")})`,
  ).bind(...clubIds).all<{ id: string; reputation: number }>()
    .catch((e) => { logger.warn({ module: M }, "reputace U21 klubů", e); return { results: [] as { id: string; reputation: number }[] }; });
  return new Map(rows.results.map((r) => [r.id, r.reputation]));
}

/** Faktor „Dorost“ při podpisu hráče do 21 let. U staršího a u klubu bez U21 žádný není. */
export async function youthSigningFactor(db: D1Database, clubId: string, age: number): Promise<AgencyFactor[]> {
  if (age > YOUTH_MAX_AGE) return [];
  const reputation = (await loadU21Reputations(db, [clubId])).get(clubId);
  if (reputation === undefined) return [];
  const value = signingFactor(reputation);
  return [{
    name: "Dorost", value,
    detail: value >= 6 ? "Vaše U21 má mezi kluky jméno" : value > 0 ? "O vaší U21 slyšel dobré věci" : value < 0 ? "O vaší U21 slyšel jen to horší" : "Vaše U21 mu nic neříká",
  }];
}

/** Po zápase U21: série výher a proher, stejně jako u áčka. Vyprodáno se nepočítá, hřiště mají společné. */
export async function applyU21MatchReputation(db: D1Database, homeTeamId: string, awayTeamId: string): Promise<void> {
  try {
    const now = await db.prepare(
      `SELECT (SELECT MAX(number) FROM seasons WHERE status = 'active') AS season,
              (SELECT game_date FROM teams WHERE id = ?) AS game_date`,
    ).bind(homeTeamId).first<{ season: number | null; game_date: string | null }>();
    // Herní datum, ne dnešek: útlum po měsíci bez úspěchu počítá s ním.
    const gameDate = now?.game_date ?? new Date().toISOString();
    for (const teamId of [homeTeamId, awayTeamId]) await applyStreakReputation(db, teamId, now?.season ?? 1, gameDate, { fans: false });
  } catch (e) {
    logger.warn({ module: M, teamId: homeTeamId }, "série U21 po zápase", e);
  }
}

/** Komu v létě bylo 22, ten v U21 dohrál loni a počítá se. Starší tam mohl být jen na výjimku. */
const GRADUATE_MAX_AGE = 22;

interface Graduate { playerId: string; name: string; scheduledAt: string }

/**
 * Kluci, kteří v sezóně odehráli pátý ligový zápas za áčko a předtím aspoň pět za U21, v pořadí, jak k tomu
 * došlo. Kdo hrál za áčko dřív než za U21, tím se nestane, ani když ho klub na pár zápasů pošle dolů.
 */
async function loadGraduates(db: D1Database, u21TeamId: string, seasonNumber: number): Promise<Graduate[]> {
  const rows = await db.prepare(
    `SELECT s.player_id, p.first_name || ' ' || p.last_name AS name, t.id = y.id AS youth, sc.season_number, sc.scheduled_at
       FROM teams y JOIN teams t ON t.id IN (y.id, y.parent_team_id)
       JOIN match_player_stats s ON s.team_id = t.id AND s.minutes_played >= ?2
       JOIN players p ON p.id = s.player_id AND p.age <= ?3
       JOIN matches m ON m.id = s.match_id AND +m.status = 'simulated'
       JOIN season_calendar sc ON sc.id = m.calendar_id
      WHERE y.id = ?1 AND y.team_type = 'u21'
      ORDER BY sc.scheduled_at, s.player_id`,
  ).bind(u21TeamId, U21_REPUTATION.minMinutes, GRADUATE_MAX_AGE)
    .all<{ player_id: string; name: string; youth: number; season_number: number; scheduled_at: string }>();

  const matches = new Map<string, { youth: number; senior: number }>();
  const graduates: Graduate[] = [];
  for (const row of rows.results) {
    const count = matches.get(row.player_id) ?? { youth: 0, senior: 0 };
    matches.set(row.player_id, count);
    if (row.youth) { count.youth++; continue; }
    count.senior++;
    if (count.senior === U21_REPUTATION.graduateMatches && count.youth >= U21_REPUTATION.u21Matches && row.season_number === seasonNumber) {
      graduates.push({ playerId: row.player_id, name: row.name, scheduledAt: row.scheduled_at });
    }
  }
  return graduates;
}

const graduateEntry = (u21TeamId: string, seasonNumber: number, graduate: Graduate): ReputationEntry => ({
  delta: U21_REPUTATION.graduateGain, source: "u21_graduate", description: `Z U21 do áčka: ${graduate.name}`,
  referenceId: `u21-graduate-s${seasonNumber}-${u21TeamId}-${graduate.playerId}`,
});

const placeEntry = (u21TeamId: string, seasonNumber: number, teams: number, place: number): ReputationEntry => ({
  delta: seasonPlaceDelta(teams, place), source: "season_position", description: `Konečné ${place}. místo v ${seasonNumber}. sezóně`,
  referenceId: `season-${seasonNumber}-rep-${u21TeamId}`,
});

/** Kluci z U21, kteří se prosadili v áčku, nejvýš tři za sezónu. Vrací, kolik jich přibylo teď. */
export async function applyGraduateReputation(db: D1Database, u21TeamId: string, seasonNumber: number, gameDate: string): Promise<number> {
  const graduates = await loadGraduates(db, u21TeamId, seasonNumber);
  if (graduates.length === 0) return 0;
  // Kolik jich už letos je, se bere z historie: kdo mezitím odešel z klubu, místo mezi třemi neuvolní.
  const logged = await db.prepare("SELECT reference_id FROM reputation_log WHERE team_id = ? AND source = 'u21_graduate' AND reference_id LIKE ?")
    .bind(u21TeamId, `u21-graduate-s${seasonNumber}-%`).all<{ reference_id: string }>();
  const done = new Set(logged.results.map((r) => r.reference_id));

  let added = 0;
  for (const graduate of graduates) {
    const { delta, source, description, referenceId } = graduateEntry(u21TeamId, seasonNumber, graduate);
    if (done.has(referenceId)) continue;
    if (done.size + added >= U21_REPUTATION.graduatesPerSeason) break;
    const change = await applyReputationDelta(db, u21TeamId, delta, source, description, { referenceId, gameDate });
    if (change.skipped === null) added++;
  }
  return added;
}

/**
 * Konec sezóny ligy U21: kluci, kteří se prosadili až po posledním pondělí, a body za konečné místo, stejné jako
 * u áčka. Liga, která letos nehrála, nic. Vrací, kolika týmům pohnulo reputací místo.
 */
export async function applyU21SeasonReputation(db: D1Database, leagueId: string, seasonNumber: number, gameDate: string): Promise<number> {
  const standings = await calculateStandings(db, leagueId, seasonNumber);
  if (!standings.some((s) => s.played > 0)) return 0;
  let moved = 0;
  for (const { teamId, pos } of standings) {
    await applyGraduateReputation(db, teamId, seasonNumber, gameDate);
    const { delta, source, description, referenceId } = placeEntry(teamId, seasonNumber, standings.length, pos);
    if (!delta) continue;
    const change = await applyReputationDelta(db, teamId, delta, source, description, { referenceId, gameDate });
    if (change.skipped === null) moved++;
  }
  return moved;
}

interface DatedEntry extends ReputationEntry { gameDate: string }
interface U21Match { season_number: number; scheduled_at: string; home_team_id: string; away_team_id: string; home_score: number; away_score: number }

/** Letošní série, jak by je zápas po zápase připsal `applyStreakReputation`. Loňské zápasy sérii jen nastartují. */
function streakEntries(teamId: string, seasonNumber: number, matches: U21Match[]): DatedEntry[] {
  const entries = new Map<string, DatedEntry>();
  let wins = 0;
  let losses = 0;
  for (const m of matches) {
    const goals = (m.home_score - m.away_score) * (m.home_team_id === teamId ? 1 : -1);
    wins = goals > 0 ? wins + 1 : 0;
    losses = goals < 0 ? losses + 1 : 0;
    if (m.season_number !== seasonNumber) continue;
    const milestone = winMilestone(wins);
    const entry = milestone ? winStreakEntry(teamId, seasonNumber, milestone) : losses >= LOSS_STREAK ? lossStreakEntry(teamId, seasonNumber) : null;
    if (entry && !entries.has(entry.referenceId)) entries.set(entry.referenceId, { ...entry, gameDate: m.scheduled_at });
  }
  return [...entries.values()];
}

/**
 * Jednorázový začátek po nasazení: každá U21 dostane 45 bodů a k nim loňské konečné místo, letošní série a kluky,
 * kteří už hrají za áčko. Co se letos stihlo připsat dřív, se přepíše, ať je celá historie za začátkem. Tým, který už
 * začal, se vynechá, takže přerušené spuštění jde pustit znovu. `dry` jen spočítá, jak to dopadne.
 */
export async function startU21Reputation(db: D1Database, { dry }: { dry: boolean }): Promise<{ teams: number; average: number; lowest: number; highest: number }> {
  const season = (await db.prepare("SELECT MAX(number) AS number FROM seasons WHERE status = 'active'").first<{ number: number | null }>())?.number ?? 1;
  const teams = (await db.prepare(
    `SELECT t.id, t.league_id, t.reputation, COALESCE(
              (SELECT MIN(sc.scheduled_at) FROM season_calendar sc WHERE sc.league_id = t.league_id AND sc.season_number = ?), t.game_date) AS since
       FROM teams t
      WHERE t.team_type = 'u21' AND NOT EXISTS (SELECT 1 FROM reputation_log r WHERE r.team_id = t.id AND r.source = 'u21_start')`,
  ).bind(season).all<{ id: string; league_id: string; reputation: number; since: string }>()).results;
  if (teams.length === 0) return { teams: 0, average: 0, lowest: 0, highest: 0 };

  const matches = (await db.prepare(
    `SELECT sc.season_number, sc.scheduled_at, m.home_team_id, m.away_team_id, m.home_score, m.away_score
       FROM leagues l JOIN season_calendar sc ON sc.league_id = l.id AND sc.season_number >= ? JOIN matches m ON m.calendar_id = sc.id AND +m.status = 'simulated'
      WHERE l.league_type = 'u21' ORDER BY m.simulated_at`,
  ).bind(season - 1).all<U21Match>()).results;
  const logged = new Map((await db.prepare(
    `SELECT r.id, r.reference_id FROM reputation_log r JOIN teams t ON t.id = r.team_id AND t.team_type = 'u21'
      WHERE r.source IN ('season_position', 'streak_win', 'streak_loss', 'u21_graduate') AND r.reference_id IS NOT NULL`,
  ).all<{ id: number; reference_id: string }>()).results.map((r) => [r.reference_id, r.id]));

  const places = new Map<string, ReputationEntry>();
  for (const leagueId of new Set(teams.map((t) => t.league_id))) {
    // Kdo přibyl až letos, loni nehrál a do loňské tabulky nepatří.
    const table = (await calculateStandings(db, leagueId, season - 1)).filter((s) => s.played > 0);
    table.forEach(({ teamId }, i) => places.set(teamId, placeEntry(teamId, season - 1, table.length, i + 1)));
  }

  const insert = db.prepare(
    `INSERT INTO reputation_log (team_id, old_value, new_value, delta, raw_delta, source, description, reference_id, game_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const values: number[] = [];
  for (const team of teams) {
    const place = places.get(team.id);
    const graduates = (await loadGraduates(db, team.id, season)).slice(0, U21_REPUTATION.graduatesPerSeason);
    const thisSeason = [
      ...streakEntries(team.id, season, matches.filter((m) => m.home_team_id === team.id || m.away_team_id === team.id)),
      ...graduates.map((g) => ({ ...graduateEntry(team.id, season, g), gameDate: g.scheduledAt > team.since ? g.scheduledAt : team.since })),
    ].sort((a, b) => a.gameDate.localeCompare(b.gameDate));
    const entries: DatedEntry[] = place?.delta ? [{ ...place, gameDate: team.since }, ...thisSeason] : thisSeason;

    let value: number = U21_REPUTATION.start;
    const shift = value - team.reputation;
    const rows = [insert.bind(team.id, team.reputation, value, shift, shift, "u21_start", "Začátek vlastní reputace U21", `u21-rep-start-${team.id}`, team.since)];
    for (const e of entries) {
      const applied = appliedDelta(value, e.delta);
      const next = clamp(value + applied, 0, 100);
      rows.push(insert.bind(team.id, value, next, applied, e.delta, e.source, e.description, e.referenceId, e.gameDate));
      value = next;
    }
    values.push(value);
    if (dry) continue;
    const replaced = entries.map((e) => logged.get(e.referenceId)).filter((id) => id !== undefined);
    await db.batch([
      ...replaced.map((id) => db.prepare("DELETE FROM reputation_log WHERE id = ?").bind(id)),
      ...rows,
      db.prepare("UPDATE teams SET reputation = MAX(0, MIN(100, reputation + ?)) WHERE id = ?").bind(value - team.reputation, team.id),
    ]);
  }
  const average = Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) / 10;
  const result = { teams: values.length, average, lowest: Math.min(...values), highest: Math.max(...values) };
  if (!dry) logger.info({ module: M }, `vlastní reputace U21 začala u ${result.teams} týmů, průměr ${average}`);
  return result;
}

/** Stupně reputace U21, stejné hranice jako u klubu (`REPUTATION_TIERS`). Jen slova pro stránku Reputace. */
const TIERS = [
  { key: "legenda", min: 85, label: "Vyhlášená U21", note: "Mladí z celého okresu chtějí k vám." },
  { key: "respektovany", min: 70, label: "Respektovaná U21", note: "Kdo to chce ve fotbale někam dotáhnout, zkouší to u vás." },
  { key: "znamy", min: 55, label: "Známá U21", note: "Mezi mladými má dobré jméno." },
  { key: "prumerny", min: 40, label: "Průměrná U21", note: "Mladí o ní nemluví ani špatně, ani dobře." },
  { key: "prehlizeny", min: 25, label: "Přehlížená U21", note: "Mladí radši zkoušejí jiné kluby." },
  { key: "neznamy", min: 0, label: "Neznámá U21", note: "Mladí o ní nevědí." },
] as const;

export interface U21ReputationView {
  reputation: number;
  tier: { key: string; label: string; note: string };
  /** Body šance, že hráč do 21 let kývne, a o kolik procent víc dětí přijde do akademie. */
  effects: { signing: number; academyPct: number };
  /** Pod tohle ji měsíc bez úspěchu nesrazí. */
  baseline: number;
  /** Kolik ze zisku se započítá, čím výš, tím míň. */
  gainFactor: number;
  /** Od nejnovějšího. `rawDelta` je zisk před krácením. Začátek nemá ani jedno, od něj se teprve počítá. */
  history: Array<{ delta: number | null; rawDelta: number | null; newValue: number; source: string; description: string; gameDate: string }>;
}

/** Podklady stránky Reputace pro U21 klubu. `null`, když ji klub nemá. */
export async function loadU21ReputationView(db: D1Database, clubId: string): Promise<U21ReputationView | null> {
  const team = await db.prepare(
    `SELECT t.id, t.reputation, v.size AS village_size FROM teams t LEFT JOIN villages v ON v.id = t.village_id
      WHERE t.parent_team_id = ? AND t.team_type = 'u21'`,
  ).bind(clubId).first<{ id: string; reputation: number; village_size: string | null }>();
  if (!team) return null;
  const { mapVillageSize } = await import("./finance-processor");
  const rows = await db.prepare(
    `SELECT delta, raw_delta, new_value, source, description, COALESCE(game_date, created_at) AS game_date FROM reputation_log
      WHERE team_id = ?1 AND id >= COALESCE((SELECT MAX(id) FROM reputation_log WHERE team_id = ?1 AND source = 'u21_start'), 0)
      ORDER BY id DESC LIMIT 20`,
  ).bind(team.id).all<{ delta: number; raw_delta: number; new_value: number; source: string; description: string; game_date: string }>();
  const { key, label, note } = TIERS.find((t) => team.reputation >= t.min) ?? TIERS[TIERS.length - 1];
  return {
    reputation: team.reputation,
    tier: { key, label, note },
    effects: { signing: signingFactor(team.reputation), academyPct: Math.round((academyDraw(team.reputation) - 1) * 100) },
    baseline: reputationBaseline(mapVillageSize(team.village_size ?? "village")),
    gainFactor: gainFactor(team.reputation),
    history: rows.results.map((r) => ({
      delta: r.source === "u21_start" ? null : r.delta,
      rawDelta: r.source === "u21_start" ? null : r.raw_delta,
      newValue: r.new_value,
      source: r.source,
      // Útlum je společný s klubem a mluví o klubu.
      description: r.source === "decay" ? "Měsíc bez úspěchu, o U21 se přestává mluvit" : r.description,
      gameDate: r.game_date,
    })),
  };
}
