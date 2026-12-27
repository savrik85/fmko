/** Oznámení autorům hry (účty s is_admin), když hráč něco pošle: hlášení chyby, přání Ježíškovi. */

import type { Bindings } from "../index";
import { createNotification } from "../community/notifications";
import { sendSystemSMS } from "../messaging/system-sms";
import { logger } from "./logger";

const M = "notify-admins";
/** Odesílatel zpráv pro správce v herním telefonu. */
const ADMIN_SMS_SENDER = "Správa hry";

/** Text na jeden řádek, nejvýš `max` znaků. */
export function excerpt(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Oznámení (s pushem) na hlavní klub každého admina. Chyba se zaloguje a odesílateli nic nepokazí.
 * `smsButton` = na druhé straně někdo čeká: správce dostane i SMS do herního telefonu s tlačítkem
 * na `link` (samotný zvoneček přehlédl, 2026-12-27).
 */
export async function notifyAdmins(env: Bindings, title: string, body: string, link: string, opts: { smsButton?: string } = {}): Promise<void> {
  const admins = await env.DB.prepare(
    `SELECT t.id FROM teams t JOIN users u ON u.id = t.user_id
      WHERE u.is_admin = 1 AND t.parent_team_id IS NULL`,
  ).all<{ id: string }>()
    .catch((e) => { logger.warn({ module: M }, `kluby adminů pro oznámení „${title}“`, e); return { results: [] as Array<{ id: string }> }; });
  for (const admin of admins.results) {
    try {
      await createNotification(env.DB, admin.id, "system", title, body, link, env);
    } catch (e) {
      logger.warn({ module: M }, `oznámení „${title}“ adminovi ${admin.id}`, e);
    }
    if (!opts.smsButton) continue;
    try {
      await sendSystemSMS(env.DB, admin.id, ADMIN_SMS_SENDER, `${title}. ${body}`, { type: "guide", href: link, label: opts.smsButton });
    } catch (e) {
      logger.warn({ module: M }, `SMS „${title}“ adminovi ${admin.id}`, e);
    }
  }
}
