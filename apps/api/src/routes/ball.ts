/** Okresní ples: volba trenéra ze stránky Události. Pravidla jsou v src/ball. */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { requireTeamOwnership } from "../auth/middleware";
import { answerBall } from "../ball/invite";
import { isRaffleGift } from "../ball/money";
import { M } from "../ball/store";
import { isEventChoice } from "../events/district-event";
import { carpNow } from "../golden-carp/clock";
import { logger } from "../lib/logger";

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
