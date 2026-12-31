/**
 * Match API routes — absence, lineup, simulace, výsledky.
 */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { requireAdmin, requireTeamOwnership } from "../auth/middleware";
import { getSession, getTokenFromRequest } from "../auth/session";
import { logger } from "../lib/logger";
import { loadMatchLook } from "../lib/match-look";
import { mustSeason } from "../lib/season";
import { STAND_COLUMNS, standFacilities, type StandSide } from "../stadium/stands-model";
import { pragueDay } from "../golden-carp/calendar";
import { carpNow } from "../golden-carp/clock";
import { teamCarpMatches } from "../golden-carp/view";
import { cupKickoffIso, pragueKickoffIso } from "../lib/match-tick-schedule";
import { loadSquadSchedule } from "../veterans/view";

const matchesRouter = new Hono<{ Bindings: Bindings }>();

matchesRouter.use("/teams/:teamId/*", requireTeamOwnership);
// matchesRouter je v index.ts připojený dřív než gameRouter, jehož kontrola admina by
// na zdejší admin routy nikdy nedošla (handler odpoví první).
matchesRouter.use("/admin/*", requireAdmin);

function uuid(): string { return crypto.randomUUID(); }

// GET /api/teams/:teamId/match-preview/:matchId — detailed match preview with team comparison
matchesRouter.get("/teams/:teamId/match-preview/:matchId", async (c) => {
  const teamId = c.req.param("teamId");
  const matchId = c.req.param("matchId");

  // Get match info
  const match = await c.env.DB.prepare(
    `SELECT m.*, sc.scheduled_at, sc.game_week
     FROM matches m LEFT JOIN season_calendar sc ON m.calendar_id = sc.id
     WHERE m.id = ?`
  ).bind(matchId).first<Record<string, unknown>>();
  if (!match) return c.json({ error: "Match not found" }, 404);

  const homeId = match.home_team_id as string;
  const awayId = match.away_team_id as string;

  // Get both teams with village info
  const [homeTeam, awayTeam] = await Promise.all([
    c.env.DB.prepare("SELECT t.*, v.name as village_name FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?")
      .bind(homeId).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT t.*, v.name as village_name FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?")
      .bind(awayId).first<Record<string, unknown>>(),
  ]);
  if (!homeTeam || !awayTeam) return c.json({ error: "Team not found" }, 404);

  const isLocalDerby = !!homeTeam.village_id && homeTeam.village_id === awayTeam.village_id;

  // Get league standings for positions + form
  const leagueId = match.league_id as string;
  const allTeams = await c.env.DB.prepare("SELECT id FROM teams WHERE league_id = ?").bind(leagueId).all();
  const tIds = allTeams.results.map((t) => t.id as string);
  const ph = tIds.map(() => "?").join(",");
  // Jen aktuální sezóna — league_id se recykluje napříč sezónami, bez filtru by se
  // do pozic i formy počítaly staré odehrané sezóny (vzor viz stats/standings.ts, league.ts).
  const leagueMatches = await c.env.DB.prepare(
    `SELECT m.home_team_id, m.away_team_id, m.home_score, m.away_score
     FROM matches m
     JOIN season_calendar sc ON sc.id = m.calendar_id
     WHERE m.status = 'simulated' AND m.league_id = ?
       AND sc.season_number = (SELECT MAX(season_number) FROM season_calendar WHERE league_id = ?)`
  ).bind(leagueId, leagueId).all().catch((e) => { logger.warn({ module: "matches" }, "fetch league matches for preview", e); return { results: [] }; });

  // Calculate standings
  const stats: Record<string, { w: number; d: number; l: number; gf: number; ga: number; form: string[] }> = {};
  for (const tid of tIds) stats[tid] = { w: 0, d: 0, l: 0, gf: 0, ga: 0, form: [] };
  for (const m of leagueMatches.results) {
    const hid = m.home_team_id as string, aid = m.away_team_id as string;
    const hs = m.home_score as number, as_ = m.away_score as number;
    if (!stats[hid] || !stats[aid]) continue;
    stats[hid].gf += hs; stats[hid].ga += as_; stats[aid].gf += as_; stats[aid].ga += hs;
    if (hs > as_) { stats[hid].w++; stats[hid].form.push("W"); stats[aid].l++; stats[aid].form.push("L"); }
    else if (hs < as_) { stats[aid].w++; stats[aid].form.push("W"); stats[hid].l++; stats[hid].form.push("L"); }
    else { stats[hid].d++; stats[hid].form.push("D"); stats[aid].d++; stats[aid].form.push("D"); }
  }

  const { leaguePositions, toRankedMatch } = await import("../stats/standings-order");
  const posMap = leaguePositions(tIds, leagueMatches.results.map(toRankedMatch));

  // Get players + managers for both teams
  const [homePlayers, awayPlayers, homeManager, awayManager] = await Promise.all([
    c.env.DB.prepare("SELECT id, first_name, last_name, age, position, overall_rating, physical FROM players WHERE team_id = ? AND (status IS NULL OR status != 'released') ORDER BY CASE position WHEN 'GK' THEN 0 WHEN 'DEF' THEN 1 WHEN 'MID' THEN 2 WHEN 'FWD' THEN 3 END, overall_rating DESC")
      .bind(homeId).all(),
    c.env.DB.prepare("SELECT id, first_name, last_name, age, position, overall_rating, physical FROM players WHERE team_id = ? AND (status IS NULL OR status != 'released') ORDER BY CASE position WHEN 'GK' THEN 0 WHEN 'DEF' THEN 1 WHEN 'MID' THEN 2 WHEN 'FWD' THEN 3 END, overall_rating DESC")
      .bind(awayId).all(),
    c.env.DB.prepare("SELECT name, avatar FROM managers WHERE team_id = ? LIMIT 1")
      .bind(homeId).first<{ name: string; avatar: string }>().catch((e) => { logger.warn({ module: "matches" }, "fetch home manager", e); return null; }),
    c.env.DB.prepare("SELECT name, avatar FROM managers WHERE team_id = ? LIMIT 1")
      .bind(awayId).first<{ name: string; avatar: string }>().catch((e) => { logger.warn({ module: "matches" }, "fetch away manager", e); return null; }),
  ]);

  const mapTeam = (team: Record<string, unknown>, players: typeof homePlayers, manager: { name: string; avatar: string } | null) => {
    const tid = team.id as string;
    const s = stats[tid] || { w: 0, d: 0, l: 0, gf: 0, ga: 0, form: [] };
    return {
      id: tid,
      name: team.name as string,
      primaryColor: team.primary_color as string || "#2D5F2D",
      secondaryColor: team.secondary_color as string || "#FFFFFF",
      badgePattern: team.badge_pattern as string || "shield",
      isAi: team.user_id === "ai",
      isPlayer: tid === teamId,
      position: posMap.get(tid) ?? 0,
      points: s.w * 3 + s.d,
      played: s.w + s.d + s.l,
      wins: s.w, draws: s.d, losses: s.l,
      goalsFor: s.gf, goalsAgainst: s.ga,
      form: s.form.slice(-5),
      trainingType: team.training_type as string | null,
      manager: manager ? { name: manager.name, avatar: JSON.parse(manager.avatar) } : null,
      squad: players.results.map((p) => {
        const phys = typeof p.physical === "string" ? JSON.parse(p.physical) : (p.physical || {});
        return {
          id: p.id as string,
          name: `${p.first_name} ${p.last_name}`,
          position: p.position as string,
          rating: p.overall_rating as number,
          age: p.age as number,
          height: phys.height as number | undefined,
          weight: phys.weight as number | undefined,
          foot: (phys.preferredFoot as string) || "right",
        };
      }),
      avgRating: players.results.length > 0
        ? Math.round(players.results.reduce((sum, p) => sum + (p.overall_rating as number), 0) / players.results.length)
        : 0,
      squadSize: players.results.length,
    };
  };

  // Stadium of home team (where the match is played) — efektivní kapacita včetně tribun
  const stadium = await c.env.DB.prepare(
    `SELECT capacity, ${STAND_COLUMNS}, vip_box, pitch_condition, pitch_type, pitch_moisture FROM stadiums WHERE team_id = ?`
  ).bind(homeId).first<{ capacity: number; vip_box: number | null; pitch_condition: number; pitch_type: string; pitch_moisture: number } & Partial<Record<StandSide | "stand_ext_capacity", number | null>>>().catch((e) => { logger.warn({ module: "matches" }, "fetch stadium for preview", e); return null; });
  const { calculateFacilityEffects: calcFxPreview } = await import("../stadium/stadium-generator");
  const previewCapacity = stadium ? stadium.capacity + calcFxPreview({ ...standFacilities(stadium), vip_box: stadium.vip_box ?? 0 }).capacityBonus : 0;

  // Weather forecast
  const { forecastForMatch } = await import("../season/season-weather");
  const schedAt = (match.scheduled_at ?? match.created_at) as string | null;
  // Ze stejného zdroje jako simulace — předpověď musí předpovídat.
  const forecast = await forecastForMatch(
    c.env.DB, (match.calendar_id as string | null) ?? null, schedAt ?? "", matchId,
  );

  // Tipy k sestavě — co podmínky udělají se hrou. Radí, nerozhodují.
  const { tacticHints: buildHints } = await import("../engine/tactic-hints");
  const savedTactic = (await c.env.DB.prepare(
    "SELECT tactic FROM lineups WHERE team_id = ? AND is_auto = 0 ORDER BY submitted_at DESC, id ASC LIMIT 1"
  ).bind(teamId).first<{ tactic: string }>()
    .catch((e) => { logger.warn({ module: "matches" }, "taktika k tipům", e); return null; }))?.tactic ?? null;
  const homeEquip = await c.env.DB.prepare("SELECT winter_gear, winter_gear_condition FROM equipment WHERE team_id = ?")
    .bind(teamId).first<{ winter_gear: number; winter_gear_condition: number }>()
    .catch((e) => { logger.warn({ module: "matches" }, "zimní výbava k tipům", e); return null; });
  const tacticHints = buildHints({
    weather: forecast.expected,
    pitchCondition: stadium?.pitch_condition ?? null,
    pitchMoisture: (stadium?.pitch_moisture as number | undefined) ?? null,
    tactic: savedTactic,
    weatherResist: homeEquip
      ? (homeEquip.winter_gear ?? 0) * ((homeEquip.winter_gear_condition ?? 50) / 100) * 0.15
      : 0,
  });

  // Kurzy sázkové kanceláře, pokud jsou na tenhle zápas vypsané.
  // Na vlastní zápas se sázet nedá, takže je to čistě informace — jak tým vidí
  // kancelář. Chybějící kurzy nejsou chyba: lístek se vypisuje jen na nejbližší
  // kolo a jen v ligách, kde se hraje.
  const kurzyRows = await c.env.DB.prepare(
    `SELECT selection, odds_x100, label FROM bet_odds
      WHERE match_id = ? AND market = '1x2'`
  ).bind(matchId).all<{ selection: string; odds_x100: number; label: string }>()
    .catch((e) => { logger.warn({ module: "matches" }, "kurzy k náhledu zápasu", e); return { results: [] }; });

  const kurzy = kurzyRows.results.length === 3
    ? {
        home: kurzyRows.results.find((r) => r.selection === "1")?.odds_x100 ?? null,
        draw: kurzyRows.results.find((r) => r.selection === "X")?.odds_x100 ?? null,
        away: kurzyRows.results.find((r) => r.selection === "2")?.odds_x100 ?? null,
      }
    : null;

  return c.json({
    matchId,
    round: match.round,
    scheduledAt: schedAt,
    isHome: homeId === teamId,
    isLocalDerby,
    home: mapTeam(homeTeam, homePlayers, homeManager),
    away: mapTeam(awayTeam, awayPlayers, awayManager),
    venue: {
      name: (homeTeam.stadium_name as string) || `Hřiště ${homeTeam.name}`,
      capacity: previewCapacity,
      pitchCondition: stadium?.pitch_condition ?? 50,
      pitchType: stadium?.pitch_type ?? "natural",
    },
    weather: {
      icon: forecast.icon,
      expected: forecast.expected,
      temperature: forecast.temperature,
      description: forecast.description,
    },
    // Tipy k sestavě podle podmínek. Počítají se z konstant enginu, takže při
    // přeladění balancu se posunou s ním a nezačnou radit nesmysly.
    tacticHints,
    odds: kurzy,
  });
});

