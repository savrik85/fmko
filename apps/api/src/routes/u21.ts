/**
 * U21 endpointy — squad, přesuny A↔U21, povýšení.
 * Read endpointy pro tabulku/rozpis využívají existing /api/leagues/:id.
 */

import { Hono, type Context } from "hono";
import type { Bindings } from "../index";
import { requireTeamOwnership } from "../auth/middleware";
import { logger } from "../lib/logger";
import { buyU21Gear, loadU21Gear, repairU21Gear } from "../services/u21-equipment";
import { saveU21Lineup, u21LineupView } from "../services/u21-lineup";
import { promotePlayerFromU21, sendPlayerToU21 } from "../services/u21-moves";
import { olderPlayersView, requestOlderPlayers } from "../services/u21-older-players";

const u21Router = new Hono<{ Bindings: Bindings }>();

u21Router.use("/teams/:teamId/u21/*", requireTeamOwnership);
u21Router.use("/teams/:teamId/players/:playerId/send-to-u21", requireTeamOwnership);

/**
 * Discovery: ke kterému U21 týmu a U21 lize patří daný A-tým.
 */
u21Router.get("/teams/:teamId/u21", async (c) => {
  const teamId = c.req.param("teamId");

  const u21Team = await c.env.DB.prepare(
    "SELECT id, league_id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'"
  ).bind(teamId).first<{ id: string; league_id: string | null }>();

  if (!u21Team) return c.json({ u21TeamId: null, u21LeagueId: null });
  return c.json({ u21TeamId: u21Team.id, u21LeagueId: u21Team.league_id });
});

/**
 * Kolik by U21 klubu přinesla, kdyby sezóna skončila dnes, a o co se začne hrát až příští sezónu.
 * Zvlášť, ne v předchozí cestě: tu volá i přehled a srovnání hráčů, které tabulku soutěže počítat
 * nepotřebují.
 */
u21Router.get("/teams/:teamId/u21/season-reward", async (c) => {
  const teamId = c.req.param("teamId");
  const [{ u21SeasonReward }, { u21NextSeason }] = await Promise.all([import("../season/u21-rewards"), import("../league/u21-promotion")]);
  const [seasonReward, nextSeason] = await Promise.all([u21SeasonReward(c.env.DB, teamId), u21NextSeason(c.env.DB, teamId)]);
  return c.json({ seasonReward, nextSeason });
});

/** Jaké jméno má U21 mezi mladými, k čemu to je a kde se vzalo. Vidí jen majitel (auth/team-read-guard.ts). */
u21Router.get("/teams/:teamId/u21/reputation", async (c) => {
  const { loadU21ReputationView } = await import("../season/u21-reputation");
  const view = await loadU21ReputationView(c.env.DB, c.req.param("teamId"));
  return view ? c.json(view) : c.json({ error: "Klub nemá U21." }, 404);
});

/**
 * Squad U21 týmu — všichni hráči s flagem o návratu.
 */
u21Router.get("/teams/:teamId/u21/players", async (c) => {
  const teamId = c.req.param("teamId");
  // Přesné atributy, povaha, mzdy a stav dorostu patří jen majiteli. `requireTeamOwnership`
  // GET propouští, takže dřív tenhle seznam četl kdokoli, i bez přihlášení.
  const { rejectUnlessOwner } = await import("../auth/divak");
  const rejected = await rejectUnlessOwner(c, teamId);
  if (rejected) return rejected;

  const u21Team = await c.env.DB.prepare(
    "SELECT id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'"
  ).bind(teamId).first<{ id: string }>();
  if (!u21Team) return c.json({ error: "U21 tým neexistuje" }, 404);

  const rows = await c.env.DB.prepare(
    `SELECT id, first_name, last_name, nickname, age, position, overall_rating,
            skills, physical, personality, life_context, avatar, weekly_wage, status,
            parent_club_id, next_match_return, u21_return_week, coach_relationship, skills_max, experience
       FROM players
      WHERE team_id = ?
      ORDER BY overall_rating DESC`
  ).bind(u21Team.id).all<Record<string, unknown>>();

  // Zranění a absence potřebuje tabulka atributů U21, stejně jako kádr áčka.
  // Podle hráčů, ne `injuries.team_id`: hráč zraněný v áčku si zranění nese i do U21.
  const activeInjuries = await c.env.DB.prepare(
    "SELECT player_id, type, days_remaining FROM injuries WHERE days_remaining > 0 AND player_id IN (SELECT id FROM players WHERE team_id = ?)"
  ).bind(u21Team.id).all<{ player_id: string; type: string; days_remaining: number }>()
    .catch((e) => { logger.warn({ module: "u21" }, "fetch u21 injuries", e); return { results: [] }; });
  const injuryByPlayer = new Map(activeInjuries.results.map((r) => [r.player_id, { type: r.type, daysRemaining: r.days_remaining }]));

  const players = rows.results.map((row) => {
    const lifeContext = row.life_context ? JSON.parse(row.life_context as string) : null;
    return {
      ...row,
      skills: row.skills ? JSON.parse(row.skills as string) : null,
      physical: row.physical ? JSON.parse(row.physical as string) : null,
      personality: row.personality ? JSON.parse(row.personality as string) : null,
      lifeContext,
      avatar: row.avatar ? JSON.parse(row.avatar as string) : null,
      injury: injuryByPlayer.get(row.id as string) ?? null,
      absence: (lifeContext as Record<string, unknown> | null)?.absence ?? null,
    };
  });

  return c.json({ players });
});

