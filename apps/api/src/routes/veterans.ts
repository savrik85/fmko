/** Liga veteránů: stránka /veterani, detail zápasu a správa. Pravidla jsou v src/veterans. */

import { Hono, type Context } from "hono";
import type { Bindings } from "../index";
import { requireOwnedTeamRead, requireTeamOwnership } from "../auth/middleware";
import { carpNow } from "../golden-carp/clock";
import { logger } from "../lib/logger";
import { adminView, cancelCup, startCup, stepCup } from "../veterans/admin";
import { castVote, setCandidacy, takeSquad, type Outcome } from "../veterans/election";
import { saveLineup, type SquadLineup } from "../veterans/lineup";
import { saveNomination } from "../veterans/nomination";
import { setRelease } from "../veterans/release";
import { saveSquadName } from "../veterans/squad-names";
import { activeCup, M, type CupRow } from "../veterans/store";
import { loadCoachView, loadMatchDetail, loadOverview } from "../veterans/view";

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
  return (await requireOwnedTeamRead(c, teamId)) ?? c.json(await loadOverview(c.env.DB, teamId, await carpNow(c.env)));
});

// Podklady pro nominaci a sestavu, jen pro vedoucího výběru.
veteransRouter.get("/teams/:teamId/veterans/squad", async (c) => {
  const teamId = c.req.param("teamId");
  const denied = await requireOwnedTeamRead(c, teamId);
  if (denied) return denied;
  const view = await loadCoachView(c.env.DB, teamId);
  return view ? c.json(view) : c.json({ error: "Výběr tvojí ligy nevedeš." }, 403);
});

veteransRouter.post("/teams/:teamId/veterans/candidacy", async (c) => {
  const { stand } = await readBody(c);
  if (typeof stand !== "boolean") return c.json({ error: "Chybí, jestli kandiduješ." }, 400);
  return change(c, (cup, teamId, now) => setCandidacy(c.env.DB, cup, teamId, stand, now));
});

veteransRouter.post("/teams/:teamId/veterans/vote", async (c) => {
  const { teamId: candidate } = await readBody(c);
  if (typeof candidate !== "string" || !candidate) return c.json({ error: "Vyber, komu dáš hlas." }, 400);
  return change(c, (cup, teamId, now) => castVote(c.env.DB, cup, teamId, candidate, now));
});

veteransRouter.post("/teams/:teamId/veterans/coach", (c) => change(c, (cup, teamId) => takeSquad(c.env.DB, cup, teamId)));

veteransRouter.post("/teams/:teamId/veterans/name", async (c) => {
  const { name } = await readBody(c);
  if (typeof name !== "string") return c.json({ error: "Chybí název výběru." }, 400);
  return change(c, (cup, teamId) => saveSquadName(c.env.DB, cup, teamId, name));
});

veteransRouter.put("/teams/:teamId/veterans/nomination", async (c) => {
  const { players } = await readBody(c);
  if (!Array.isArray(players) || !players.every((id) => typeof id === "string")) return c.json({ error: "Nominace není úplná." }, 400);
  return change(c, (cup, teamId, now) => saveNomination(c.env.DB, cup, teamId, players, now));
});

function isLineup(value: unknown): value is SquadLineup {
  const x = value as Partial<SquadLineup> | null;
  return !!x && [x.formation, x.tactic, x.hardness].every((v) => typeof v === "string") && Array.isArray(x.starters)
    && x.starters.every((p: unknown) => typeof (p as { playerId?: unknown } | null)?.playerId === "string" && typeof (p as { matchPosition?: unknown }).matchPosition === "string");
}

// `null` vrátí výběr k nejlepší jedenáctce.
veteransRouter.put("/teams/:teamId/veterans/lineup", async (c) => {
  const { lineup } = await readBody(c);
  if (lineup !== null && !isLineup(lineup)) return c.json({ error: "Sestava není úplná." }, 400);
  return change(c, (cup, teamId) => saveLineup(c.env.DB, cup, teamId, lineup));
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

// ── Správa (přístup hlídá requireAdmin na /api/admin/*) ──

veteransRouter.get("/admin/veterans", async (c) => c.json(await adminView(c.env.DB)));

veteransRouter.post("/admin/veterans/start", async (c) => {
  const days = (name: string) => {
    const raw = c.req.query(name);
    return raw === undefined ? undefined : Number(raw);
  };
  const opts = { votingDays: days("votingDays"), nominationDays: days("nominationDays") };
  if (Object.values(opts).some((d) => d !== undefined && !(Number.isInteger(d) && d >= 1 && d <= 14))) return c.json({ error: "Volba i nominace můžou trvat 1 až 14 dní." }, 400);
  const result = await startCup(c.env, await carpNow(c.env), opts);
  return result.ok ? c.json(result) : c.json({ error: result.error }, 409);
});

veteransRouter.post("/admin/veterans/step", async (c) => {
  const done = await stepCup(c.env, await carpNow(c.env));
  return done ? c.json({ ok: true, done }) : c.json({ error: "Liga veteránů teď neběží." }, 409);
});

veteransRouter.post("/admin/veterans/cancel", async (c) =>
  (await cancelCup(c.env.DB)) ? c.json({ ok: true }) : c.json({ error: "Není co rušit." }, 409));
