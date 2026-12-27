/**
 * Zapomenuté heslo. Hra e-maily neposílá, odkaz proto posílá správce ručně:
 *   1. hráč požádá (web /zapomenute-heslo), správci přijde oznámení,
 *   2. správce v administraci (záložka Lidé) vyrobí jednorázový odkaz a pošle ho na e-mail účtu,
 *   3. hráč si na odkazu nastaví nové heslo a všude jinde se odhlásí.
 * Odpověď na žádost je pro známý i neznámý e-mail stejná.
 */

import { Hono, type Context } from "hono";
import type { Bindings } from "../index";
import { bumpCounters, counterKey, normalizeClientAddress, UNKNOWN_IP } from "../auth/attempt-limiter";
import { hashPassword, validatePassword } from "../auth/password";
import { deleteAllUserSessions } from "../auth/session";
import { logger } from "../lib/logger";
import { notifyAdmins } from "../lib/notify-admins";
import { hashActivationToken, newToken } from "./registration";

const M = "password-reset";
const ADMIN_LINK = "/admin?tab=lide";
const WINDOW_SECONDS = 60 * 60;
/** Nejvýš tolik žádostí za hodinu z jedné adresy. */
const REQUEST_IP_MAX = 10;
/** Nejvýš tolikrát za hodinu se kvůli jednomu účtu ozve správci oznámení. */
const NOTICE_MAX = 3;
/** Hráč, který čeká, správce znovu upozorní nejdřív za den. */
const REMIND_AFTER_MS = 24 * 3600_000;
/** Odkaz jde ručně e-mailem, hráč ho nemusí otevřít hned. */
const LINK_VALID_MS = 48 * 3600_000;
const DEAD_LINK = "Odkaz už neplatí. Požádej prosím o nový.";

export const passwordResetRouter = new Hono<{ Bindings: Bindings }>();

/** Tělo požadavku jako objekt. Loguje se jen druh chyby, ve vstupu můžou být hesla a odkazy. */
async function bodyOf(c: Context<{ Bindings: Bindings }>): Promise<Record<string, unknown>> {
  const body = await c.req.json<unknown>().catch((e) => {
    logger.warn({ module: M }, `neplatné tělo požadavku (${e instanceof Error ? e.name : typeof e})`);
    return null;
  });
  return body && typeof body === "object" ? body as Record<string, unknown> : {};
}

const isToken = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

passwordResetRouter.post("/password-reset/request", async (c) => {
  const { email: rawEmail } = await bodyOf(c);
  const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "Zadej platný e-mail." }, 400);

  let noticesSoFar: number;
  try {
    const ipKey = await counterKey("password-reset-ip", normalizeClientAddress(c.req.header("CF-Connecting-IP") ?? UNKNOWN_IP));
    const emailKey = await counterKey("password-reset-email", email);
    const counts = await bumpCounters(c.env.DB, [ipKey, emailKey], WINDOW_SECONDS);
    if ((counts.get(ipKey) ?? Infinity) > REQUEST_IP_MAX) return c.json({ error: "Příliš mnoho žádostí. Zkus to prosím za hodinu." }, 429);
    noticesSoFar = counts.get(emailKey) ?? Infinity;
  } catch (e) {
    logger.error({ module: M }, "počítadlo žádostí o heslo", e);
    c.header("Retry-After", "30");
    return c.json({ error: "Žádost teď nejde odeslat. Zkus to prosím za chvíli." }, 503);
  }

  const user = await c.env.DB.prepare(
    `SELECT u.id, (SELECT t.name FROM teams t WHERE t.user_id = u.id AND t.parent_team_id IS NULL LIMIT 1) AS team_name
       FROM users u WHERE LOWER(u.email) = ? AND u.id <> 'ai'`,
  ).bind(email).first<{ id: string; team_name: string | null }>();
  if (user) {
    const now = new Date();
    const open = await c.env.DB.prepare("SELECT status, asked_at FROM password_resets WHERE user_id = ? AND status IN ('requested', 'sent')")
      .bind(user.id).first<{ status: string; asked_at: string }>();
    // Odeslaný odkaz platí dál, žádost se jen znovu ozve.
    await c.env.DB.prepare(
      `INSERT INTO password_resets (id, user_id, status, created_at, asked_at) VALUES (?1, ?2, 'requested', ?3, ?3)
       ON CONFLICT (user_id) WHERE status IN ('requested', 'sent') DO UPDATE SET asked_at = excluded.asked_at`,
    ).bind(crypto.randomUUID(), user.id, now.toISOString()).run();
    const waiting = open?.status === "requested" && now.getTime() - Date.parse(open.asked_at) < REMIND_AFTER_MS;
    if (!waiting && noticesSoFar <= NOTICE_MAX) {
      const who = user.team_name ? `Trenér klubu ${user.team_name}` : "Hráč bez klubu";
      await notifyAdmins(c.env, "Zapomenuté heslo", `${who} ${open ? "znovu " : ""}žádá o nové heslo. Vyrob odkaz a pošli ho.`, ADMIN_LINK, { smsButton: "Otevřít žádosti" });
    }
  }
  return c.json({ ok: true });
});