/** Přání trenéra k sestavě U21, kádr a kdo v příštím zápase nemůže. Vidí jen majitel. */
u21Router.get("/teams/:teamId/u21/lineup", async (c) => {
  const teamId = c.req.param("teamId");
  const { rejectUnlessOwner } = await import("../auth/divak");
  const rejected = await rejectUnlessOwner(c, teamId);
  if (rejected) return rejected;
  const view = await u21LineupView(c.env.DB, teamId);
  return view ? c.json(view) : c.json({ error: "Klub nemá U21." }, 404);
});

/** Rozbor U21: nejsilnější jedenáctka, koho doplnit a srovnání s ligou od asistenta. Vidí jen majitel. */
u21Router.get("/teams/:teamId/u21/analysis", async (c) => {
  const teamId = c.req.param("teamId");
  const { rejectUnlessOwner } = await import("../auth/divak");
  const rejected = await rejectUnlessOwner(c, teamId);
  if (rejected) return rejected;
  const { loadU21Analysis } = await import("../analysis/u21-analysis");
  const analysis = await loadU21Analysis(c.env.DB, teamId);
  return analysis ? c.json(analysis) : c.json({ error: "Klub nemá U21." }, 404);
});

/** Uloží formaci a hráče, kteří musí hrát (services/u21-lineup.ts). Platí do odvolání. */
u21Router.put("/teams/:teamId/u21/lineup", async (c) => {
  const body = await c.req.json<unknown>().catch((e) => {
    logger.warn({ module: "u21" }, "parse u21 lineup body", e);
    return null;
  });
  const res = await saveU21Lineup(c.env.DB, c.req.param("teamId"), body);
  return res.ok ? c.json({ ok: true }) : c.json({ error: res.error }, res.status);
});

/** Vybavení U21 do zápasu: co má, co jí klub může koupit a za kolik ho opraví. Vidí jen majitel. */
u21Router.get("/teams/:teamId/u21/equipment", async (c) => {
  const teamId = c.req.param("teamId");
  const { rejectUnlessOwner } = await import("../auth/divak");
  const rejected = await rejectUnlessOwner(c, teamId);
  if (rejected) return rejected;
  const gear = await loadU21Gear(c.env.DB, teamId);
  return gear ? c.json({ gear }) : c.json({ error: "Klub nemá U21." }, 404);
});

/** Kategorie a u nákupu potvrzená úroveň z těla požadavku. Cokoli jiného nezná žádná služba, takže skončí stejnou chybou. */
async function gearRequest(c: Context<{ Bindings: Bindings }>): Promise<{ category: string; level: number | null }> {
  const body = await c.req.json<{ category?: unknown; level?: unknown } | null>().catch((e) => {
    logger.warn({ module: "u21" }, "parse u21 equipment body", e);
    return null;
  });
  return { category: typeof body?.category === "string" ? body.category : "", level: typeof body?.level === "number" ? body.level : null };
}