// GET /api/teams/:teamId/cup-preview/:cupMatchId — preview pohárového zápasu (síla kádrů + počasí).
// Pohár má oddělené tabulky; forma/pozice se nepočítají (pohár není liga, velkoklub nemá tabulku).
// Vrací stejný tvar jako match-preview, aby FE komponenty fungovaly beze změny.
matchesRouter.get("/teams/:teamId/cup-preview/:cupMatchId", async (c) => {
  const teamId = c.req.param("teamId");
  const cupMatchId = c.req.param("cupMatchId");

  const cm = await c.env.DB.prepare(
    `SELECT cm.id, cm.round, cm.scheduled_at, cm.home_cup_team_id, cm.away_cup_team_id, cc.total_rounds
     FROM cup_matches cm JOIN cup_competitions cc ON cc.id = cm.cup_id WHERE cm.id = ?`
  ).bind(cupMatchId).first<{ id: string; round: number; scheduled_at: string | null; home_cup_team_id: string | null; away_cup_team_id: string | null; total_rounds: number }>()
    .catch((e) => { logger.warn({ module: "matches" }, "fetch cup match for preview", e); return null; });
  if (!cm || !cm.home_cup_team_id || !cm.away_cup_team_id) return c.json({ error: "Cup match not found" }, 404);

  // Postaví PreviewTeam pro jednu stranu — reálný tým (players + barvy z teams) nebo velkoklub (cup_club_players).
  const buildSide = async (cupTeamId: string) => {
    const ct = await c.env.DB.prepare("SELECT id, team_id, name, strength, primary_color FROM cup_teams WHERE id = ?")
      .bind(cupTeamId).first<{ id: string; team_id: string | null; name: string; strength: number; primary_color: string | null }>();
    if (!ct) return null;
    let realTeam: { primary_color: string | null; secondary_color: string | null; badge_pattern: string | null; stadium_name: string | null } | null = null;
    let squad: Array<{ position: string; overall_rating: number; age: number }> = [];
    if (ct.team_id) {
      realTeam = await c.env.DB.prepare("SELECT primary_color, secondary_color, badge_pattern, stadium_name FROM teams WHERE id = ?")
        .bind(ct.team_id).first<{ primary_color: string | null; secondary_color: string | null; badge_pattern: string | null; stadium_name: string | null }>();
      const rows = await c.env.DB.prepare("SELECT position, overall_rating, age FROM players WHERE team_id = ? AND (status IS NULL OR status != 'released')")
        .bind(ct.team_id).all<{ position: string; overall_rating: number; age: number }>().catch(() => ({ results: [] as { position: string; overall_rating: number; age: number }[] }));
      squad = rows.results;
    } else {
      const rows = await c.env.DB.prepare("SELECT position, overall_rating, age FROM cup_club_players WHERE cup_team_id = ?")
        .bind(ct.id).all<{ position: string; overall_rating: number; age: number }>().catch(() => ({ results: [] as { position: string; overall_rating: number; age: number }[] }));
      squad = rows.results;
    }
    // Slabé předkolové týmy (a velkokluby, jimž se ještě lazy nevygeneroval kádr) nemají rozepsané
    // hráče — jen celkovou sílu (cup_teams.strength). Bez tohohle by preview v pruzích obrana/útok/věk
    // ukázalo nuly (viz IMG_4532 — soupeř s ratingem 6 měl BRA/OBR/ZÁL/ÚTO/VĚK = 0). Nahradíme
    // reprezentativní jedenáctkou o síle ~ strength, aby pruhy odpovídaly reálné síle soupeře.
    const realSquadSize = squad.length;
    if (squad.length === 0) {
      const layout = ["GK", "DEF", "DEF", "DEF", "DEF", "MID", "MID", "MID", "MID", "FWD", "FWD"];
      squad = layout.map((position) => ({ position, overall_rating: ct.strength, age: 26 }));
    }
    const avgRating = squad.length ? Math.round(squad.reduce((s, p) => s + p.overall_rating, 0) / squad.length) : ct.strength;
    return {
      ct,
      team: {
        id: ct.team_id ?? "", // velkoklub nemá reálné id → "" (FE ho pak nelinkuje)
        name: ct.name,
        primaryColor: realTeam?.primary_color ?? ct.primary_color ?? "#2D5F2D",
        secondaryColor: realTeam?.secondary_color ?? "#FFFFFF",
        badgePattern: realTeam?.badge_pattern ?? "shield",
        position: 0, points: 0, played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0,
        form: [] as string[], // pohár není liga → bez formy
        avgRating,
        squadSize: realSquadSize,
        squad: squad.map((p) => ({ age: p.age, position: p.position, rating: p.overall_rating })),
        isPlayer: ct.team_id === teamId,
      },
      stadiumName: realTeam?.stadium_name ?? null,
    };
  };

  const [home, away] = await Promise.all([buildSide(cm.home_cup_team_id), buildSide(cm.away_cup_team_id)]);
  if (!home || !away) return c.json({ error: "Cup team not found" }, 404);

  // Pohár nemá season_calendar, ale počasí je vlastnost dne — bere se stejně.
  const { resolveWeatherForDate } = await import("../season/season-weather");
  const { describeWeather } = await import("../season/weather");
  const dayW = await resolveWeatherForDate(c.env.DB, cm.scheduled_at as string);
  const forecast = {
    expected: dayW?.weather ?? "cloudy",
    temperature: dayW?.temperature ?? 12,
    ...describeWeather(dayW?.weather ?? "cloudy", cupMatchId),
  };
  const { roundName } = await import("../cup/cup");

  return c.json({
    matchId: cm.id,
    round: null,
    isCup: true,
    roundName: roundName(cm.round, cm.total_rounds),
    scheduledAt: cupKickoffIso(cm.scheduled_at as string | null),
    isHome: home.ct.team_id === teamId,
    isLocalDerby: false,
    home: home.team,
    away: away.team,
    venue: {
      name: home.stadiumName || `Hřiště ${home.team.name}`,
      capacity: 0, pitchCondition: 50, pitchType: "natural",
    },
    weather: {
      icon: forecast.icon,
      expected: forecast.expected,
      temperature: forecast.temperature,
      description: forecast.description,
    },
  });
});

/** Fáze play-off turnaje P-Mobile pro názvy zápasů („Turnaj P-Mobile, čtvrtfinále"). */
const TOURNAMENT_STAGE_NAME: Record<string, string> = { qf: "čtvrtfinále", sf: "semifinále", third: "zápas o 3. místo", final: "finále" };