/** Otevřené žádosti pro správce, nejnovější nahoře. */
passwordResetRouter.get("/admin/password-resets", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.status, r.asked_at, r.expires_at, u.email,
            (SELECT t.name FROM teams t WHERE t.user_id = u.id AND t.parent_team_id IS NULL LIMIT 1) AS team_name
       FROM password_resets r JOIN users u ON u.id = r.user_id
      WHERE r.status IN ('requested', 'sent') ORDER BY r.asked_at DESC LIMIT 100`,
  ).all();
  return c.json(results);
});

/** Vyrobí nový jednorázový odkaz. Token se vrací jen teď, předchozí odkaz tím přestane platit. */
passwordResetRouter.post("/admin/password-resets/:id/link", async (c) => {
  const token = newToken();
  const expiresAt = new Date(Date.now() + LINK_VALID_MS).toISOString();
  const row = await c.env.DB.prepare(
    `UPDATE password_resets SET status = 'sent', token_hash = ?, expires_at = ?
      WHERE id = ? AND status IN ('requested', 'sent')
      RETURNING (SELECT email FROM users WHERE id = password_resets.user_id) AS email`,
  ).bind(await hashActivationToken(token), expiresAt, c.req.param("id")).first<{ email: string }>();
  if (!row) return c.json({ error: "Žádost už neexistuje nebo je vyřízená." }, 404);
  return c.json({ token, email: row.email, expiresAt });
});

/** Zahodí žádost, kterou není potřeba řešit (hráč si vzpomněl). Odkaz tím přestane platit. */
passwordResetRouter.post("/admin/password-resets/:id/dismiss", async (c) => {
  const done = await c.env.DB.prepare("DELETE FROM password_resets WHERE id = ? AND status IN ('requested', 'sent')").bind(c.req.param("id")).run();
  if (done.meta.changes === 0) return c.json({ error: "Žádost už neexistuje nebo je vyřízená." }, 404);
  return c.json({ ok: true });
});

passwordResetRouter.post("/password-reset/check", async (c) => {
  const { token } = await bodyOf(c);
  const row = isToken(token) ? await c.env.DB.prepare(
    `SELECT u.email FROM password_resets r JOIN users u ON u.id = r.user_id
      WHERE r.token_hash = ? AND r.status = 'sent' AND r.expires_at > ?`,
  ).bind(await hashActivationToken(token), new Date().toISOString()).first<{ email: string }>() : null;
  return row ? c.json({ email: row.email }) : c.json({ error: DEAD_LINK }, 410);
});

passwordResetRouter.post("/password-reset/confirm", async (c) => {
  const { token, password } = await bodyOf(c);
  if (!isToken(token)) return c.json({ error: DEAD_LINK }, 410);
  const weak = typeof password === "string" ? validatePassword(password) : "Zadej nové heslo.";
  if (weak) return c.json({ error: weak }, 400);

  const tokenHash = await hashActivationToken(token);
  const passwordHash = await hashPassword(password as string);
  const now = new Date().toISOString();
  const owner = await c.env.DB.prepare("SELECT user_id FROM password_resets WHERE token_hash = ? AND status = 'sent' AND expires_at > ?")
    .bind(tokenHash, now).first<{ user_id: string }>();
  if (!owner) return c.json({ error: DEAD_LINK }, 410);
  // Kdo se do účtu dostal se starým heslem, musí ven. Odhlašuje se před změnou hesla: když to
  // nevyjde, nic se nezměnilo a hráč to stejným odkazem zkusí znovu.
  try {
    await deleteAllUserSessions(c.env.SESSION_KV, owner.user_id);
  } catch (e) {
    logger.error({ module: M }, `odhlášení zařízení před obnovou hesla účtu ${owner.user_id}`, e);
    c.header("Retry-After", "30");
    return c.json({ error: "Heslo se teď nepodařilo změnit. Zkus to prosím za chvíli znovu, odkaz platí dál." }, 503);
  }
  // Jedna dávka = jedna transakce: heslo se změní, jen když se zároveň spotřebuje odkaz.
  const [, used] = await c.env.DB.batch<{ user_id: string }>([
    c.env.DB.prepare(
      `UPDATE users SET password_hash = ?1
        WHERE id = (SELECT user_id FROM password_resets WHERE token_hash = ?2 AND status = 'sent' AND expires_at > ?3)`,
    ).bind(passwordHash, tokenHash, now),
    c.env.DB.prepare(
      `UPDATE password_resets SET status = 'used', used_at = ?2
        WHERE token_hash = ?1 AND status = 'sent' AND expires_at > ?2 RETURNING user_id`,
    ).bind(tokenHash, now),
  ]);
  const userId = used.results[0]?.user_id;
  if (!userId) return c.json({ error: DEAD_LINK }, 410);
  // Podruhé kvůli tomu, kdo se se starým heslem přihlásil právě mezi odhlášením a změnou.
  await deleteAllUserSessions(c.env.SESSION_KV, userId)
    .catch((e) => logger.error({ module: M }, `odhlášení zařízení po obnově hesla účtu ${userId}`, e));
  return c.json({ ok: true });
});
