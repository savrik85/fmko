/**
 * Auth API — register, login, logout, me.
 * PBKDF2 hashování, KV sessions.
 */

/**
 * Počasí herního dne pro hlavičku stránky. Jediný zdroj — `season-weather.ts`.
 * Když se neodvodí (chybí hranice sezóny), hlavička počasí prostě nezobrazí.
 */
async function getCurrentWeather(db: D1Database, gameDate: string | null) {
  if (!gameDate) return null;
  const { resolveWeatherForDate } = await import("../season/season-weather");
  const w = await resolveWeatherForDate(db, gameDate).catch((e) => {
    logger.warn({ module: "auth" }, `počasí pro hlavičku (${gameDate}) se neodvodilo`, e);
    return null;
  });
  if (!w) return null;
  const { describeWeather } = await import("../season/weather");
  return { ...w, ...describeWeather(w.weather, gameDate.slice(0, 10)) };
}

async function getNextMatch(db: D1Database, teamId: string, leagueId: string, gameDate: string | null): Promise<{ opponent: string; daysUntil: number; isFriendly?: boolean; isCup?: boolean } | null> {
  if (!gameDate) return null;
  const gd = new Date(gameDate);
  const daysFrom = (iso: string) => Math.max(0, Math.round((new Date(iso).getTime() - gd.getTime()) / 86400000));

  // Priority: friendly match waiting for lineup (potřebuje sestavu hned)
  const friendly = await db.prepare(
    `SELECT m.home_team_id, m.away_team_id, m.created_at,
     t1.name as home_name, t2.name as away_name
     FROM matches m
     JOIN teams t1 ON m.home_team_id = t1.id
     JOIN teams t2 ON m.away_team_id = t2.id
     WHERE (m.home_team_id = ? OR m.away_team_id = ?) AND m.status = 'lineups_open' AND m.calendar_id IS NULL
     ORDER BY m.created_at ASC LIMIT 1`
  ).bind(teamId, teamId).first<Record<string, unknown>>();

  if (friendly) {
    const opponent = (friendly.home_team_id === teamId ? friendly.away_name : friendly.home_name) as string;
    return { opponent, daysUntil: 0, isFriendly: true };
  }

  // Kandidáti: nejbližší ligové kolo + nejbližší pohárový zápas → vybrat chronologicky dřívější.
  const leagueRow = await db.prepare(
    `SELECT m.home_team_id, m.away_team_id, sc.scheduled_at,
     t1.name as home_name, t2.name as away_name
     FROM matches m
     JOIN season_calendar sc ON m.calendar_id = sc.id
     JOIN teams t1 ON m.home_team_id = t1.id
     JOIN teams t2 ON m.away_team_id = t2.id
     -- nejstarší NEODEHRANÉ kolo; bez filtru scheduled_at >= game_date, který přeskakuje
     -- kola předběhnutá herním kalendářem (cron je nestihl odsimulovat).
     -- Jen aktuální sezóna ligy: neodehraná kola starších sezón v kalendáři zůstávají.
     WHERE sc.league_id = ? AND ${currentSeasonSql("sc")}
     AND m.status IN ('scheduled','lineups_open')
     AND (m.home_team_id = ? OR m.away_team_id = ?)
     ORDER BY sc.scheduled_at LIMIT 1`
  ).bind(leagueId, teamId, teamId).first<Record<string, unknown>>();

  const cupRow = await db.prepare(
    `SELECT cm.scheduled_at, cm.home_cup_team_id, ht.name AS home_name, at.name AS away_name, myct.id AS my_cup_team_id
     FROM cup_matches cm
     JOIN cup_competitions cc ON cc.id = cm.cup_id AND cc.season_number = (SELECT MAX(season_number) FROM cup_competitions)
     JOIN cup_teams myct ON myct.cup_id = cm.cup_id AND myct.team_id = ? AND (myct.id = cm.home_cup_team_id OR myct.id = cm.away_cup_team_id)
     JOIN cup_teams ht ON ht.id = cm.home_cup_team_id
     JOIN cup_teams at ON at.id = cm.away_cup_team_id
     WHERE cm.status = 'scheduled' AND cm.scheduled_at IS NOT NULL
     ORDER BY cm.scheduled_at LIMIT 1`
  ).bind(teamId).first<Record<string, unknown>>().catch((e) => { logger.warn({ module: "auth" }, "next cup match for topbar", e); return null; });

  const cands: { scheduledAt: string; opponent: string; isCup: boolean }[] = [];
  if (leagueRow) {
    cands.push({
      scheduledAt: leagueRow.scheduled_at as string,
      opponent: (leagueRow.home_team_id === teamId ? leagueRow.away_name : leagueRow.home_name) as string,
      isCup: false,
    });
  }
  if (cupRow) {
    const isHome = cupRow.home_cup_team_id === cupRow.my_cup_team_id;
    cands.push({
      scheduledAt: cupRow.scheduled_at as string,
      opponent: (isHome ? cupRow.away_name : cupRow.home_name) as string,
      isCup: true,
    });
  }
  if (cands.length === 0) return null;
  cands.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const best = cands[0];
  return { opponent: best.opponent, daysUntil: daysFrom(best.scheduledAt), isCup: best.isCup || undefined };
}