// GET /api/teams/:teamId/tournament-preview/:matchId — náhled zápasu Turnaje P-Mobile.
// Stejný tvar jako match-preview: kádry, pořadí a forma ze skupiny (nebo ligové fáze), hřiště
// areálu, počasí dne. Kurzy turnaj nemá.
matchesRouter.get("/teams/:teamId/tournament-preview/:matchId", async (c) => {
  const teamId = c.req.param("teamId");
  const matchId = c.req.param("matchId");
  const db = c.env.DB;

  const m = await db.prepare(
    `SELECT m.id, m.tournament_id, m.stage, m.day, m.scheduled_at, m.home_team_id, m.away_team_id, m.venue_id,
            t.name AS tournament_name, v.name AS venue_name, v.capacity AS venue_capacity, v.look AS venue_look
       FROM tournament_matches m
       JOIN tournaments t ON t.id = m.tournament_id
       LEFT JOIN tournament_venues v ON v.id = m.venue_id
      WHERE m.id = ?`
  ).bind(matchId).first<{
    id: string; tournament_id: string; stage: string; day: number; scheduled_at: string; home_team_id: string; away_team_id: string;
    venue_id: string | null; tournament_name: string; venue_name: string | null; venue_capacity: number | null; venue_look: string | null;
  }>().catch((e) => { logger.warn({ module: "matches" }, "fetch tournament match for preview", e); return null; });
  if (!m) return c.json({ error: "Tournament match not found" }, 404);

  const [entries, played] = await Promise.all([
    db.prepare(
      `SELECT e.team_id, e.group_code, t.name, COALESCE(t.reputation, 0) AS reputation
         FROM tournament_entries e JOIN teams t ON t.id = e.team_id WHERE e.tournament_id = ?`
    ).bind(m.tournament_id).all<{ team_id: string; group_code: string | null; name: string; reputation: number }>(),
    db.prepare(
      `SELECT home_team_id, away_team_id, home_score, away_score FROM tournament_matches
        WHERE tournament_id = ? AND stage = 'league' AND status = 'simulated' ORDER BY day`
    ).bind(m.tournament_id).all<{ home_team_id: string; away_team_id: string; home_score: number; away_score: number }>(),
  ]);
  const { computeStandings } = await import("../tournament/draw");
  const groupOf = new Map(entries.results.map((e) => [e.team_id, e.group_code]));

  const buildSide = async (id: string) => {
    const team = await db.prepare("SELECT name, primary_color, secondary_color, badge_pattern FROM teams WHERE id = ?")
      .bind(id).first<{ name: string; primary_color: string | null; secondary_color: string | null; badge_pattern: string | null }>();
    const squad = (await db.prepare("SELECT position, overall_rating, age FROM players WHERE team_id = ? AND (status IS NULL OR status != 'released')")
      .bind(id).all<{ position: string; overall_rating: number; age: number }>()
      .catch((e) => { logger.warn({ module: "matches" }, "squad for tournament preview", e); return { results: [] as Array<{ position: string; overall_rating: number; age: number }> }; })).results;
    // Pořadí a forma: skupina týmu (bez skupin celá ligová fáze), jen zápasy uvnitř ní.
    const members = entries.results.filter((e) => groupOf.get(e.team_id) === groupOf.get(id));
    const inScope = new Set(members.map((e) => e.team_id));
    const scoped = played.results
      .filter((x) => inScope.has(x.home_team_id) && inScope.has(x.away_team_id))
      .map((x) => ({ home: x.home_team_id, away: x.away_team_id, homeScore: x.home_score, awayScore: x.away_score }));
    const table = computeStandings(members.map((e) => ({ id: e.team_id, name: e.name, reputation: e.reputation })), scoped);
    const idx = table.findIndex((r) => r.teamId === id);
    const row = table[idx];
    const form = scoped.filter((x) => x.home === id || x.away === id).map((x) => {
      const mine = x.home === id ? x.homeScore : x.awayScore;
      const theirs = x.home === id ? x.awayScore : x.homeScore;
      return mine > theirs ? "W" : mine < theirs ? "L" : "D";
    });
    return {
      id,
      name: team?.name ?? "",
      primaryColor: team?.primary_color ?? "#2D5F2D",
      secondaryColor: team?.secondary_color ?? "#FFFFFF",
      badgePattern: team?.badge_pattern ?? "shield",
      // Pořadí ve skupině ukazujeme až po prvním odehraném zápasu, před ním by „1. místo" klamalo.
      position: row && row.played > 0 ? idx + 1 : 0,
      points: row?.points ?? 0, played: row?.played ?? 0, wins: row?.won ?? 0, draws: row?.drawn ?? 0, losses: row?.lost ?? 0,
      goalsFor: row?.goalsFor ?? 0, goalsAgainst: row?.goalsAgainst ?? 0,
      form,
      avgRating: squad.length ? Math.round(squad.reduce((sum, p) => sum + p.overall_rating, 0) / squad.length) : 0,
      squadSize: squad.length,
      squad: squad.map((p) => ({ age: p.age, position: p.position, rating: p.overall_rating })),
      isPlayer: id === teamId,
    };
  };
  const [home, away] = await Promise.all([buildSide(m.home_team_id), buildSide(m.away_team_id)]);

  const { resolveWeatherForDate } = await import("../season/season-weather");
  const { describeWeather } = await import("../season/weather");
  const dayW = await resolveWeatherForDate(db, m.scheduled_at);
  const forecast = { expected: dayW?.weather ?? "cloudy", temperature: dayW?.temperature ?? 12, ...describeWeather(dayW?.weather ?? "cloudy", matchId) };
  let pitchType = "natural";
  try {
    pitchType = (JSON.parse(m.venue_look ?? "{}") as { pitch_type?: string }).pitch_type ?? "natural";
  } catch (e) {
    logger.warn({ module: "matches" }, `nečitelný vzhled hřiště zápasu ${matchId}`, e);
  }
  const group = groupOf.get(teamId);
  const label = m.stage === "league"
    ? `${group ? `skupina ${group}, ` : ""}${m.day}. den`
    : TOURNAMENT_STAGE_NAME[m.stage] ?? m.stage;

  return c.json({
    matchId: m.id,
    round: null,
    isCup: false,
    isTournament: true,
    roundName: `${m.tournament_name}, ${label}`,
    scheduledAt: m.scheduled_at,
    isHome: m.home_team_id === teamId,
    isLocalDerby: false,
    home,
    away,
    venue: { id: m.venue_id, name: m.venue_name ?? m.tournament_name, capacity: m.venue_capacity ?? 0, pitchCondition: 100, pitchType },
    weather: { icon: forecast.icon, expected: forecast.expected, temperature: forecast.temperature, description: forecast.description },
  });
});

/**
 * Hranice rozpisu klubu: číslo aktuální (nejvyšší) sezóny jeho ligy a termín posledního
 * kola sezóny předchozí (přáteláky po něm patří k aktuální sezóně). Liga bez rozpisu
 * nebo klub bez ligy: žádné ligové zápasy a všechny přáteláky.
 */
export async function loadScheduleSeasonBounds(
  db: D1Database, leagueId: string | null | undefined,
): Promise<{ seasonNumber: number | null; previousSeasonEnd: string }> {
  if (!leagueId) return { seasonNumber: null, previousSeasonEnd: "" };
  const season = await db.prepare("SELECT MAX(season_number) AS n FROM season_calendar WHERE league_id = ?")
    .bind(leagueId).first<{ n: number | null }>();
  if (season?.n == null) return { seasonNumber: null, previousSeasonEnd: "" };
  const previous = await db.prepare("SELECT MAX(scheduled_at) AS last_at FROM season_calendar WHERE league_id = ? AND season_number < ?")
    .bind(leagueId, season.n).first<{ last_at: string | null }>();
  return { seasonNumber: season.n, previousSeasonEnd: previous?.last_at ?? "" };
}

// GET /api/teams/:teamId/schedule — rozpis zápasů (odehrané + nadcházející)

