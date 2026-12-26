/**
 * Sdílená logika pro generátorové absence (Práce/Osobní/Zdraví/Jiné).
 * Jeden zdroj pravdy — /next-match, apply-preset, POST /lineup, player detail.
 * Match-runner má vlastní inline variantu s rozšířeným reportingem.
 */

import { absenceSeedForMatch } from "../lib/seed";
import { generateAbsences, hracProAbsenci } from "./absence";
import { createRng } from "../generators/rng";
import { logger } from "../lib/logger";
import { currentSeasonSql } from "../lib/season";
import { nactiIncidentniKontext, pridejIncidentniAbsence } from "../incidents/absence-hracu";

export interface MatchContext {
  /** calendar_id pro ligu, match.id pro friendly */
  matchKey: string;
  isFriendly: boolean;
  /** ISO string */
  scheduledAt: string;
  /** ISO string — game_date týmu */
  gameDate: string;
}

/** Najdi match kontext podle calendarId (ligu) nebo match.id (přátelák). */
export async function resolveMatchContext(
  db: D1Database,
  teamId: string,
  calendarOrMatchId: string,
): Promise<MatchContext | null> {
  const team = await db.prepare("SELECT game_date FROM teams WHERE id = ?")
    .bind(teamId).first<{ game_date: string | null }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "team query", e); return null; });
  if (!team?.game_date) return null;

  const cal = await db.prepare("SELECT scheduled_at FROM season_calendar WHERE id = ?")
    .bind(calendarOrMatchId).first<{ scheduled_at: string }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "calendar query", e); return null; });
  if (cal) {
    return { matchKey: calendarOrMatchId, isFriendly: false, scheduledAt: cal.scheduled_at, gameDate: team.game_date };
  }

  const friendly = await db.prepare(
    "SELECT created_at FROM matches WHERE id = ? AND calendar_id IS NULL AND (home_team_id = ? OR away_team_id = ?)",
  ).bind(calendarOrMatchId, teamId, teamId).first<{ created_at: string }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "friendly query", e); return null; });
  if (friendly) {
    return { matchKey: calendarOrMatchId, isFriendly: true, scheduledAt: friendly.created_at, gameDate: team.game_date };
  }
  return null;
}

export interface AbsencePlayerInfo {
  reason: string;
  category: string;
  emoji: string;
  smsText: string;
}

/**
 * Omluvenky, které už odešly do skupiny zápasu „⚽ vs …“: hráč → text jeho „ne“.
 * null = ke kolu ještě žádná zpráva neodešla, platí los.
 *
 * Los jde po kádru seřazeném podle hodnocení, hráč po hráči. Nový hráč (hostování,
 * přestup) posune pořadí a všem pod ním připadnou cizí losy: Linhartova omluvenka
 * „Došel mi benzín uprostřed lesa“ pak patřila Veselému a zápas by hrál bez lidí,
 * kteří psali, že přijdou (Chlumany 2026-11-08). Co trenér viděl v kabině, platí.
 */
export async function recordedExcuses(db: D1Database, teamId: string, matchKey: string): Promise<Map<string, string> | null> {
  const r = await db.prepare(
    `SELECT m.sender_id, m.body, json_extract(m.metadata, '$.response') AS response
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id = ? AND c.type = 'squad_group' AND m.sender_type = 'player'
        AND json_extract(m.metadata, '$.calendarId') = ?
      ORDER BY julianday(m.sent_at)`,
  ).bind(teamId, matchKey).all<{ sender_id: string; body: string; response: string | null }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "omluvenky z kabiny", e); return null; });
  if (!r || r.results.length === 0) return null;
  // Platí poslední odpověď hráče: trenér ho v kabině může přemluvit („přijdu“ po „nemůžu“,
  // messaging/squad-talk.ts persuadeAbsentees). Časy jsou v D1 ve dvou formátech, proto julianday.
  const out = new Map<string, string>();
  for (const row of r.results) {
    if (row.response === "no") out.set(row.sender_id, row.body);
    else if (row.response === "yes") out.delete(row.sender_id);
  }
  return out;
}

/**
 * Kdo chybí: bez zpráv v kabině podle losu, se zprávami podle nich. Omluvenky
 * z incidentů (výslech, soud…) platí vždycky, do kabiny se nepíšou.
 * Popis omluvenky (důvod, emoji) se vezme z losu podle textu, jinak obecný.
 */