import { currentMarketLevels } from "@okresni-masina/shared";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { hashPassword, validatePassword, verifyPassword } from "../auth/password";
import { storePassword } from "../auth/store-password";
import { createSession, getSession, deleteSession, deleteAllUserSessions, getTokenFromRequest } from "../auth/session";
import { logger } from "../lib/logger";
import { deleteAccount } from "../lib/account-deletion";
import { accountConsent, choiceFromPrefs, CONSENT_COLUMNS, type ConsentRow } from "../lib/analytics-consent";
import { ME_LEAGUE_CACHE_TTL_S, meLeagueCacheKey } from "../lib/me-league-cache";
import {
  bumpCounters, judgeLogin, loginCounterKeys, settleSuccessfulLogin,
  LOGIN_WINDOW_SECONDS, UNKNOWN_IP,
} from "../auth/attempt-limiter";
import { currentSeasonSql } from "../lib/season";

const authRouter = new Hono<{ Bindings: Bindings }>();

interface MeLeagueInfo {
  leaguePosition: number | null;
  nextMatch: Awaited<ReturnType<typeof getNextMatch>>;
  preseason: Awaited<ReturnType<typeof loadPreseason>>;
}

/**
 * Pozice v tabulce, příští zápas a přípravné období pro hlavičku. Web volá /auth/me každou
 * minutu z každého otevřeného tabu; tyhle tři dotazy četly přes 100 milionů řádků denně,
 * přitom se mění jen po odehraném kole. Drží se proto pět minut v CACHE_KV a po zápase je
 * smaže zpracování kola (lib/me-league-cache.ts).
 * Chyba KV nesmí /me shodit: spočítá se to z databáze jako dřív.
 */
async function loadMeLeagueInfo(
  env: Bindings, team: { id: string; leagueId: string | null; gameDate: string | null },
): Promise<MeLeagueInfo> {
  if (!team.leagueId) return { leaguePosition: null, nextMatch: null, preseason: null };
  const key = meLeagueCacheKey(team.id, team.gameDate);
  const cached = await env.CACHE_KV?.get(key, "json")
    .catch((e) => { logger.warn({ module: "auth" }, "čtení cache ligových údajů /me", e); return null; }) as MeLeagueInfo | null | undefined;
  if (cached) return cached;

  const { getTeamPosition } = await import("../stats/standings");
  const position = await getTeamPosition(env.DB, team.leagueId, team.id);
  const info: MeLeagueInfo = {
    leaguePosition: position === 0 ? null : position,
    nextMatch: await getNextMatch(env.DB, team.id, team.leagueId, team.gameDate),
    preseason: await loadPreseason(env.DB, team.leagueId),
  };
  await env.CACHE_KV?.put(key, JSON.stringify(info), { expirationTtl: ME_LEAGUE_CACHE_TTL_S })
    .catch((e) => logger.warn({ module: "auth" }, "zápis cache ligových údajů /me", e));
  return info;
}

