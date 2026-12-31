/** Liga veteránů: stránka /veterani, detail zápasu a správa. Pravidla jsou v src/veterans. */

import { Hono, type Context } from "hono";
import type { Bindings } from "../index";
import { requireOwnedTeamRead, requireTeamOwnership } from "../auth/middleware";
import { carpNow } from "../golden-carp/clock";
import { logger } from "../lib/logger";
import { adminView, cancelCup, startCup, stepCup } from "../veterans/admin";
import { setRelease } from "../veterans/release";
import { activeCup, latestCup, M, type CupRow, type Outcome } from "../veterans/store";
import { loadCupStats } from "../veterans/stats";
import { loadMatchDetail, loadOverview, loadSquadView } from "../veterans/view";

type Ctx = Context<{ Bindings: Bindings }>;

export const veteransRouter = new Hono<{ Bindings: Bindings }>();

veteransRouter.use("/teams/:teamId/veterans/*", requireTeamOwnership);

/** Rozbité nebo prázdné tělo se bere jako prázdný objekt: kontrola hodnot pod tím vrátí 400, ne chybu serveru. */
async function readBody(c: Ctx): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await c.req.json();
    return body && typeof body === "object" ? body as Record<string, unknown> : {};
  } catch (e) {
    logger.warn({ module: M }, "nečitelné tělo požadavku", e);
    return {};
  }
}

/** Provede změnu v běžícím ročníku; odmítnutí jde ven jako 409 s důvodem. */
async function change(c: Ctx, apply: (cup: CupRow, teamId: string, now: Date) => Promise<Outcome>): Promise<Response> {
  const cup = await activeCup(c.env.DB);
  if (!cup) return c.json({ error: "Liga veteránů teď neběží." }, 409);
  const result = await apply(cup, c.req.param("teamId") ?? "", await carpNow(c.env));
  return result.ok ? c.json({ ok: true }) : c.json({ error: result.error }, 409);
}

veteransRouter.get("/teams/:teamId/veterans", async (c) => {
  const teamId = c.req.param("teamId");
  return (await requireOwnedTeamRead(c, teamId)) ?? c.json(await loadOverview(c.env.DB, teamId));
});

veteransRouter.post("/teams/:teamId/veterans/release", async (c) => {
  const { playerId, go } = await readBody(c);
  if (typeof playerId !== "string" || typeof go !== "boolean") return c.json({ error: "Chybí, koho a jestli pouštíš." }, 400);
  return change(c, (cup, teamId, now) => setRelease(c.env.DB, cup, teamId, playerId, go, "coach", now));
});

// Zápas ve stejném tvaru jako /cup-matches/:id.
veteransRouter.get("/veteran-matches/:id", async (c) => {
  const match = await loadMatchDetail(c.env.DB, c.req.param("id"));
  return match ? c.json(match) : c.json({ error: "Match not found" }, 404);
});

veteransRouter.get("/veteran-stats", async (c) => {
  const cup = await latestCup(c.env.DB);
  return c.json({ players: cup ? await loadCupStats(c.env.DB, cup.id) : [] });
});

veteransRouter.get("/veteran-squads/:id", async (c) => {
  const squad = await loadSquadView(c.env.DB, c.req.param("id"));
  return squad ? c.json(squad) : c.json({ error: "Tenhle výběr neexistuje." }, 404);
});

// ── Správa (přístup hlídá requireAdmin na /api/admin/*) ──

veteransRouter.get("/admin/veterans", async (c) => c.json(await adminView(c.env.DB)));

veteransRouter.post("/admin/veterans/start", async (c) => {
  const raw = c.req.query("nominationDays");
  const days = raw === undefined ? undefined : Number(raw);
  if (days !== undefined && !(Number.isInteger(days) && days >= 1 && days <= 14)) return c.json({ error: "Do nominací může být 1 až 14 dní." }, 400);
  const result = await startCup(c.env, await carpNow(c.env), { nominationDays: days, once: c.req.query("once") === "1" });
  return result.ok ? c.json(result) : c.json({ error: result.error }, 409);
});

veteransRouter.post("/admin/veterans/step", async (c) => {
  const done = await stepCup(c.env, await carpNow(c.env));
  return done ? c.json({ ok: true, done }) : c.json({ error: "Liga veteránů teď neběží." }, 409);
});

veteransRouter.post("/admin/veterans/cancel", async (c) =>
  (await cancelCup(c.env.DB)) ? c.json({ ok: true }) : c.json({ error: "Není co rušit." }, 409));