export function settleAbsences<T extends AbsencePlayerInfo>(
  generated: ReadonlyMap<string, T>,
  recorded: ReadonlyMap<string, string> | null,
  squadIds: readonly string[],
  fallback: (smsText: string) => T = (smsText) => ({ reason: "Omluvenka", category: "personal", emoji: "📩", smsText }) as T,
): Map<string, T> {
  if (!recorded) return new Map(generated);
  const out = new Map([...generated].filter(([, a]) => a.category === "incident"));
  const byText = new Map([...generated.values()].map((a) => [a.smsText, a]));
  for (const id of squadIds) {
    const text = recorded.get(id);
    if (text === undefined || out.has(id)) continue;
    out.set(id, byText.get(text) ?? fallback(text));
  }
  return out;
}

/**
 * Načte district týmu (rural/urban/undefined). Sdílené — každé volání `generateAbsences`
 * MUSÍ předat district, jinak envFilter v absence generátoru vybere jiný pool výmluv
 * pro stejný seed → divergence mezi SMS a simulací pro stejný (match, team, phase).
 */
export async function fetchTeamDistrict(
  db: D1Database,
  teamId: string,
): Promise<string | undefined> {
  const row = await db.prepare(
    "SELECT v.district FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?",
  ).bind(teamId).first<{ district: string }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "district query", e); return null; });
  return row?.district ?? undefined;
}

/**
 * Klubová dodávka: 0-0.45 útlum absencí z dojíždění plus prostá informace, jestli klub
 * dodávku vůbec má (to potřebuje situace "zabavený řidičák", které nevadí útlum, ale to,
 * že hráč nemá jak se dostat na venkovní zápas). Sdílené — každé volání `generateAbsences`
 * MUSÍ předat stejné hodnoty, jinak divergence SMS vs. simulace pro stejný seed.
 */
export async function fetchTeamCommuteMod(
  db: D1Database,
  teamId: string,
): Promise<{ mod: number; maDodavku: boolean }> {
  const row = await db.prepare(
    "SELECT team_van, team_van_condition FROM equipment WHERE team_id = ?",
  ).bind(teamId).first<{ team_van: number; team_van_condition: number }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "van query", e); return null; });
  if (!row || !row.team_van) return { mod: 0, maDodavku: false };
  const { calculateEffects } = await import("../equipment/equipment-generator");
  const mod = calculateEffects(
    { team_van: row.team_van },
    { team_van_condition: row.team_van_condition ?? 50 },
  ).commuteAbsenceMod;
  return { mod, maDodavku: true };
}

/**
 * Hraje tenhle tým venku? `matchKey` je u ligy calendar_id, u poháru a přáteláku id zápasu,
 * proto se hledá přes obojí. Pohárové zápasy nežijí v `matches`, ale v `cup_matches`
 * (`home_cup_team_id`/`away_cup_team_id` → `cup_teams.id`, teprve `cup_teams.team_id` je
 * skutečný tým) — bez zvláštní větve by dotaz na `matches` u poháru vždycky selhal na
 * fallback a `isAway` by byla navždy false. Když zápas nenajdeme vůbec, vracíme false —
 * los pak dopadne stejně jako před zavedením venkovní větve, což je bezpečnější než hádat.
 */
export async function venkovniZapas(
  db: D1Database,
  teamId: string,
  matchKey: string,
): Promise<boolean> {
  const row = await db.prepare(
    "SELECT home_team_id FROM matches WHERE (calendar_id = ? OR id = ?) AND (home_team_id = ? OR away_team_id = ?) LIMIT 1",
  ).bind(matchKey, matchKey, teamId, teamId).first<{ home_team_id: string }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "venkovni zapas query", e); return null; });
  if (row) return row.home_team_id !== teamId;

  // Velkoklub bez reálného týmu (cup_teams.team_id IS NULL) nemá hráče ani absence,
  // ale buildMatchPlayers mu volá kontextDojizdeni s `cup_teams.id` místo teams.id
  // (cup.ts simulateCupTie), proto porovnáváme teamId proti oběma identifikátorům.
  const cupRow = await db.prepare(
    `SELECT cm.home_cup_team_id, cth.team_id AS home_real_team_id,
            cm.away_cup_team_id, cta.team_id AS away_real_team_id
       FROM cup_matches cm
       LEFT JOIN cup_teams cth ON cth.id = cm.home_cup_team_id
       LEFT JOIN cup_teams cta ON cta.id = cm.away_cup_team_id
      WHERE cm.id = ?`,
  ).bind(matchKey).first<{
    home_cup_team_id: string | null; home_real_team_id: string | null;
    away_cup_team_id: string | null; away_real_team_id: string | null;
  }>().catch((e) => { logger.warn({ module: "match-absences" }, "venkovni zapas cup query", e); return null; });
  if (!cupRow) return false;
  if (cupRow.home_cup_team_id === teamId || cupRow.home_real_team_id === teamId) return false;
  if (cupRow.away_cup_team_id === teamId || cupRow.away_real_team_id === teamId) return true;
  return false;
}