matchesRouter.get("/teams/:teamId/schedule", async (c) => {
  const teamId = c.req.param("teamId");

  // Get team's league + village size pro promotion price
  const team = await c.env.DB.prepare(
    "SELECT t.name, t.league_id, v.size as village_size FROM teams t LEFT JOIN villages v ON v.id = t.village_id WHERE t.id = ?"
  ).bind(teamId).first<{ name: string; league_id: string | null; village_size: string | null }>();
  if (!team) return c.json({ error: "Team not found" }, 404);
  if (!team.league_id) return c.json({ matches: [], leagueName: "" });

  // Promotion price dle kategorie obce — reuse promoCost logiky
  const { mapVillageSize } = await import("../season/finance-processor");
  const teamCategory = mapVillageSize(team.village_size ?? "village");
  const teamPromotionPrice = promoCost(teamCategory);

  // Get league info
  const league = await c.env.DB.prepare(
    "SELECT l.name, s.number as season_number FROM leagues l JOIN seasons s ON l.season_id = s.id WHERE l.id = ?"
  ).bind(team.league_id).first<{ name: string; season_number: number }>().catch((e) => { logger.warn({ module: "matches" }, "fetch league for schedule", e); return null; });

  // Get all matches involving this team
  // LEFT JOIN na lineups (per-calendar) — pro nadcházející zobrazí explicitně uloženou sestavu
  //
  // Přátelák nemá kolo v kalendáři (calendar_id NULL), takže ho filtr na sezónu kalendáře
  // dřív vyřadil celý a v Rozpisu chyběl. Patří do sezóny, když je až po posledním kole
  // té předchozí: přípravné přáteláky v létě se tak počítají k nové sezóně.
  //
  // Aktuální sezóna ligy a konec té předchozí se zjistí předem dvěma dotazy přes index.
  // Dřív to byly poddotazy vyhodnocované pro každý zápas klubu ve všech sezónách a jeden
  // rozpis četl přes 100 tisíc řádků.
  const bounds = await loadScheduleSeasonBounds(c.env.DB, team.league_id);
  const result = await c.env.DB.prepare(
    `SELECT m.*,
       ht.name as home_name, ht.primary_color as home_color, ht.secondary_color as home_secondary, ht.badge_pattern as home_badge, ht.user_id as home_user_id, ht.village_id as home_village_id,
       at.name as away_name, at.primary_color as away_color, at.secondary_color as away_secondary, at.badge_pattern as away_badge, at.user_id as away_user_id, at.village_id as away_village_id,
       sc.scheduled_at, sc.game_week,
       l.preset_slot, l.is_auto as lineup_is_auto
     FROM matches m
     JOIN teams ht ON m.home_team_id = ht.id
     JOIN teams at ON m.away_team_id = at.id
     LEFT JOIN season_calendar sc ON m.calendar_id = sc.id
     LEFT JOIN lineups l ON l.team_id = ? AND l.calendar_id = COALESCE(m.calendar_id, m.id)
     WHERE (m.home_team_id = ? OR m.away_team_id = ?)
       AND (
         (m.calendar_id IS NOT NULL AND sc.season_number = ?)
         OR (m.calendar_id IS NULL AND m.created_at > ?)
       )
     ORDER BY COALESCE(sc.scheduled_at, m.created_at) ASC`
  ).bind(teamId, teamId, teamId, bounds.seasonNumber, bounds.previousSeasonEnd).all().catch((e) => { logger.warn({ module: "matches" }, "fetch team schedule", e); return { results: [] }; });

  // Default fallback — poslední user-saved lineup (použije se pro zápasy bez explicit per-calendar)
  const defaultLineup = await c.env.DB.prepare(
    "SELECT preset_slot, formation, tactic FROM lineups WHERE team_id = ? AND is_auto = 0 ORDER BY submitted_at DESC, id ASC LIMIT 1"
  ).bind(teamId).first<{ preset_slot: string | null; formation: string; tactic: string }>()
    .catch((e) => { logger.warn({ module: "matches" }, "fetch default lineup for schedule", e); return null; });
  const hasAnyDefaultLineup = !!defaultLineup;
  const defaultPresetSlot = defaultLineup?.preset_slot ?? null;

  const matches = result.results.map((row) => ({
    id: row.id,
    calendarId: row.calendar_id,
    round: row.round,
    status: row.status,
    homeTeamId: row.home_team_id,
    homeName: row.home_name,
    homeColor: row.home_color || "#2D5F2D",
    homeSecondary: row.home_secondary || "#FFFFFF",
    homeBadge: row.home_badge || "shield",
    homeIsAi: row.home_user_id === "ai",
    homeScore: row.home_score,
    awayTeamId: row.away_team_id,
    awayName: row.away_name,
    awayColor: row.away_color || "#2D5F2D",
    awaySecondary: row.away_secondary || "#FFFFFF",
    awayBadge: row.away_badge || "shield",
    awayIsAi: row.away_user_id === "ai",
    awayScore: row.away_score,
    // Přátelák bez výsledku: výkop s ligovým kolem v 18:00 v Praze (created_at nese 16:00 UTC).
    scheduledAt: row.scheduled_at || row.simulated_at
      || (row.calendar_id === null ? pragueKickoffIso(String(row.created_at).slice(0, 10)) : row.created_at),
    gameWeek: row.game_week,
    isFriendly: row.calendar_id === null,
    isCup: false,
    isHome: row.home_team_id === teamId,
    simulatedAt: row.simulated_at,
    promoted: (row.promoted as number | null) === 1,
    promotionCost: (row.promotion_cost as number | null) ?? null,
    promotionBoost: (row.promotion_boost as number | null) ?? 1.0,
    presetSlot: (row.preset_slot as string | null) ?? null,
    hasLineup: row.lineup_is_auto !== null && row.lineup_is_auto === 0, // explicit per-calendar
    isDefaultLineup: (row.lineup_is_auto === null || row.lineup_is_auto !== 0) && hasAnyDefaultLineup, // má fallback default
    defaultPresetSlot, // jaký preset slot má poslední uložená sestava (pro indikaci u "(výchozí)")
    isLocalDerby: !!row.home_village_id && row.home_village_id === row.away_village_id,
    roundName: null as string | null, // jen pro pohár a turnaj (label kola)
    isTournament: false,
    homePens: null as number | null,
    awayPens: null as number | null,
  }));

  // Pohárové zápasy tohoto týmu — pohár má oddělenou strukturu (cup_matches/cup_teams), proto
  // se sem musí dohledat zvlášť (přes cup_teams.team_id) a sloučit do rozpisu. Odlišeno isCup=true.
  try {
    const { roundName } = await import("../cup/cup");
    const cupRows = await c.env.DB.prepare(
      `SELECT cm.id, cm.round, cm.status, cm.scheduled_at, cm.home_score, cm.away_score, cm.home_pens, cm.away_pens,
         cm.home_cup_team_id, cm.promoted, cm.promotion_cost, cm.promotion_boost, cc.total_rounds,
         ht.name AS home_name, ht.primary_color AS home_color, ht.team_id AS home_real_id,
         at.name AS away_name, at.primary_color AS away_color, at.team_id AS away_real_id,
         (SELECT user_id FROM teams WHERE id = ht.team_id) AS home_user_id, (SELECT user_id FROM teams WHERE id = at.team_id) AS away_user_id,
         myct.id AS my_cup_team_id,
         (SELECT COUNT(*) FROM lineups l WHERE l.team_id = ? AND l.calendar_id = cm.id) AS has_lineup
       FROM cup_matches cm
       JOIN cup_competitions cc ON cc.id = cm.cup_id AND cc.season_number = (SELECT MAX(season_number) FROM cup_competitions)
       JOIN cup_teams myct ON myct.cup_id = cm.cup_id AND myct.team_id = ? AND (myct.id = cm.home_cup_team_id OR myct.id = cm.away_cup_team_id)
       JOIN cup_teams ht ON ht.id = cm.home_cup_team_id
       JOIN cup_teams at ON at.id = cm.away_cup_team_id`
    ).bind(teamId, teamId).all().catch((e) => { logger.warn({ module: "matches" }, "fetch cup matches for schedule", e); return { results: [] }; });

    for (const row of cupRows.results) {
      const isHome = row.home_cup_team_id === row.my_cup_team_id;
      matches.push({
        id: row.id as string,
        calendarId: row.id as string, // pohár používá cup_matches.id jako calendarId (jako přátelák match.id)
        round: null, // ne ligové kolo → FE nezobrazí "X. kolo", použije roundName
        status: row.status as string,
        homeTeamId: (row.home_real_id as string | null), // velkoklub nemá reálný tým → null
        homeIsAi: row.home_user_id === "ai",
        homeName: row.home_name as string,
        homeColor: (row.home_color as string) || "#2D5F2D",
        homeSecondary: "#FFFFFF",
        homeBadge: "shield",
        homeScore: row.home_score as number | null,
        awayTeamId: (row.away_real_id as string | null),
        awayIsAi: row.away_user_id === "ai",
        awayName: row.away_name as string,
        awayColor: (row.away_color as string) || "#2D5F2D",
        awaySecondary: "#FFFFFF",
        awayBadge: "shield",
        awayScore: row.away_score as number | null,
        scheduledAt: cupKickoffIso(row.scheduled_at as string | null) ?? "",
        gameWeek: null,
        isFriendly: false,
        isCup: true,
        isHome,
        simulatedAt: null,
        promoted: (row.promoted as number | null) === 1,
        promotionCost: (row.promotion_cost as number | null) ?? null,
        promotionBoost: (row.promotion_boost as number | null) ?? 1.0,
        presetSlot: null,
        hasLineup: (row.has_lineup as number) > 0,
        isDefaultLineup: false,
        defaultPresetSlot,
        isLocalDerby: false,
        // Pohár-specifická pole
        roundName: roundName(row.round as number, row.total_rounds as number),
        isTournament: false,
        homePens: row.home_pens as number | null,
        awayPens: row.away_pens as number | null,
      });
    }
  } catch (e) { logger.warn({ module: "matches" }, "merge cup into schedule", e); }

  // Turnaj P-Mobile — vlastní tabulka tournament_matches, jen běžící ročník (vylosovaný nebo
  // rozehraný). Hraje se na neutrální půdě: isHome jen říká, kdo je v zápisu domácí, propagace
  // ani stánek u turnaje nejsou (viz isTournament na FE).
  try {
    const tournamentRows = await c.env.DB.prepare(
      `SELECT m.id, m.stage, m.day, m.status, m.scheduled_at, m.simulated_at, m.home_team_id, m.away_team_id,
         m.home_score, m.away_score, m.home_pens, m.away_pens, t.name AS tournament_name, e.group_code,
         ht.name AS home_name, ht.primary_color AS home_color, ht.secondary_color AS home_secondary, ht.badge_pattern AS home_badge,
         at.name AS away_name, at.primary_color AS away_color, at.secondary_color AS away_secondary, at.badge_pattern AS away_badge,
         ht.user_id AS home_user_id, at.user_id AS away_user_id,
         (SELECT COUNT(*) FROM lineups l WHERE l.team_id = ? AND l.calendar_id = m.id) AS has_lineup
       FROM tournament_matches m
       JOIN tournaments t ON t.id = m.tournament_id AND t.status IN ('drawn', 'running')
       JOIN teams ht ON ht.id = m.home_team_id
       JOIN teams at ON at.id = m.away_team_id
       LEFT JOIN tournament_entries e ON e.tournament_id = m.tournament_id AND e.team_id = ?
       WHERE m.home_team_id = ? OR m.away_team_id = ?`
    ).bind(teamId, teamId, teamId, teamId).all().catch((e) => { logger.warn({ module: "matches" }, "fetch tournament matches for schedule", e); return { results: [] }; });

    for (const row of tournamentRows.results) {
      const stage = row.stage as string;
      const label = stage === "league"
        ? `${row.group_code ? `skupina ${row.group_code}, ` : ""}${row.day}. den`
        : TOURNAMENT_STAGE_NAME[stage] ?? stage;
      matches.push({
        id: row.id as string,
        calendarId: row.id as string, // turnaj používá tournament_matches.id jako calendarId (stejně jako pohár)
        round: null,
        status: row.status as string,
        homeTeamId: row.home_team_id as string,
        homeName: row.home_name as string,
        homeIsAi: row.home_user_id === "ai",
        homeColor: (row.home_color as string) || "#2D5F2D",
        homeSecondary: (row.home_secondary as string) || "#FFFFFF",
        homeBadge: (row.home_badge as string) || "shield",
        homeScore: row.home_score as number | null,
        awayTeamId: row.away_team_id as string,
        awayName: row.away_name as string,
        awayIsAi: row.away_user_id === "ai",
        awayColor: (row.away_color as string) || "#2D5F2D",
        awaySecondary: (row.away_secondary as string) || "#FFFFFF",
        awayBadge: (row.away_badge as string) || "shield",
        awayScore: row.away_score as number | null,
        scheduledAt: (row.scheduled_at as string | null) ?? "",
        gameWeek: null,
        isFriendly: false,
        isCup: false,
        isHome: row.home_team_id === teamId,
        simulatedAt: row.simulated_at as string | null,
        promoted: false,
        promotionCost: null,
        promotionBoost: 1.0,
        presetSlot: null,
        hasLineup: (row.has_lineup as number) > 0,
        isDefaultLineup: false,
        defaultPresetSlot,
        isLocalDerby: false,
        roundName: `${row.tournament_name}, ${label}`,
        isTournament: true,
        homePens: row.home_pens as number | null,
        awayPens: row.away_pens as number | null,
      });
    }
  } catch (e) { logger.warn({ module: "matches" }, "merge tournament into schedule", e); }

  // Vánoční halový turnaj má vlastní zápas i vlastní soupisku, proto jde zvlášť a ne mezi `matches`
  // (z těch se bere propagace, sestava i klubový web).
  const carpMatches = await teamCarpMatches(c.env.DB, teamId)
    .catch((e) => { logger.warn({ module: "matches" }, "fetch golden carp matches for schedule", e); return []; });

  // Zápasy výběru veteránů mojí ligy: nehraje je klub, ale jeho hráči v nich nastupují.
  const veterans = await loadSquadSchedule(c.env.DB, teamId)
    .catch((e) => { logger.warn({ module: "matches" }, "fetch veteran matches for schedule", e); return null; });

  // Přeřaď celý rozpis chronologicky (pohár a turnaj se vloží mezi ligová kola dle data)
  matches.sort((a, b) => String(a.scheduledAt ?? "").localeCompare(String(b.scheduledAt ?? "")));

  return c.json({
    leagueName: league?.name ?? "Liga",
    season: mustSeason(league?.season_number),
    matches,
    carpMatches,
    carpDay: pragueDay(await carpNow(c.env)),
    veterans,
    promotionPrice: teamPromotionPrice,
  });
});

// POST /api/teams/:teamId/matches/:matchId/promote — zaplatit propagaci nadcházejícího domácího zápasu
const PROMO_BOOST = 1.25;
const PROMO_HEADLINES: string[] = [
  "{team} láká na zápas (soupeř: {opp})",
  "{team} pálí do propagace, čeká se plný plot",
  "Přijďte! {team} vs {opp}",
  "Plakáty, rozhlas, tlampače: {team} zve na fotbal",
  "{team}: „Doma nás hrát uvidíte jen tehdy, když přijdete!“",
  "Na sloupech visí {team} vs {opp}",
  "Kdo nepřijde, ten to uslyší v hospodě: {team} vs {opp}",
  "{team} zve sousedy, příbuzné i psy",
];
const PROMO_BODIES: string[] = [
  "Obec: {village}. Akce: plakáty všude. {team} zve na domácí zápas a soupeřem je {opp}. Vedení klubu nešetří ani na hlášeních v obecním rozhlase. „Stánek s pivem bude připravený, gril rozpálený a tribuna zametená,“ hlásí pořadatelé.",
  "{team} tentokrát sází na reklamu. Než dorazí {opp}, visí plakáty na každé druhé zastávce a v obchodě se o zápase mluví víc než o cenách másla. Pořadatelé chystají židle navíc.",
  "„Takový zápas si nenecháme ujít,“ stojí na plakátech, které vylepil {team}. Přijede {opp} a pozvánka platí pro všechny, kdo mají rádi fotbal, klobásu nebo aspoň čerstvý vzduch.",
  "V obci {village} je rušno. {team} rozjel kampaň, v hospodě leží letáky na každém stole a místní rozhlas hlásí výkop dvakrát denně. Soupeř: {opp}.",
  "Letáky u hřiště, na zastávkách i za stěrači. {team} chce plný plot a {opp} má poznat, co je domácí prostředí. Čeká se vyšší návštěva než obvykle.",
  "Kdo si v obci {village} ještě nevšiml, že se hraje, asi nevychází z domu. {team} polepil, co se dalo, a zve na zápas. Hostem je {opp}.",
  "Místní rozhlas má novou znělku a za ní pozvánku na fotbal. {team} zve na zápas, přijede {opp}. „Hlavně přijďte včas, klobás je omezený počet,“ vzkazují od okénka.",
  "Děti roznášely letáky po schránkách a dostaly za to limonádu. {team} čeká, že na zápas dorazí víc lidí než obvykle. Soupeř: {opp}.",
];

