/** Souhlas s měřením používání hry: uložení volby z lišty a z Nastavení. */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { getSession, getTokenFromRequest } from "../auth/session";
import { isAnalyticsChoice, saveAnalyticsChoice } from "../lib/analytics-consent";
import { logger } from "../lib/logger";

const M = "analytics-consent";

const analyticsConsentRouter = new Hono<{ Bindings: Bindings }>();

/** PUT /api/me/analytics-consent { choice: "granted" | "denied" } */
analyticsConsentRouter.put("/me/analytics-consent", async (c) => {
  const token = getTokenFromRequest(c);
  if (!token) return c.json({ error: "Nepřihlášen" }, 401);
  const session = await getSession(c.env.SESSION_KV, token);
  if (!session) return c.json({ error: "Neplatná session" }, 401);

  let body: { choice?: unknown } | null;
  try {
    body = await c.req.json();
  } catch (e) {
    logger.warn({ module: M }, "parse analytics-consent body", e);
    return c.json({ error: "Neplatné tělo požadavku" }, 400);
  }
  if (!isAnalyticsChoice(body?.choice)) return c.json({ error: "Měření jde jen povolit, nebo odmítnout" }, 400);
  if (!await saveAnalyticsChoice(c.env.DB, session.userId, body.choice, new Date())) return c.json({ error: "Účet nenalezen" }, 404);
  return c.json({ analyticsConsent: body.choice });
});

export { analyticsConsentRouter };