/**
 * Jediný zdroj pravdy pro dojíždění do losu absencí. Všech šest míst, kde se los spouští,
 * si musí vzít hodnoty odsud — tři samostatné dotazy by se dřív nebo později rozešly.
 */
export async function kontextDojizdeni(
  db: D1Database,
  teamId: string,
  matchKey: string,
): Promise<{ commuteMod: number; maDodavku: boolean; isAway: boolean }> {
  const [van, isAway] = await Promise.all([
    fetchTeamCommuteMod(db, teamId),
    venkovniZapas(db, teamId, matchKey),
  ]);
  return { commuteMod: van.mod, maDodavku: van.maDodavku, isAway };
}

/**
 * Které fáze losu absencí už manažer smí vidět. Řídí se tím, kdy hráči píšou do skupiny:
 * den předem odpoví všichni (výmluvy „den předem“), ranní omluvenky „v den zápasu“ přijdou
 * až ráno. Kdyby je sestava ukázala už den předem, hráč by v chatu psal „přijdu“ a v sestavě
 * byl škrtnutý s výmluvou „dneska…“.
 *
 * Přátelák má `daysUntilMatch` vždy 0, takže vidí obě fáze hned.
 */
export function visibleAbsencePhases(daysUntilMatch: number): Array<"day_before" | "match_day"> {
  if (daysUntilMatch > 1) return [];
  if (daysUntilMatch === 1) return ["day_before"];
  return ["day_before", "match_day"];
}

/**
 * Hráči, kteří se ve skupině zápasu omluvili už den předem („ne“). Ranní omluvenka v den
 * zápasu jde všem ostatním: kdo den předem napsal „přijdu“, si to ráno může rozmyslet.
 * Dřív se vynechával každý, kdo den předem napsal cokoli. Den předem ale píše celý kádr,
 * takže ranní omluvenka skoro nikdy nedošla a hráč chyběl bez jediné zprávy.
 *
 * Chybu dotazu nepolyká: bez seznamu by ranní SMS dostali i ti, kdo se už omluvili.
 */
export async function playersExcusedDayBefore(
  db: D1Database,
  conversationId: string,
): Promise<Set<string>> {
  const rows = await db.prepare(
    "SELECT sender_id FROM messages WHERE conversation_id = ? AND sender_type = 'player' AND json_extract(metadata, '$.response') = 'no'",
  ).bind(conversationId).all<{ sender_id: string }>();
  return new Set(rows.results.map((r) => r.sender_id));
}

/**
 * Vrátí Map<playerId, info> pro hráče absentní z generátoru (ne injury/suspension).
 * Prázdná mapa pokud je zápas vzdálenější než den a není přátelák.
 * Den před zápasem jen výmluvy „den předem“, viz `visibleAbsencePhases`.
 */