// Pohárová varianta — v poháru hraje vesnický klub o postup, propagace má jiný náboj.
const CUP_PROMO_HEADLINES: string[] = [
  "{team} zve na pohár: {round}, soupeř {opp}",
  "Pohárový svátek: {team} vs {opp}",
  "{team} láká na pohár ({round})",
  "Plakáty po celé obci: {team} hraje {round}",
  "{team}: „Pohár se hraje jednou, přijďte všichni!“",
  "Vyhraj, nebo jdi domů: {team} vs {opp}",
  "Pohár je tady ({round}) a {team} chce plný plot",
];
const CUP_PROMO_BODIES: string[] = [
  "Obec: {village}. Na každém sloupu plakát, {team} zve na pohár a soupeřem je {opp}. Rozhlas hlásí od rána, stánek bude posílený a tribuna vydrhnutá. „Takový zápas si tady nezahrajeme každou sezónu,“ říkají pořadatelé.",
  "Pohár umí přivést soupeře, který sem normálně nezavítá. Tentokrát je to {opp}. {team} proto rozjel propagaci naplno: rozhlas, plakáty v hospodě i u obchodu a pozvánka pro celou obec.",
  "„Na pohár se chodí,“ stojí na plakátech, které vylepil {team}. Přijede {opp}. Gril bude rozpálený, sud vychlazený a hřiště nalajnované.",
  "V obci {village} se mluví jen o poháru. {team} rozjel kampaň, hasiči slíbili pomoct s pořadatelstvím a u okénka se chystá druhá výčepní trubka. Soupeř: {opp}.",
  "Letáky u hřiště, na zastávkách i v hospodách. {team} hraje pohár, soupeřem je {opp} a prohra znamená konec. Kdo to chce vidět, ať přijde dřív, u plotu bude těsno.",
  "V poháru se nehraje na body, ale na postup. {team} to napsal velkým písmem na každý plakát a pod to menším: přijede {opp}, klobásy budou.",
];

function promoCost(category: string): number {
  return category === "vesnice" ? 500
       : category === "obec" ? 1000
       : category === "mestys" ? 1500
       : 2500;
}

function pickOne<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

matchesRouter.post("/teams/:teamId/matches/:matchId/promote", async (c) => {
  const teamId = c.req.param("teamId");
  const matchId = c.req.param("matchId");

  // Načíst zápas a ověřit validaci. Zápas může být ligový/přátelský (matches) nebo
  // pohárový (cup_matches) — u poháru se domácí tým dohledá přes cup_teams.team_id.
  let isCupMatch = false;
  let cupRoundLabel: string | null = null;
  let match = await c.env.DB.prepare(
    `SELECT m.*, ht.name as home_name, at.name as away_name, ht.league_id as league_id,
            v.name as village_name, v.size as village_size, ht.game_date as game_date
     FROM matches m
     JOIN teams ht ON m.home_team_id = ht.id
     JOIN teams at ON m.away_team_id = at.id
     JOIN villages v ON ht.village_id = v.id
     WHERE m.id = ? AND m.home_team_id = ?`,
  ).bind(matchId, teamId).first<Record<string, unknown>>().catch((e) => {
    logger.warn({ module: "matches" }, "load match for promote", e);
    return null;
  });

  if (!match) {
    const cupRow = await c.env.DB.prepare(
      `SELECT cm.id, cm.status, cm.promoted, cm.round, cc.total_rounds,
              hc.name as home_name, ac.name as away_name,
              t.league_id as league_id, t.game_date as game_date,
              v.name as village_name, v.size as village_size
       FROM cup_matches cm
       JOIN cup_competitions cc ON cc.id = cm.cup_id
       JOIN cup_teams hc ON hc.id = cm.home_cup_team_id
       JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
       JOIN teams t ON t.id = hc.team_id
       JOIN villages v ON v.id = t.village_id
       WHERE cm.id = ? AND hc.team_id = ?`,
    ).bind(matchId, teamId).first<Record<string, unknown>>().catch((e) => {
      logger.warn({ module: "matches" }, "load cup match for promote", e);
      return null;
    });
    if (cupRow) {
      match = cupRow;
      isCupMatch = true;
      const { roundName } = await import("../cup/cup");
      cupRoundLabel = roundName(cupRow.round as number, cupRow.total_rounds as number);
    }
  }

  if (!match) {
    return c.json({ error: "Zápas nenalezen nebo nejsi domácí tým" }, 404);
  }
  const status = match.status as string;
  if (status !== "scheduled" && status !== "lineups_open") {
    return c.json({ error: "Propagovat lze jen nadcházející zápas" }, 409);
  }
  if ((match.promoted as number) === 1) {
    return c.json({ error: "Tento zápas je už propagovaný" }, 409);
  }

  const { mapVillageSize } = await import("../season/finance-processor");
  const category = mapVillageSize((match.village_size as string) ?? "village");
  const cost = promoCost(category);

  const team = await c.env.DB.prepare("SELECT budget FROM teams WHERE id = ?")
    .bind(teamId).first<{ budget: number }>();
  if (!team || team.budget < cost) {
    return c.json({ error: `Nedostatek prostředků (${cost} Kč)` }, 400);
  }

  const gameDate = (match.game_date as string) ?? new Date().toISOString();
  const homeName = match.home_name as string;
  const awayName = match.away_name as string;
  const villageName = match.village_name as string;
  const leagueId = match.league_id as string;

  // 1. Odečíst cenu
  const { recordTransaction } = await import("../season/finance-processor");
  await recordTransaction(
    c.env.DB,
    teamId,
    "promotional_campaign",
    -cost,
    `Propagace zápasu vs ${awayName}`,
    gameDate,
    matchId,
  );

  // 2. Označit zápas
  await c.env.DB.prepare(
    isCupMatch
      ? "UPDATE cup_matches SET promoted = 1, promotion_cost = ?, promotion_boost = ? WHERE id = ?"
      : "UPDATE matches SET promoted = 1, promotion_cost = ?, promotion_boost = ? WHERE id = ?",
  ).bind(cost, PROMO_BOOST, matchId).run();

  // 3. Pokusit se vygenerovat AI článek, fallback na statický pool
  const { generatePromotionalArticle } = await import("../news/promo-generator");
  const ai = await generatePromotionalArticle(
    c.env.DB,
    c.env.GEMINI_API_KEY,
    matchId,
    teamId,
    isCupMatch ? { isCup: true, roundName: cupRoundLabel } : undefined,
  ).catch((e) => {
    logger.warn({ module: "matches" }, "ai promo generation failed", e);
    return null;
  });

  let headline: string;
  let body: string;
  if (ai) {
    headline = ai.headline;
    body = ai.body;
  } else if (isCupMatch) {
    const round = cupRoundLabel ?? "pohár";
    headline = pickOne(CUP_PROMO_HEADLINES)
      .replace("{team}", homeName)
      .replace("{opp}", awayName)
      .replace("{round}", round)
      .replace("{village}", villageName);
    body = pickOne(CUP_PROMO_BODIES)
      .replace(/\{team\}/g, homeName)
      .replace(/\{opp\}/g, awayName)
      .replace(/\{village\}/g, villageName)
      .replace(/\{round\}/g, round);
  } else {
    headline = pickOne(PROMO_HEADLINES)
      .replace("{team}", homeName)
      .replace("{opp}", awayName);
    body = pickOne(PROMO_BODIES)
      .replace(/\{team\}/g, homeName)
      .replace(/\{opp\}/g, awayName)
      .replace(/\{village\}/g, villageName);
  }

  await c.env.DB.prepare(
    "INSERT INTO news (id, league_id, team_id, type, headline, body, match_id, created_at) VALUES (?, ?, ?, 'promotion', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
  ).bind(uuid(), leagueId, teamId, headline, body, matchId).run().catch((e) => {
    logger.warn({ module: "matches" }, "insert promo news", e);
  });

  const newBudget = team.budget - cost;
  return c.json({ ok: true, cost, newBudget, promotionBoost: PROMO_BOOST });
});

// GET /api/teams/:teamId/league-schedule — full league schedule by rounds
// Optional query param ?leagueId=... override (např. pro U21 ligu).
matchesRouter.get("/teams/:teamId/league-schedule", async (c) => {
  const teamId = c.req.param("teamId");
  const overrideLeagueId = c.req.query("leagueId");

  let leagueId: string | null = overrideLeagueId ?? null;
  if (!leagueId) {
    const team = await c.env.DB.prepare(
      "SELECT league_id FROM teams WHERE id = ?"
    ).bind(teamId).first<{ league_id: string | null }>();
    leagueId = team?.league_id ?? null;
  }
  if (!leagueId) return c.json({ rounds: [], leagueName: "" });

  const league = await c.env.DB.prepare(
    "SELECT l.name, s.number as season_number FROM leagues l JOIN seasons s ON l.season_id = s.id WHERE l.id = ?"
  ).bind(leagueId).first<{ name: string; season_number: number }>().catch((e) => { logger.warn({ module: "matches" }, "fetch league for league-schedule", e); return null; });

  const result = await c.env.DB.prepare(
    `SELECT m.id, m.round, m.status, m.home_score, m.away_score,
       m.home_team_id, m.away_team_id,
       ht.name as home_name, ht.primary_color as home_color, ht.secondary_color as home_secondary, ht.badge_pattern as home_badge, ht.user_id as home_user_id,
       at.name as away_name, at.primary_color as away_color, at.secondary_color as away_secondary, at.badge_pattern as away_badge, at.user_id as away_user_id,
       sc.scheduled_at, sc.game_week
     FROM matches m
     JOIN teams ht ON m.home_team_id = ht.id
     JOIN teams at ON m.away_team_id = at.id
     JOIN season_calendar sc ON m.calendar_id = sc.id
     WHERE m.league_id = ?
       AND sc.season_number = (SELECT MAX(season_number) FROM season_calendar WHERE league_id = ?)
     ORDER BY COALESCE(m.round, sc.game_week, 999), ht.name`
  ).bind(leagueId, leagueId).all().catch((e) => { logger.warn({ module: "matches" }, "fetch league schedule matches", e); return { results: [] }; });

  // Group by round
  const roundsMap = new Map<number, Array<Record<string, unknown>>>();
  for (const row of result.results) {
    const round = (row.round as number) ?? (row.game_week as number) ?? 0;
    if (!roundsMap.has(round)) roundsMap.set(round, []);
    roundsMap.get(round)!.push(row);
  }

  const rounds = Array.from(roundsMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([round, matches]) => ({
      round,
      scheduledAt: matches[0]?.scheduled_at as string | null,
      matches: matches.map((row) => ({
        id: row.id,
        status: row.status,
        homeTeamId: row.home_team_id,
        homeName: row.home_name,
        homeColor: row.home_color || "#2D5F2D",
        homeSecondary: row.home_secondary || "#FFFFFF",
        homeBadge: row.home_badge || "shield",
        homeIsAi: row.home_user_id === "ai",
        homeScore: row.home_score,
        awayTeamId: row.away_team_id,
        awayName: row.away_name,
        awayColor: row.away_color || "#2D5F2D",
        awaySecondary: row.away_secondary || "#FFFFFF",
        awayBadge: row.away_badge || "shield",
        awayIsAi: row.away_user_id === "ai",
        awayScore: row.away_score,
      })),
    }));

  return c.json({
    leagueName: league?.name ?? "Liga",
    season: mustSeason(league?.season_number),
    rounds,
  });
});

