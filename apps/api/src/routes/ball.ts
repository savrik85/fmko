/** Okresní ples: volba a hlas trenéra ze stránky Události a správa v adminu. Pravidla jsou v src/ball. */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { requireTeamOwnership } from "../auth/middleware";
import { ballTimes } from "../ball/calendar";
import { announceBalls, answerBall, inviteClubs, plannedBallDay } from "../ball/invite";
import { isRaffleGift } from "../ball/money";
import { BALL_SWITCH_KEY, loadBall, M } from "../ball/store";
import { castVote } from "../ball/vote";
import { isEventChoice } from "../events/district-event";
import { carpNow } from "../golden-carp/clock";
import { logger } from "../lib/logger";
import { activeSeasonNumber } from "../transfers/unrest";

export const ballRouter = new Hono<{ Bindings: Bindings }>();

ballRouter.use("/teams/:teamId/ball/*", requireTeamOwnership);

// PUT /api/teams/:teamId/ball/:eventId: s kým jdu, co dám do tomboly a koho zvu ke stolu.
ballRouter.put("/teams/:teamId/ball/:eventId", async (c) => {
  const body = await c.req.json<{ choice?: unknown; gift?: unknown; guest?: unknown } | null>()
    .catch((e) => { logger.warn({ module: M }, "nečitelné tělo požadavku", e); return null; });
  const guest = body?.guest ?? null;
  if (!body || !isEventChoice(body.choice)) return c.json({ error: "Vyber, jestli jdeš s klukama, sám, nebo vůbec." }, 400);
  if (!isRaffleGift(body.gift)) return c.json({ error: "Takovou cenu do tomboly dát nejde." }, 400);
  if (guest !== null && guest !== "sponsor" && guest !== "mayor") return c.json({ error: "Takového hosta pozvat nejde." }, 400);
  const result = await answerBall(c.env.DB, {
    eventId: c.req.param("eventId"), teamId: c.req.param("teamId"), choice: body.choice, gift: body.gift, guest,
  }, await carpNow(c.env));
  return result.ok ? c.json({ ok: true }) : c.json({ error: result.error }, 409);
});

// PUT /api/teams/:teamId/ball/:eventId/vote: hlas pro krále plesu, do neděle jde změnit.
ballRouter.put("/teams/:teamId/ball/:eventId/vote", async (c) => {
  const body = await c.req.json<{ playerId?: unknown } | null>()
    .catch((e) => { logger.warn({ module: M }, "nečitelné tělo hlasu", e); return null; });
  if (typeof body?.playerId !== "string" || !body.playerId) return c.json({ error: "Vyber, koho chceš za krále plesu." }, 400);
  const result = await castVote(c.env.DB, { eventId: c.req.param("eventId"), teamId: c.req.param("teamId"), playerId: body.playerId }, await carpNow(c.env));
  return result.ok ? c.json({ ok: true }) : c.json({ error: result.error }, 409);
});

// ── Správa (přístup hlídá requireAdmin na /api/admin/*) ──

ballRouter.get("/admin/ball", async (c) => {
  const db = c.env.DB;
  const season = await activeSeasonNumber(db);
  const [enabled, plannedDay, balls] = await Promise.all([
    c.env.CACHE_KV?.get(BALL_SWITCH_KEY).then((v) => v !== "off"),
    season ? plannedBallDay(db, season) : null,
    db.prepare(
      `SELECT e.id, e.place, e.event_date AS day, e.status, e.king_decided_at IS NOT NULL AS closed,
              COUNT(dt.team_id) AS invited, COALESCE(SUM(dt.choice = 'with_players'), 0) AS withPlayers,
              COALESCE(SUM(dt.choice = 'alone'), 0) AS alone, COALESCE(SUM(dt.choice = 'skip'), 0) AS skipped
         FROM district_events e LEFT JOIN district_event_teams dt ON dt.event_id = e.id
        WHERE e.kind = 'ball' AND e.season_number = ? GROUP BY e.id ORDER BY e.id`,
    ).bind(season ?? 0).all(),
  ]);
  return c.json({ enabled: enabled ?? true, plannedDay, balls: balls.results });
});

// Vypínač: vypnutý ples se sám neohlásí, už ohlášený doběhne.
ballRouter.put("/admin/ball", async (c) => {
  const body = await c.req.json<{ enabled?: unknown } | null>()
    .catch((e) => { logger.warn({ module: M }, "nečitelné tělo vypínače", e); return null; });
  if (typeof body?.enabled !== "boolean") return c.json({ error: "Chybí enabled (true | false)." }, 400);
  if (!c.env.CACHE_KV) return c.json({ error: "Není kam vypínač uložit." }, 503);
  if (body.enabled) await c.env.CACHE_KV.delete(BALL_SWITCH_KEY);
  else await c.env.CACHE_KV.put(BALL_SWITCH_KEY, "off");
  return c.json({ ok: true, enabled: body.enabled });
});

// Ohlásit ples hned na daný pátek, i s vypnutým automatem. Pozvánky odejdou rovnou.
ballRouter.post("/admin/ball/announce", async (c) => {
  const body = await c.req.json<{ day?: unknown } | null>()
    .catch((e) => { logger.warn({ module: M }, "nečitelné tělo ohlášení", e); return null; });
  const day = typeof body?.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : null;
  if (!day || new Date(`${day}T12:00:00Z`).getUTCDay() !== 5) return c.json({ error: "Ples může být jen v pátek (den ve tvaru 2027-01-15)." }, 400);
  const now = await carpNow(c.env);
  if (now.toISOString() >= ballTimes(day).deadlineAt) return c.json({ error: "Tenhle pátek už byl." }, 400);
  const created = await announceBalls(c.env, now, day);
  if (!created.length) return c.json({ error: "Letošní ples už ohlášený je." }, 409);
  let invited = 0;
  for (const id of created) {
    const ball = await loadBall(c.env.DB, id);
    if (ball) invited += await inviteClubs(c.env, ball, now);
  }
  return c.json({ ok: true, created, invited });
});