export async function getAbsentPlayersMap(
  db: D1Database,
  teamId: string,
  ctx: MatchContext,
): Promise<Map<string, AbsencePlayerInfo>> {
  const matchDate = new Date(ctx.scheduledAt);
  const gameDate = new Date(ctx.gameDate);
  const daysUntilMatch = ctx.isFriendly
    ? 0
    : Math.max(0, Math.round((matchDate.getTime() - gameDate.getTime()) / 86400000));
  const phases = visibleAbsencePhases(daysUntilMatch);
  if (phases.length === 0) return new Map();

  const [playersRes, injRes, district] = await Promise.all([
    db.prepare(
      "SELECT p.id, p.team_id, p.first_name, p.last_name, p.age, p.life_context, p.personality, p.physical, p.commute_km, p.suspended_matches, p.is_celebrity, p.overall_rating FROM players p WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active') ORDER BY p.overall_rating DESC",
    ).bind(teamId).all<Record<string, unknown>>()
      .catch((e) => { logger.warn({ module: "match-absences" }, "players query", e); return { results: [] as Record<string, unknown>[] }; }),
    db.prepare(
      "SELECT player_id FROM injuries WHERE days_remaining > 0 AND player_id IN (SELECT id FROM players WHERE team_id = ?)",
    ).bind(teamId).all<{ player_id: string }>()
      .catch((e) => { logger.warn({ module: "match-absences" }, "injuries query", e); return { results: [] as { player_id: string }[] }; }),
    fetchTeamDistrict(db, teamId),
  ]);

  const injuredIds = new Set(injRes.results.map((r) => r.player_id));
  const healthyPlayers = playersRes.results.filter((r) => !injuredIds.has(r.id as string) && !((r.suspended_matches as number) > 0));

  const incKontext = await nactiIncidentniKontext(db, teamId, ctx.scheduledAt);
  const absenceSquad = healthyPlayers.map((row) => hracProAbsenci(row, incKontext.druhy.get(row.id as string)));

  const friendlyMultiplier = ctx.isFriendly ? 1.8 : undefined;
  const { commuteMod, maDodavku, isAway } = await kontextDojizdeni(db, teamId, ctx.matchKey);
  // Počasí dne zápasu — stejná hodnota do obou fází i do simulace, jinak
  // omluvenka mluví o jiném počasí než zápas. Termín bereme z kontextu:
  // `matchKey` je u přáteláku id zápasu, které kalendář nezná.
  const { resolveWeatherForDate } = await import("../season/season-weather");
  const { weather, temperature } = (await resolveWeatherForDate(db, ctx.scheduledAt)) ?? {};
  const dayBeforeRng = createRng(absenceSeedForMatch({ matchKey: ctx.matchKey, teamId, phase: "day_before" }));
  const matchDayRng = createRng(absenceSeedForMatch({ matchKey: ctx.matchKey, teamId, phase: "match_day" }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dayBeforeAbs = generateAbsences(dayBeforeRng as any, absenceSquad, { timing: "day_before", district, friendlyMultiplier, commuteMod, maDodavku, isAway, weather, temperature });
  // Každá fáze má vlastní seed, takže vynechání ranní fáze los „den předem“ neposune.
  const matchDayAbs = phases.includes("match_day")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? generateAbsences(matchDayRng as any, absenceSquad, { timing: "match_day", district, friendlyMultiplier, commuteMod, maDodavku, isAway, weather, temperature })
    : [];
  const seen = new Set<number>();
  const absences = pridejIncidentniAbsence(
    [...dayBeforeAbs, ...matchDayAbs].filter((a) => {
      if (seen.has(a.playerIndex)) return false;
      seen.add(a.playerIndex);
      return true;
    }),
    healthyPlayers.map((r) => r.id as string), incKontext.absence, "day_before",
  );

  const map = new Map<string, AbsencePlayerInfo>();
  for (const a of absences) {
    const playerId = healthyPlayers[a.playerIndex]?.id as string | undefined;
    if (!playerId) continue;
    map.set(playerId, {
      reason: a.reason,
      category: a.category,
      emoji: a.emoji,
      smsText: a.smsText,
    });
  }
  const recorded = await recordedExcuses(db, teamId, ctx.matchKey);
  return settleAbsences(map, recorded, healthyPlayers.map((r) => r.id as string));
}

/** Tenká wrapper pokud stačí jen ID set (používá apply-preset a POST /lineup). */
export async function getAbsentPlayerIds(
  db: D1Database,
  teamId: string,
  ctx: MatchContext,
): Promise<Set<string>> {
  const map = await getAbsentPlayersMap(db, teamId, ctx);
  return new Set(map.keys());
}

/**
 * Najde nejbližší relevantní zápas pro tým (pro player detail).
 * Priority: friendly lineups_open → nejbližší scheduled ligový.
 */
export async function findUpcomingMatchContext(
  db: D1Database,
  teamId: string,
): Promise<MatchContext | null> {
  const team = await db.prepare("SELECT league_id, game_date FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null; game_date: string | null }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "team lookup", e); return null; });
  if (!team?.game_date) return null;

  const friendly = await db.prepare(
    `SELECT id, created_at FROM matches
     WHERE (home_team_id = ? OR away_team_id = ?) AND status = 'lineups_open' AND calendar_id IS NULL
     ORDER BY created_at ASC LIMIT 1`,
  ).bind(teamId, teamId).first<{ id: string; created_at: string }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "friendly lookup", e); return null; });
  if (friendly) {
    return { matchKey: friendly.id, isFriendly: true, scheduledAt: friendly.created_at, gameDate: team.game_date };
  }

  if (!team.league_id) return null;
  // Nejstarší NEODEHRANÉ kolo (status='scheduled'). Bez filtru scheduled_at >= game_date —
  // ten by přeskočil kola, která herní kalendář předběhl (cron je nestihl odsimulovat),
  // a ukazoval by budoucí kolo místo nejbližšího nedohraného. status='scheduled' už sám
  // zaručuje, že kolo není odehrané. Jen aktuální sezóna ligy: neodehraná kola starších sezón
  // v kalendáři zůstávají a bez filtru by vyhrála ona.
  const cal = await db.prepare(
    `SELECT id, scheduled_at FROM season_calendar WHERE league_id = ? AND status = 'scheduled' AND ${currentSeasonSql("season_calendar")} ORDER BY scheduled_at ASC LIMIT 1`,
  ).bind(team.league_id).first<{ id: string; scheduled_at: string }>()
    .catch((e) => { logger.warn({ module: "match-absences" }, "calendar lookup", e); return null; });
  if (!cal) return null;
  return { matchKey: cal.id, isFriendly: false, scheduledAt: cal.scheduled_at, gameDate: team.game_date };
}