// GET /api/matches/:id — detail zápasu
matchesRouter.get("/matches/:id", async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT m.*,
       ht.name as home_name, ht.primary_color as home_color, ht.badge_pattern as home_badge, ht.secondary_color as home_secondary, ht.village_id as home_village_id,
       ht.badge_symbol as home_badge_symbol, ht.badge_primary_color as home_badge_primary, ht.badge_secondary_color as home_badge_secondary, ht.badge_initials as home_badge_initials,
       at.name as away_name, at.primary_color as away_color, at.badge_pattern as away_badge, at.secondary_color as away_secondary, at.village_id as away_village_id,
       hv.size as home_village_size, hv.population as home_village_population,
       (SELECT sc.scheduled_at FROM season_calendar sc WHERE sc.id = m.calendar_id) AS calendar_at
     FROM matches m
     LEFT JOIN teams ht ON m.home_team_id = ht.id
     LEFT JOIN teams at ON m.away_team_id = at.id
     LEFT JOIN villages hv ON hv.id = ht.village_id
     WHERE m.id = ?`
  ).bind(c.req.param("id")).first<Record<string, unknown>>();
  if (!row) return c.json({ error: "Match not found" }, 404);
  const isLocalDerby = !!row.home_village_id && row.home_village_id === row.away_village_id;
  const temperature = await matchDayTemperature(c.env.DB, (row.calendar_at ?? row.simulated_at) as string | null);

  const homeLineup = JSON.parse((row.home_lineup_data as string) ?? "null");
  const awayLineup = JSON.parse((row.away_lineup_data as string) ?? "null");

  // Merge current squad_number from players table (stored lineup_data
  // doesn't have it). Match rating is in player_ratings JSON.
  type LP = { id: string; name: string; position: string; naturalPosition: string; rating: number; squadNumber?: number | null };
  const collectIds = (ld: { starters: LP[]; subs: LP[] } | null): string[] =>
    ld ? [...ld.starters, ...ld.subs].map((p) => p.id).filter(Boolean) : [];
  const allIds = [...collectIds(homeLineup), ...collectIds(awayLineup)];
  if (allIds.length > 0) {
    try {
      const placeholders = allIds.map(() => "?").join(",");
      const players = await c.env.DB.prepare(
        `SELECT id, squad_number FROM players WHERE id IN (${placeholders})`
      ).bind(...allIds).all<{ id: string; squad_number: number | null }>();
      const byId = new Map(players.results.map((p) => [p.id, p.squad_number]));
      const merge = (ld: { starters: LP[]; subs: LP[] } | null) => {
        if (!ld) return;
        for (const list of [ld.starters, ld.subs]) {
          for (const p of list) {
            const num = byId.get(p.id);
            if (num != null) p.squadNumber = num;
          }
        }
      };
      merge(homeLineup);
      merge(awayLineup);
    } catch (e) { logger.warn({ module: "matches" }, "merge squad numbers", e); }
  }
  // Dresy a vzhled hráčů pro 3D záznam zápasu.
  const look = await loadMatchLook(c.env.DB, { teamId: row.home_team_id as string | null }, { teamId: row.away_team_id as string | null },
    homeLineup, awayLineup, row.calendar_at as string | null);

  return c.json({
    ...row,
    ...look,
    // Kdy se hrálo: podle toho má 3D scéna roční období a denní světlo.
    kickoff_at: row.calendar_at ?? row.simulated_at ?? null,
    events: JSON.parse((row.events as string) ?? "[]"),
    commentary: JSON.parse((row.commentary as string) ?? "[]"),
    player_ratings: JSON.parse((row.player_ratings as string) ?? "{}"),
    home_lineup_data: homeLineup,
    away_lineup_data: awayLineup,
    absences: JSON.parse((row.absences as string) ?? "[]"),
    isLocalDerby,
    temperature,
    // Proslovy trenérů, které se v zápase uplatnily (messaging/match-speech.ts), slovy.
    speeches: await (await import("../messaging/match-speech")).loadMatchSpeeches(c.env.DB, row.id as string)
      .catch((e) => { logger.warn({ module: "matches" }, `proslovy v zápase ${row.id as string}`, e); return []; }),
  });
});

/**
 * Teplota dne zápasu ze stejného zdroje jako počasí (`season-weather.ts`). Obrazovka
 * Zápasový den dřív ukazovala pevnou teplotu podle druhu počasí, v listopadu „22 °C“.
 */
async function matchDayTemperature(db: D1Database, day: string | null): Promise<number | null> {
  if (!day) return null;
  const { resolveWeatherForDate } = await import("../season/season-weather");
  const w = await resolveWeatherForDate(db, day)
    .catch((e) => { logger.warn({ module: "matches" }, `teplota dne zápasu ${day}`, e); return null; });
  return w?.temperature ?? null;
}


// GET /api/cup-matches/:id — detail pohárového zápasu (stejný tvar jako /matches/:id).
// Pohár má oddělené tabulky; jména/barvy z cup_teams, průběh/sestavy/ratingy z cup_matches (od migrace 0122).
matchesRouter.get("/cup-matches/:id", async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT cm.*, cc.total_rounds,
       hc.name AS home_name, hc.primary_color AS home_color, hc.team_id AS home_real_id,
       ac.name AS away_name, ac.primary_color AS away_color, ac.team_id AS away_real_id,
       ht.badge_pattern AS home_badge, ht.secondary_color AS home_secondary, at.badge_pattern AS away_badge, at.secondary_color AS away_secondary,
       ht.badge_symbol AS home_badge_symbol, ht.badge_primary_color AS home_badge_primary, ht.badge_secondary_color AS home_badge_secondary, ht.badge_initials AS home_badge_initials,
       hv.size AS home_village_size, hv.population AS home_village_population
     FROM cup_matches cm
     JOIN cup_competitions cc ON cc.id = cm.cup_id
     JOIN cup_teams hc ON hc.id = cm.home_cup_team_id
     JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
     LEFT JOIN teams ht ON ht.id = hc.team_id
     LEFT JOIN teams at ON at.id = ac.team_id
     LEFT JOIN villages hv ON hv.id = ht.village_id
     WHERE cm.id = ?`
  ).bind(c.req.param("id")).first<Record<string, unknown>>();
  if (!row) return c.json({ error: "Match not found" }, 404);

  const { roundName } = await import("../cup/cup");
  const homeLineup = JSON.parse((row.home_lineup_data as string) ?? "null");
  const awayLineup = JSON.parse((row.away_lineup_data as string) ?? "null");

  // Doplň aktuální squad_number reálných hráčů (velkoklub je nemá, zůstane null)
  type LP = { id: string; squadNumber?: number | null };
  const collectIds = (ld: { starters: LP[]; subs: LP[] } | null): string[] =>
    ld ? [...ld.starters, ...ld.subs].map((p) => p.id).filter(Boolean) : [];
  const allIds = [...collectIds(homeLineup), ...collectIds(awayLineup)];
  if (allIds.length > 0) {
    try {
      const ph = allIds.map(() => "?").join(",");
      const players = await c.env.DB.prepare(`SELECT id, squad_number FROM players WHERE id IN (${ph})`).bind(...allIds).all<{ id: string; squad_number: number | null }>();
      const byId = new Map(players.results.map((p) => [p.id, p.squad_number]));
      for (const ld of [homeLineup, awayLineup]) {
        if (!ld) continue;
        for (const list of [ld.starters, ld.subs]) for (const p of list) { const n = byId.get(p.id); if (n != null) p.squadNumber = n; }
      }
    } catch (e) { logger.warn({ module: "matches" }, "merge cup squad numbers", e); }
  }
  // Velkoklub nemá řádek v teams: dres v barvě z cup_teams.
  const look = await loadMatchLook(c.env.DB, { teamId: row.home_real_id as string | null, fallbackColor: row.home_color as string | null },
    { teamId: row.away_real_id as string | null, fallbackColor: row.away_color as string | null }, homeLineup, awayLineup,
    cupKickoffIso(row.scheduled_at as string));

  return c.json({
    ...row,
    ...look,
    id: row.id,
    isCup: true,
    kickoff_at: cupKickoffIso(row.scheduled_at as string | null),
    round: null,
    roundName: roundName(row.round as number, row.total_rounds as number),
    home_team_id: row.home_real_id ?? null,
    away_team_id: row.away_real_id ?? null,
    // Klub ze hry má svůj znak a barvy; velkoklub řádek v teams nemá, ten dostane štít.
    home_badge: row.home_badge ?? "shield", away_badge: row.away_badge ?? "shield",
    home_secondary: row.home_secondary ?? "#FFFFFF", away_secondary: row.away_secondary ?? "#FFFFFF",
    events: JSON.parse((row.events as string) ?? "[]"),
    commentary: JSON.parse((row.commentary as string) ?? "[]"),
    player_ratings: JSON.parse((row.player_ratings as string) ?? "{}"),
    home_lineup_data: homeLineup,
    away_lineup_data: awayLineup,
    absences: JSON.parse((row.absences as string) ?? "[]"),
    isLocalDerby: false,
    temperature: await matchDayTemperature(c.env.DB, (row.scheduled_at ?? row.simulated_at) as string | null),
  });
});