/** Koupí U21 lepší kus za polovinu ceny áčka (services/u21-equipment.ts). */
u21Router.post("/teams/:teamId/u21/equipment/upgrade", async (c) => {
  const { category, level } = await gearRequest(c);
  const res = await buyU21Gear(c.env.DB, c.req.param("teamId"), category, level);
  return res.ok ? c.json(res) : c.json({ error: res.error }, res.status);
});

/** Opraví kus U21 na 100 % za polovinu ceny áčka. */
u21Router.post("/teams/:teamId/u21/equipment/repair", async (c) => {
  const res = await repairU21Gear(c.env.DB, c.req.param("teamId"), (await gearRequest(c)).category);
  return res.ok ? c.json(res) : c.json({ error: res.error }, res.status);
});

/** Výjimka pro starší hráče: kolik hráčů U21 chybí, kdo z áčka smí jít a jak je na tom žádost. Vidí jen majitel. */
u21Router.get("/teams/:teamId/u21/older-players", async (c) => {
  const teamId = c.req.param("teamId");
  const { rejectUnlessOwner } = await import("../auth/divak");
  const rejected = await rejectUnlessOwner(c, teamId);
  if (rejected) return rejected;
  return c.json({ olderPlayers: await olderPlayersView(c.env.DB, teamId) });
});

/** Požádá vedení soutěže o výjimku (services/u21-older-players.ts). */
u21Router.post("/teams/:teamId/u21/older-players", async (c) => {
  const body = await c.req.json<unknown>().catch((e) => {
    logger.warn({ module: "u21" }, "parse older players body", e);
    return null;
  });
  const res = await requestOlderPlayers(c.env.DB, c.req.param("teamId"), body);
  return res.ok ? c.json(res) : c.json({ error: res.error }, res.status);
});

/**
 * A → U21: pošle hráče (do 21 let) z A do U21.
 *  - mode='permanent': hráč zůstává v U21 dokud manažer nepovýší
 *  - mode='next_match': hráč se vrátí po nejbližším U21 zápase
 */
u21Router.post("/teams/:teamId/players/:playerId/send-to-u21", async (c) => {
  const teamId = c.req.param("teamId");
  const playerId = c.req.param("playerId");
  const body = await c.req.json<{ mode?: string }>().catch((e) => {
    logger.warn({ module: "u21" }, "parse send-to-u21 body", e);
    return {} as { mode?: string };
  });
  const mode = body.mode === "next_match" ? "next_match" : "permanent";
  // Pravidla přesunu v services/u21-moves.ts, sdílí je AI trenér.
  const res = await sendPlayerToU21(c.env.DB, teamId, playerId, mode);
  if (!res.ok) return c.json({ error: res.error }, res.status);
  return c.json({ ok: true, mode: res.mode });
});

/**
 * U21 → A: povýší hráče zpět do A-týmu (vždy trvale).
 */
u21Router.post("/teams/:teamId/u21/players/:playerId/promote", async (c) => {
  const teamId = c.req.param("teamId");
  const playerId = c.req.param("playerId");
  const res = await promotePlayerFromU21(c.env.DB, teamId, playerId);
  if (!res.ok) return c.json({ error: res.error }, res.status);
  return c.json({ ok: true });
});

/**
 * Růst hráčů U21 týmu za posledních N dní (default 30):
 *   - SUM(change) z training_log per player_id
 *   - filtruje aktuální U21 squad
 * Vrací jen totaly > 0.
 */
u21Router.get("/teams/:teamId/u21/growth", async (c) => {
  const teamId = c.req.param("teamId");
  const days = Math.max(1, Math.min(365, parseInt(c.req.query("days") ?? "30", 10) || 30));

  const u21Team = await c.env.DB.prepare(
    "SELECT id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'"
  ).bind(teamId).first<{ id: string }>();
  if (!u21Team) return c.json({ growth: [] });

  const rows = await c.env.DB.prepare(
    `SELECT tl.player_id, SUM(tl.change) as total
       FROM training_log tl
       JOIN players p ON p.id = tl.player_id
      WHERE p.team_id = ?
        AND tl.created_at > datetime('now', ?)
      GROUP BY tl.player_id
      HAVING total > 0`
  ).bind(u21Team.id, `-${days} days`).all<{ player_id: string; total: number }>();

  return c.json({
    days,
    growth: rows.results.map((r) => ({ playerId: r.player_id, totalChange: r.total })),
  });
});

export default u21Router;