// Registrace účtu je dostupná pouze přes jednorázový aktivační odkaz po přípravě okresu.
authRouter.post("/register", (c) => c.json({
  error: "Nejprve zaregistruj svůj okres. Účet si aktivuješ odkazem, který dostaneš po přípravě dat.",
}, 403));

// POST /auth/login
authRouter.post("/login", async (c) => {
  const body = await c.req.json<{ email: string; password: string }>();

  if (!body.email || !body.password || typeof body.email !== "string" || typeof body.password !== "string") {
    return c.json({ error: "Vyplň email a heslo" }, 400);
  }
  const email = body.email.trim().toLowerCase();

  // Brzda hádání hesel. Pokus se připíše před ověřením hesla jedním atomickým zápisem
  // do D1; když se zápis nepovede, pokus se odmítne. Bez hlavičky s adresou (mimo
  // Cloudflare) jde pokus do společného koše.
  const counterKeys = await loginCounterKeys(email, c.req.header("CF-Connecting-IP") ?? UNKNOWN_IP);
  let gate;
  try {
    const counts = await bumpCounters(c.env.DB, [counterKeys.pair, counterKeys.ip, counterKeys.email], LOGIN_WINDOW_SECONDS);
    gate = judgeLogin({
      pair: counts.get(counterKeys.pair) ?? Infinity,
      ip: counts.get(counterKeys.ip) ?? Infinity,
      email: counts.get(counterKeys.email) ?? Infinity,
    });
  } catch (e) {
    logger.error({ module: "auth" }, "počítadlo pokusů o přihlášení", e);
    c.header("Retry-After", "30");
    return c.json({ error: "Přihlášení teď nejde ověřit. Zkus to prosím za chvíli." }, 503);
  }
  if (gate.verdict === "blocked") {
    c.header("Retry-After", String(LOGIN_WINDOW_SECONDS));
    return c.json({ error: "Příliš mnoho pokusů o přihlášení. Zkus to znovu za 15 minut." }, 429);
  }

  const user = await c.env.DB.prepare(
    "SELECT * FROM users WHERE email = ?"
  ).bind(email).first<Record<string, unknown>>();

  if (!user || !user.password_hash) {
    return c.json({ error: "Špatný email nebo heslo" }, 401);
  }

  const valid = await verifyPassword(body.password, user.password_hash as string);
  if (!valid) {
    return c.json({ error: "Špatný email nebo heslo" }, 401);
  }
  // Úklid počítadel přihlášení neblokuje: neúspěch znamená jen o pokus méně v běžícím okně.
  await settleSuccessfulLogin(c.env.DB, counterKeys)
    .catch((e) => logger.warn({ module: "auth" }, "úklid počítadel po přihlášení", e));

  // Find team + season info
  const team = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.primary_color, t.secondary_color, t.badge_pattern, t.game_date, v.name as village_name, v.district, t.budget, t.league_id,
     (SELECT COUNT(*) FROM players p WHERE p.team_id = t.id) as player_count,
     (SELECT s.number FROM seasons s WHERE s.status='active' LIMIT 1) as season,
     COALESCE(t.season_start, (SELECT MIN(sc.scheduled_at) FROM season_calendar sc WHERE sc.league_id = t.league_id AND sc.season_number = (SELECT MAX(sc2.season_number) FROM season_calendar sc2 WHERE sc2.league_id = t.league_id))) as season_start,
     COALESCE(t.season_end, (SELECT MAX(sc.scheduled_at) FROM season_calendar sc WHERE sc.league_id = t.league_id AND sc.season_number = (SELECT MAX(sc2.season_number) FROM season_calendar sc2 WHERE sc2.league_id = t.league_id))) as season_end
     FROM teams t LEFT JOIN villages v ON t.village_id = v.id WHERE t.user_id = ? LIMIT 1`
  ).bind(user.id).first<Record<string, unknown>>();

  const teamId = team?.id as string | null ?? null;

  // Calculate league position — uses shared standings utility
  let leaguePosition: number | null = null;
  if (teamId && team?.league_id) {
    const { getTeamPosition } = await import("../stats/standings");
    leaguePosition = await getTeamPosition(c.env.DB, team.league_id as string, teamId);
    if (leaguePosition === 0) leaguePosition = null;
  }

  await c.env.DB.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
    .bind(user.id).run().catch((e) => console.error("Failed to update last_login_at:", e));

  const token = await createSession(c.env.SESSION_KV, user.id as string, email, teamId);

  return c.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      analyticsConsent: accountConsent(choiceFromPrefs(user.ui_prefs), (user.created_at as string | null) ?? null),
      marketLevels: currentMarketLevels(),
      teamId,
      teamName: team?.name ?? null,
      primaryColor: (team?.primary_color as string) ?? null,
      secondaryColor: (team?.secondary_color as string) ?? null,
      badgePattern: (team?.badge_pattern as string) ?? null,
      villageName: (team?.village_name as string) ?? null,
      district: (team?.district as string) ?? null,
      budget: (team?.budget as number) ?? null,
      leaguePosition,
      season: (team?.season as number) ?? null,
      seasonDay: team?.game_date && team?.season_start
        ? Math.max(1, Math.round((new Date(team.game_date as string).getTime() - new Date(team.season_start as string).getTime()) / 86400000) + 1)
        : null,
      seasonTotal: team?.season_start && team?.season_end
        ? Math.round((new Date(team.season_end as string).getTime() - new Date(team.season_start as string).getTime()) / 86400000)
        : null,
      gameDate: (team?.game_date as string) ?? null,
      currentWeather: await getCurrentWeather(c.env.DB, (team?.game_date as string) ?? null),
      nextMatch: teamId && team?.league_id
        ? await getNextMatch(c.env.DB, teamId, team.league_id as string, team.game_date as string | null)
        : null,
      preseason: team?.league_id ? await loadPreseason(c.env.DB, team.league_id as string) : null,
    },
  });
});

// POST /auth/logout
authRouter.post("/logout", async (c) => {
  const token = getTokenFromRequest(c);
  if (token) {
    await deleteSession(c.env.SESSION_KV, token);
  }
  return c.json({ ok: true });
});

// GET /auth/me — kdo jsem + mám tým?
authRouter.get("/me", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);

  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  // Naposledy viděn: web volá /me každou minutu z každého otevřeného tabu. Zapisuje se
  // nejvýš jednou za 5 minut, ať zbytečné zápisy nezatěžují D1 v době kola.
  await c.env.DB.prepare(
    `UPDATE users SET last_activity_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = ? AND (last_activity_at IS NULL OR last_activity_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 minutes'))`,
  ).bind(session.userId).run().catch((e) => logger.warn({ module: "auth" }, "update last_activity_at", e));

  // Refresh team info
  const team = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.primary_color, t.secondary_color, t.badge_pattern,
     t.badge_primary_color, t.badge_secondary_color, t.badge_initials, t.badge_symbol,
     t.game_date, v.name as village_name, v.district, t.budget, t.league_id,
     (SELECT s.number FROM seasons s WHERE s.status='active' LIMIT 1) as season,
     COALESCE(t.season_start, (SELECT MIN(sc.scheduled_at) FROM season_calendar sc WHERE sc.league_id = t.league_id AND sc.season_number = (SELECT MAX(sc2.season_number) FROM season_calendar sc2 WHERE sc2.league_id = t.league_id))) as season_start,
     COALESCE(t.season_end, (SELECT MAX(sc.scheduled_at) FROM season_calendar sc WHERE sc.league_id = t.league_id AND sc.season_number = (SELECT MAX(sc2.season_number) FROM season_calendar sc2 WHERE sc2.league_id = t.league_id))) as season_end
     FROM teams t LEFT JOIN villages v ON t.village_id = v.id WHERE t.user_id = ? LIMIT 1`
  ).bind(session.userId).first<Record<string, unknown>>();

  const leagueInfo: MeLeagueInfo = team?.id
    ? await loadMeLeagueInfo(c.env, { id: team.id as string, leagueId: (team.league_id as string | null) ?? null, gameDate: (team.game_date as string | null) ?? null })
    : { leaguePosition: null, nextMatch: null, preseason: null };
  const leaguePosition = leagueInfo.leaguePosition;

  const user = await c.env.DB.prepare(`SELECT is_admin, ${CONSENT_COLUMNS} FROM users WHERE id = ?`)
    .bind(session.userId).first<{ is_admin: number } & ConsentRow>().catch((e) => { logger.warn({ module: "auth" }, "fetch is_admin for /me", e); return null; });

  return c.json({
    id: session.userId,
    email: session.email,
    isAdmin: (user?.is_admin ?? 0) === 1,
    // Bez řádku účtu se neví, jestli hráč souhlasil: pole chybí a web do té doby neměří.
    ...(user ? { analyticsConsent: accountConsent(user.consent_choice, user.created_at) } : {}),
    marketLevels: currentMarketLevels(),
    teamId: team?.id ?? null,
    teamName: team?.name ?? null,
    primaryColor: (team?.primary_color as string) ?? null,
    secondaryColor: (team?.secondary_color as string) ?? null,
    badgePattern: (team?.badge_pattern as string) ?? null,
    badgePrimary: (team?.badge_primary_color as string) ?? null,
    badgeSecondary: (team?.badge_secondary_color as string) ?? null,
    badgeInitials: (team?.badge_initials as string) ?? null,
    badgeSymbol: (team?.badge_symbol as string) ?? null,
    villageName: (team?.village_name as string) ?? null,
    district: (team?.district as string) ?? null,
    budget: (team?.budget as number) ?? null,
    leaguePosition,
    season: (team?.season as number) ?? null,
    seasonDay: team?.game_date && team?.season_start
      ? Math.max(1, Math.round((new Date(team.game_date as string).getTime() - new Date(team.season_start as string).getTime()) / 86400000) + 1)
      : null,
    seasonTotal: team?.season_start && team?.season_end
      ? Math.round((new Date(team.season_end as string).getTime() - new Date(team.season_start as string).getTime()) / 86400000)
      : null,
    gameDate: (team?.game_date as string) ?? null,
    currentWeather: await getCurrentWeather(c.env.DB, (team?.game_date as string) ?? null),
    nextMatch: leagueInfo.nextMatch,
    preseason: leagueInfo.preseason,
  });
});

/** Liga v přípravném období (bez zápasů, ostatní ligy hrají). Chyba nesmí shodit /me. */
async function loadPreseason(db: D1Database, leagueId: string) {
  const { getLeaguePreseason } = await import("../league/district-leagues");
  return getLeaguePreseason(db, leagueId)
    .catch((e) => { logger.warn({ module: "auth" }, "přípravné období ligy", e); return null; });
}

// POST /auth/change-password — change own password
authRouter.post("/change-password", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const body = await c.req.json<{ currentPassword: string; newPassword: string }>();
  if (!body.currentPassword || !body.newPassword) return c.json({ error: "Vyplň obě pole" }, 400);

  const pwErr = validatePassword(body.newPassword);
  if (pwErr) return c.json({ error: pwErr }, 400);

  const user = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?")
    .bind(session.userId).first<{ password_hash: string }>();
  if (!user) return c.json({ error: "Uživatel nenalezen" }, 404);

  const valid = await verifyPassword(body.currentPassword, user.password_hash);
  if (!valid) return c.json({ error: "Špatné současné heslo" }, 403);

  const newHash = await hashPassword(body.newPassword);
  await storePassword(c.env.DB, session.userId, newHash);

  // Zneplatnit všechny relace uživatele, nejen tu aktuální: token, který někdo získal
  // se starým heslem, by jinak platil dál až 90 dní. Uživatel se přihlásí znovu.
  await deleteAllUserSessions(c.env.SESSION_KV, session.userId)
    .catch((e) => logger.warn({ module: "auth" }, "delete all sessions after pw change", e));
  // Aktuální zvlášť: session z doby před seznamem relací v něm být nemusí.
  await deleteSession(c.env.SESSION_KV, token).catch((e) => logger.warn({ module: "auth" }, "delete session after pw change", e));

  return c.json({ ok: true });
});

// POST /auth/delete-account { password } — hráč si smaže vlastní účet (lib/account-deletion.ts)
authRouter.post("/delete-account", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const body = await c.req.json<{ password?: unknown } | null>()
    .catch((e) => { logger.warn({ module: "auth" }, "parse delete-account body", e); return null; });
  if (typeof body?.password !== "string" || !body.password) return c.json({ error: "Zadej heslo" }, 400);

  const user = await c.env.DB.prepare("SELECT password_hash, is_admin FROM users WHERE id = ?")
    .bind(session.userId).first<{ password_hash: string; is_admin: number }>();
  if (!user) return c.json({ error: "Uživatel nenalezen" }, 404);
  if (user.is_admin) return c.json({ error: "Účet správce hry takhle smazat nejde" }, 403);

  // Stejná brzda hádání hesel jako u přihlášení, i se společnými počítadly.
  const counterKeys = await loginCounterKeys(session.email.trim().toLowerCase(), c.req.header("CF-Connecting-IP") ?? UNKNOWN_IP);
  try {
    const counts = await bumpCounters(c.env.DB, [counterKeys.pair, counterKeys.ip, counterKeys.email], LOGIN_WINDOW_SECONDS);
    const gate = judgeLogin({
      pair: counts.get(counterKeys.pair) ?? Infinity,
      ip: counts.get(counterKeys.ip) ?? Infinity,
      email: counts.get(counterKeys.email) ?? Infinity,
    });
    if (gate.verdict === "blocked") {
      c.header("Retry-After", String(LOGIN_WINDOW_SECONDS));
      return c.json({ error: "Příliš mnoho pokusů. Zkus to znovu za 15 minut." }, 429);
    }
  } catch (e) {
    logger.error({ module: "auth" }, "počítadlo pokusů při mazání účtu", e);
    c.header("Retry-After", "30");
    return c.json({ error: "Heslo teď nejde ověřit. Zkus to prosím za chvíli." }, 503);
  }
  if (!await verifyPassword(body.password, user.password_hash)) return c.json({ error: "Špatné heslo" }, 403);

  try {
    await deleteAccount(c.env, session.userId, new Date());
  } catch (e) {
    logger.error({ module: "auth" }, `smazání účtu ${session.userId}`, e);
    return c.json({ error: "Účet se nepodařilo smazat celý. Zkus to prosím znovu, nebo napiš na admin@prales.fun." }, 500);
  }
  await deleteSession(c.env.SESSION_KV, token).catch((e) => logger.warn({ module: "auth" }, "delete session after account deletion", e));
  return c.json({ ok: true });
});

// POST /auth/admin/change-password — admin changes any user's password
authRouter.post("/admin/change-password", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  // Check admin
  const admin = await c.env.DB.prepare("SELECT is_admin FROM users WHERE id = ?")
    .bind(session.userId).first<{ is_admin: number }>();
  if (!admin?.is_admin) return c.json({ error: "Přístup odepřen" }, 403);

  const body = await c.req.json<{ userId: string; newPassword: string }>();
  if (!body.userId || !body.newPassword) return c.json({ error: "Chybí údaje" }, 400);

  const pwErr = validatePassword(body.newPassword);
  if (pwErr) return c.json({ error: pwErr }, 400);

  const newHash = await hashPassword(body.newPassword);
  await storePassword(c.env.DB, body.userId, newHash);

  // Admin mění heslo typicky u ztraceného nebo napadeného účtu: staré relace musí skončit.
  await deleteAllUserSessions(c.env.SESSION_KV, body.userId)
    .catch((e) => logger.warn({ module: "auth" }, "delete all sessions after admin pw change", e));

  return c.json({ ok: true });
});

// GET /auth/admin/users — list users (admin only)
authRouter.get("/admin/users", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const admin = await c.env.DB.prepare("SELECT is_admin FROM users WHERE id = ?")
    .bind(session.userId).first<{ is_admin: number }>();
  if (!admin?.is_admin) return c.json({ error: "Přístup odepřen" }, 403);

  const users = await c.env.DB.prepare(
    // U21 tým se váže na stejného uživatele jako jeho A-tým (parent_team_id),
    // takže bez tohohle filtru měl každý manažer v seznamu DVA řádky — na testu
    // 59 řádků na 38 uživatelů. Na U21 se nikdo zvlášť nepřihlašuje, takže
    // relevantní je vždycky A-tým.
    "SELECT u.id, u.email, u.is_admin, u.last_login_at, u.last_activity_at, u.created_at, t.name as team_name, v.district FROM users u LEFT JOIN teams t ON t.user_id = u.id AND t.name NOT LIKE 'DELETED%' AND t.parent_team_id IS NULL LEFT JOIN villages v ON t.village_id = v.id WHERE u.id != 'ai' ORDER BY u.email"
  ).all();

  return c.json(users.results);
});

/**
 * DELETE /auth/admin/users/:userId — smazání účtu.
 *
 * ZÁMĚRNĚ jen pro účty BEZ TÝMU. Účet s týmem drží hráče, zápasy, finance
 * i historii; jeho smazání by znamenalo kaskádu přes desítky tabulek a osiřelá
 * data (přesně to, co po nepovedeném wipe zůstalo v testovací databázi).
 * Na takový případ je správná cesta tým převést nebo označit jako opuštěný,
 * ne mazat účet z administrace.
 *
 * Na uživatele se váží jen tabulky `teams` a `managers` — když nemá tým,
 * nemá ani manažera, takže stačí smazat řádek v `users`.
 */
authRouter.delete("/admin/users/:userId", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  const admin = await c.env.DB.prepare("SELECT is_admin FROM users WHERE id = ?")
    .bind(session.userId).first<{ is_admin: number }>();
  if (!admin?.is_admin) return c.json({ error: "Přístup odepřen" }, 403);

  const userId = c.req.param("userId");
  if (userId === "ai") return c.json({ error: "Systémový účet 'ai' smazat nelze" }, 400);
  if (userId === session.userId) return c.json({ error: "Vlastní účet smazat nelze" }, 400);

  const user = await c.env.DB.prepare("SELECT id, email FROM users WHERE id = ?")
    .bind(userId).first<{ id: string; email: string }>();
  if (!user) return c.json({ error: "Účet neexistuje" }, 404);

  // Rozhodující pojistka. Počítají se VŠECHNY týmy včetně U21 a DELETED —
  // kdyby se filtrovaly jako v seznamu, dal by se smazat účet, který tým má.
  const tymy = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM teams WHERE user_id = ?")
    .bind(userId).first<{ n: number }>();
  if ((tymy?.n ?? 0) > 0) {
    return c.json({ error: `Účet má ${tymy?.n} tým(y), smazat jde jen účet bez týmu` }, 400);
  }

  const manazeri = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM managers WHERE user_id = ?")
    .bind(userId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: "auth" }, "kontrola manažerů při mazání účtu", e); return null; });
  if ((manazeri?.n ?? 0) > 0) {
    return c.json({ error: "Účet má navázaného manažera, smazat nelze" }, 400);
  }

  await c.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
  logger.info({ module: "auth" }, `admin smazal účet bez týmu: ${user.email}`);

  // Pozn.: session v KV se nemaže — nejde je podle uživatele dohledat. Vyprší
  // sama (30 dní) a bez týmu se s ní stejně nedá nic dělat.
  return c.json({ ok: true, smazano: user.email });
});
export { authRouter };