// GET /api/teams/:teamId/match-summary/:matchId — "co rozhodlo" breakdown po zápase
// JIT compute: vezme uložená data zápasu, vrátí top 3 faktory + per-line strength.
matchesRouter.get("/teams/:teamId/match-summary/:matchId", async (c) => {
  const teamId = c.req.param("teamId");
  const matchId = c.req.param("matchId");

  type SummaryRow = {
    home_team_id: string; away_team_id: string;
    home_score: number; away_score: number;
    home_lineup_data: string | null; away_lineup_data: string | null;
    player_ratings: string | null; events: string | null;
    status: string;
  };
  let factorTable = "matches";
  let row = await c.env.DB.prepare(
    "SELECT home_team_id, away_team_id, home_score, away_score, home_lineup_data, away_lineup_data, player_ratings, events, status FROM matches WHERE id = ?"
  ).bind(matchId).first<SummaryRow>();
  if (!row) {
    // Pohár: stejná data v cup_matches, kluby přes cup_teams (velkoklub nemá team_id).
    row = await c.env.DB.prepare(
      `SELECT COALESCE(hc.team_id, '') AS home_team_id, COALESCE(ac.team_id, '') AS away_team_id, cm.home_score, cm.away_score,
              cm.home_lineup_data, cm.away_lineup_data, cm.player_ratings, cm.events, cm.status
         FROM cup_matches cm JOIN cup_teams hc ON hc.id = cm.home_cup_team_id JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
        WHERE cm.id = ?`,
    ).bind(matchId).first<SummaryRow>()
      .catch((e) => { logger.warn({ module: "matches" }, "pohárový zápas pro souhrn", e); return null; });
    factorTable = "cup_matches";
  }
  if (!row) return c.json({ error: "match_not_found" }, 404);
  if (row.status !== "simulated") return c.json({ error: "match_not_simulated" }, 400);

  const isOwnHome = row.home_team_id === teamId;
  if (!isOwnHome && row.away_team_id !== teamId) {
    return c.json({ error: "team_not_in_match" }, 403);
  }

  try {
    const { buildMatchSummary } = await import("../multiplayer/match-summary");
    const summary = buildMatchSummary({
      homeLineupData: row.home_lineup_data ? JSON.parse(row.home_lineup_data) : null,
      awayLineupData: row.away_lineup_data ? JSON.parse(row.away_lineup_data) : null,
      playerRatings: row.player_ratings ? JSON.parse(row.player_ratings) : {},
      events: row.events ? JSON.parse(row.events) : [],
      homeScore: row.home_score,
      awayScore: row.away_score,
      isOwnHome,
    });
    if (!summary) return c.json({ error: "missing_lineup_data" }, 400);
    // „Čím se zápas lámal“: zvlášť, ať zápas bez sloupce nebo bez faktorů (starší) report nerozbije.
    const factorRow = await c.env.DB.prepare(`SELECT factors FROM ${factorTable} WHERE id = ?`).bind(matchId)
      .first<{ factors: string | null }>()
      .catch((e) => { logger.warn({ module: "matches" }, "faktory zápasu", e); return null; });
    const { factorBreakdown, parseMatchFactors } = await import("../engine/match-factors");
    const factors = parseMatchFactors(factorRow?.factors);
    const breakdown = factors
      ? factorBreakdown(isOwnHome ? factors.home : factors.away, isOwnHome ? factors.away : factors.home)
      : null;
    return c.json({ ...summary, breakdown });
  } catch (e) {
    logger.warn({ module: "matches" }, "build match summary", e);
    return c.json({ error: "summary_failed" }, 500);
  }
});

// GET /api/teams/:teamId/unseen-match — najde nejstarší nepřečtený zápas
// Prohledává ligu i pohár. Pohár má vlastní tabulky, takže jsou to dva dotazy a starší
// z nich vyhraje — jinak by pohárový zápas nikdy nespustil match-day obrazovku a replay
// by u něj šel vyvolat jen ručně přes Pohár → Detail zápasu.
matchesRouter.get("/teams/:teamId/unseen-match", async (c) => {
  const teamId = c.req.param("teamId");

  const leagueRow = await c.env.DB.prepare(
    `SELECT m.id, m.round, m.home_team_id, m.away_team_id, m.simulated_at AS ord,
     t1.name as home_name, t2.name as away_name
     FROM matches m
     JOIN teams t1 ON m.home_team_id = t1.id
     JOIN teams t2 ON m.away_team_id = t2.id
     WHERE m.status = 'simulated' AND m.events IS NOT NULL AND LENGTH(m.events) > 10
     AND ((m.home_team_id = ? AND m.home_seen_at IS NULL)
       OR (m.away_team_id = ? AND m.away_seen_at IS NULL))
     ORDER BY m.simulated_at ASC LIMIT 1`
  ).bind(teamId, teamId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: "matches" }, "unseen: ligový zápas", e); return null; });

  // Řadíme podle simulated_at, ale u starších pohárových kol se neplnilo — scheduled_at
  // (herní datum kola) je pro ně dost dobrý náhradník, aby zápas nevypadl z pořadí.
  const cupRow = await c.env.DB.prepare(
    `SELECT cm.id, cm.round, cc.total_rounds,
       hc.team_id AS home_real, ac.team_id AS away_real,
       hc.name AS home_name, ac.name AS away_name,
       COALESCE(cm.simulated_at, cm.scheduled_at) AS ord
     FROM cup_matches cm
     JOIN cup_competitions cc ON cc.id = cm.cup_id
     JOIN cup_teams hc ON hc.id = cm.home_cup_team_id
     JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
     WHERE cm.status = 'simulated' AND cm.events IS NOT NULL AND LENGTH(cm.events) > 10
     AND ((hc.team_id = ? AND cm.home_seen_at IS NULL)
       OR (ac.team_id = ? AND cm.away_seen_at IS NULL))
     ORDER BY ord ASC LIMIT 1`
  ).bind(teamId, teamId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: "matches" }, "unseen: pohárový zápas", e); return null; });

  const tournamentRow = await c.env.DB.prepare(
    `SELECT m.id, m.stage, m.day, m.home_team_id, m.away_team_id, h.name AS home_name, a.name AS away_name,
       t.name AS tournament_name, m.simulated_at AS ord
     FROM tournament_matches m
     JOIN tournaments t ON t.id = m.tournament_id
     JOIN teams h ON h.id = m.home_team_id
     JOIN teams a ON a.id = m.away_team_id
     WHERE m.status = 'simulated' AND m.events IS NOT NULL AND LENGTH(m.events) > 10
     AND ((m.home_team_id = ? AND m.home_seen_at IS NULL)
       OR (m.away_team_id = ? AND m.away_seen_at IS NULL))
     ORDER BY m.simulated_at ASC LIMIT 1`
  ).bind(teamId, teamId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: "matches" }, "unseen: turnajový zápas", e); return null; });

  // Vánoční turnaj v hale. Kontumace nemá záznam, ta se nepřipomíná.
  const carpRow = await c.env.DB.prepare(
    `SELECT id, finished_at AS ord FROM golden_carp_matches
     WHERE status = 'done' AND LENGTH(events) > 10
     AND ((home_team_id = ? AND home_seen_at IS NULL) OR (away_team_id = ? AND away_seen_at IS NULL))
     ORDER BY kickoff_at LIMIT 1`
  ).bind(teamId, teamId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: "matches" }, "unseen: zápas v hale", e); return null; });

  if (!leagueRow && !cupRow && !tournamentRow && !carpRow) return c.json(null);

  // Starší zápas jde první. Chybějící ord (historická data) posíláme dozadu, ať se
  // nepředbíhá před zápas, u kterého čas známe.
  const ordOf = (r: Record<string, unknown> | null) => (r?.ord as string) ?? "9999";
  if (carpRow && [leagueRow, cupRow, tournamentRow].every((r) => !r || ordOf(carpRow) < ordOf(r))) {
    return c.json({ matchId: carpRow.id, isCarp: true });
  }
  const useTournament = !!tournamentRow
    && (!leagueRow || ordOf(tournamentRow) < ordOf(leagueRow))
    && (!cupRow || ordOf(tournamentRow) < ordOf(cupRow));
  if (useTournament && tournamentRow) {
    const isHome = tournamentRow.home_team_id === teamId;
    return c.json({
      matchId: tournamentRow.id,
      opponent: isHome ? tournamentRow.away_name : tournamentRow.home_name,
      round: null,
      roundName: tournamentRow.stage === "league"
        ? `${tournamentRow.tournament_name}, ${tournamentRow.day}. den`
        : `${tournamentRow.tournament_name}, ${TOURNAMENT_STAGE_NAME[tournamentRow.stage as string] ?? tournamentRow.stage}`,
      isHome,
      isCup: false,
      isTournament: true,
    });
  }
  const useCup = !!cupRow && (!leagueRow || ordOf(cupRow) < ordOf(leagueRow));

  if (useCup && cupRow) {
    const { roundName } = await import("../cup/cup");
    const isHome = cupRow.home_real === teamId;
    return c.json({
      matchId: cupRow.id,
      opponent: isHome ? cupRow.away_name : cupRow.home_name,
      round: null,
      roundName: roundName(cupRow.round as number, cupRow.total_rounds as number),
      isHome,
      isCup: true,
    });
  }

  const row = leagueRow as Record<string, unknown>;
  const isHome = row.home_team_id === teamId;
  return c.json({
    matchId: row.id,
    opponent: isHome ? row.away_name : row.home_name,
    round: row.round,
    isHome,
    isCup: false,
  });
});

// POST /api/matches/:id/mark-seen — označí zápas jako přečtený
matchesRouter.post("/matches/:id/mark-seen", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const matchId = c.req.param("id");
  const body = await c.req.json<{ teamId: string }>().catch((e) => { logger.warn({ module: "matches" }, "parse mark-seen body", e); return { teamId: "" }; });

  // Ověřit, že teamId patří přihlášenému uživateli
  const ownTeam = await c.env.DB.prepare("SELECT id FROM teams WHERE id = ? AND user_id = ?")
    .bind(body.teamId, session.userId).first();
  if (!ownTeam) return c.json({ error: "Přístup odepřen" }, 403);

  const match = await c.env.DB.prepare("SELECT home_team_id, away_team_id FROM matches WHERE id = ?")
    .bind(matchId).first<Record<string, unknown>>();

  // Ligový zápas se nenašel → zkus pohár. Obě obrazovky (match-day i replay) posílají
  // zhlédnutí na stejnou adresu, takže rozhodnutí padá tady, ne na klientovi.
  if (!match) {
    const cup = await c.env.DB.prepare(
      `SELECT hc.team_id AS home_real, ac.team_id AS away_real
       FROM cup_matches cm
       JOIN cup_teams hc ON hc.id = cm.home_cup_team_id
       JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
       WHERE cm.id = ?`
    ).bind(matchId).first<{ home_real: string | null; away_real: string | null }>()
      .catch((e) => { logger.warn({ module: "matches" }, "mark-seen: pohárový zápas", e); return null; });
    if (!cup) {
      // Ani pohár → turnaj P-Mobile.
      const tm = await c.env.DB.prepare("SELECT home_team_id, away_team_id FROM tournament_matches WHERE id = ?")
        .bind(matchId).first<{ home_team_id: string; away_team_id: string }>()
        .catch((e) => { logger.warn({ module: "matches" }, "mark-seen: turnajový zápas", e); return null; });
      if (!tm) {
        // Ani P-Mobile → vánoční turnaj v hale.
        const hall = await c.env.DB.prepare("SELECT home_team_id, away_team_id FROM golden_carp_matches WHERE id = ?")
          .bind(matchId).first<{ home_team_id: string; away_team_id: string }>();
        if (!hall) return c.json({ error: "Match not found" }, 404);
        if (hall.home_team_id !== body.teamId && hall.away_team_id !== body.teamId) return c.json({ error: "Přístup odepřen" }, 403);
        await c.env.DB.prepare(`UPDATE golden_carp_matches SET ${hall.home_team_id === body.teamId ? "home_seen_at" : "away_seen_at"} = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`)
          .bind(matchId).run();
        return c.json({ ok: true });
      }
      if (tm.home_team_id !== body.teamId && tm.away_team_id !== body.teamId) {
        return c.json({ error: "Přístup odepřen" }, 403);
      }
      const tCol = tm.home_team_id === body.teamId ? "home_seen_at" : "away_seen_at";
      await c.env.DB.prepare(`UPDATE tournament_matches SET ${tCol} = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`)
        .bind(matchId).run()
        .catch((e) => logger.warn({ module: "matches" }, "mark-seen: uložení turnaje", e));
      return c.json({ ok: true });
    }
    if (cup.home_real !== body.teamId && cup.away_real !== body.teamId) {
      return c.json({ error: "Přístup odepřen" }, 403);
    }
    const cupCol = cup.home_real === body.teamId ? "home_seen_at" : "away_seen_at";
    await c.env.DB.prepare(`UPDATE cup_matches SET ${cupCol} = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`)
      .bind(matchId).run()
      .catch((e) => logger.warn({ module: "matches" }, "mark-seen: uložení poháru", e));
    return c.json({ ok: true });
  }

  if (match.home_team_id !== body.teamId && match.away_team_id !== body.teamId) {
    return c.json({ error: "Přístup odepřen" }, 403);
  }

  const col = match.home_team_id === body.teamId ? "home_seen_at" : "away_seen_at";
  await c.env.DB.prepare(`UPDATE matches SET ${col} = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).bind(matchId).run();

  return c.json({ ok: true });
});

// GET /api/teams/:teamId/players/:playerId/match-history — FM-style match history per player
matchesRouter.get("/teams/:teamId/players/:playerId/match-history", async (c) => {
  const playerId = c.req.param("playerId");

  const result = await c.env.DB.prepare(
    `SELECT mps.*, m.home_team_id, m.away_team_id, m.home_score, m.away_score,
       m.simulated_at, m.round, m.weather,
       ht.name as home_name, ht.primary_color as home_color, ht.secondary_color as home_secondary, ht.badge_pattern as home_badge,
       at.name as away_name, at.primary_color as away_color, at.secondary_color as away_secondary, at.badge_pattern as away_badge
     FROM match_player_stats mps
     JOIN matches m ON mps.match_id = m.id
     LEFT JOIN teams ht ON m.home_team_id = ht.id
     LEFT JOIN teams at ON m.away_team_id = at.id
     WHERE mps.player_id = ?
     ORDER BY m.simulated_at DESC`
  ).bind(playerId).all().catch((e) => { logger.warn({ module: "matches" }, "fetch player match history", e); return { results: [] }; });

  const matches = result.results.map((row) => {
    // isHome z perspektivy KLUBU HRAČE v daném zápase (mps.team_id), ne toho kdo se dívá
    const isHome = row.home_team_id === row.team_id;
    const opponentName = isHome ? row.away_name : row.home_name;
    const opponentColor = isHome ? row.away_color : row.home_color;
    const opponentSecondary = isHome ? row.away_secondary : row.home_secondary;
    const opponentBadge = isHome ? row.away_badge : row.home_badge;
    const opponentId = isHome ? row.away_team_id : row.home_team_id;
    const myScore = isHome ? row.home_score : row.away_score;
    const oppScore = isHome ? row.away_score : row.home_score;
    const resultLabel = (myScore as number) > (oppScore as number) ? "W"
      : (myScore as number) < (oppScore as number) ? "L" : "D";

    return {
      matchId: row.match_id,
      date: row.simulated_at,
      round: row.round,
      isHome,
      opponent: opponentName,
      opponentId,
      opponentColor: opponentColor || "#2D5F2D",
      opponentSecondary: opponentSecondary || "#FFFFFF",
      opponentBadge: opponentBadge || "shield",
      homeScore: row.home_score,
      awayScore: row.away_score,
      result: resultLabel,
      position: row.position,
      started: row.started === 1,
      minutesPlayed: row.minutes_played,
      goals: row.goals,
      assists: row.assists,
      yellowCards: row.yellow_cards,
      redCards: row.red_cards,
      rating: row.rating,
      weather: row.weather,
    };
  });

  return c.json({ matches });
});

// GET /api/teams/:teamId/match-results — team match results with aggregated stats
matchesRouter.get("/teams/:teamId/match-results", async (c) => {
  const teamId = c.req.param("teamId");

  const result = await c.env.DB.prepare(
    `SELECT m.id, m.round, m.home_team_id, m.away_team_id, m.home_score, m.away_score,
       m.simulated_at, m.weather, m.attendance, m.stadium_name, m.calendar_id,
       ht.name as home_name, ht.primary_color as home_color, ht.secondary_color as home_secondary, ht.badge_pattern as home_badge,
       at.name as away_name, at.primary_color as away_color, at.secondary_color as away_secondary, at.badge_pattern as away_badge
     FROM matches m
     LEFT JOIN teams ht ON m.home_team_id = ht.id
     LEFT JOIN teams at ON m.away_team_id = at.id
     WHERE m.status = 'simulated'
       AND (m.home_team_id = ? OR m.away_team_id = ?)
     ORDER BY m.simulated_at DESC`
  ).bind(teamId, teamId).all().catch((e) => { logger.warn({ module: "matches" }, "fetch team match results", e); return { results: [] }; });

  // Get top scorers for this team from match_player_stats
  const scorers = await c.env.DB.prepare(
    `SELECT mps.player_id,
       COALESCE(p.first_name, dp.first_name) as first_name,
       COALESCE(p.last_name, dp.last_name) as last_name,
       COALESCE(p.nickname, dp.nickname) as nickname,
       COALESCE(p.position, dp.position) as position,
       (p.id IS NULL) as is_departed,
       SUM(mps.goals) as total_goals, SUM(mps.assists) as total_assists,
       SUM(mps.yellow_cards) as total_yellows, SUM(mps.red_cards) as total_reds,
       COUNT(*) as appearances, ROUND(AVG(mps.rating), 1) as avg_rating
     FROM match_player_stats mps
     LEFT JOIN players p ON mps.player_id = p.id
     LEFT JOIN departed_players dp ON mps.player_id = dp.id
     WHERE mps.team_id = ?
     GROUP BY mps.player_id
     ORDER BY total_goals DESC, total_assists DESC
     LIMIT 10`
  ).bind(teamId).all().catch((e) => { logger.warn({ module: "matches" }, "fetch team scorers", e); return { results: [] }; });

  const matches = result.results.map((row) => {
    const isHome = row.home_team_id === teamId;
    const myScore = isHome ? row.home_score as number : row.away_score as number;
    const oppScore = isHome ? row.away_score as number : row.home_score as number;
    const resultLabel = myScore > oppScore ? "W" : myScore < oppScore ? "L" : "D";

    return {
      id: row.id,
      round: row.round,
      date: row.simulated_at,
      isHome,
      isFriendly: row.calendar_id == null,
      opponent: isHome ? row.away_name : row.home_name,
      opponentId: isHome ? row.away_team_id : row.home_team_id,
      opponentColor: (isHome ? row.away_color : row.home_color) || "#2D5F2D",
      opponentSecondary: (isHome ? row.away_secondary : row.home_secondary) || "#FFFFFF",
      opponentBadge: (isHome ? row.away_badge : row.home_badge) || "shield",
      homeScore: row.home_score,
      awayScore: row.away_score,
      result: resultLabel,
      weather: row.weather,
      attendance: row.attendance,
      stadium: row.stadium_name,
    };
  });

  // Aggregate form — league matches only
  const leagueMatches = matches.filter((m) => !m.isFriendly);
  const form = leagueMatches.slice(0, 5).map((m) => m.result);
  const totalW = leagueMatches.filter((m) => m.result === "W").length;
  const totalD = leagueMatches.filter((m) => m.result === "D").length;
  const totalL = leagueMatches.filter((m) => m.result === "L").length;
  const goalsFor = leagueMatches.reduce((s, m) => s + (m.isHome ? (m.homeScore as number) : (m.awayScore as number)), 0);
  const goalsAgainst = leagueMatches.reduce((s, m) => s + (m.isHome ? (m.awayScore as number) : (m.homeScore as number)), 0);

  return c.json({
    matches,
    form,
    summary: { played: leagueMatches.length, wins: totalW, draws: totalD, losses: totalL, goalsFor, goalsAgainst },
    topPlayers: scorers.results.map((r) => ({
      playerId: r.player_id,
      name: (r.first_name || r.last_name) ? `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim() : "Bývalý hráč",
      isDeparted: !!r.is_departed,
      nickname: r.nickname,
      position: r.position,
      goals: r.total_goals,
      assists: r.total_assists,
      yellowCards: r.total_yellows,
      redCards: r.total_reds,
      appearances: r.appearances,
      avgRating: r.avg_rating,
    })),
  });
});

// POST /api/admin/backfill-match-stats — jednorázový backfill match_player_stats z existujících zápasů
matchesRouter.post("/admin/backfill-match-stats", async (c) => {
  const { backfillMatchStats } = await import("../../scripts/backfill-match-stats");
  const result = await backfillMatchStats(c.env.DB);
  return c.json(result);
});

// POST /api/admin/backfill-assists — dopočítá assists v existujících match_player_stats
matchesRouter.post("/admin/backfill-assists", async (c) => {
  const { backfillAssists } = await import("../../scripts/backfill-assists");
  const result = await backfillAssists(c.env.DB);
  return c.json(result);
});


export { matchesRouter };
