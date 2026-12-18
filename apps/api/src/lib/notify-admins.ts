/** Oznámení autorům hry (účty s is_admin), když hráč něco pošle: hlášení chyby, přání Ježíškovi. */

import type { Bindings } from "../index";
import { createNotification } from "../community/notifications";
import { logger } from "./logger";

const M = "notify-admins";

/** Text na jeden řádek, nejvýš `max` znaků. */
export function excerpt(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Oznámení (s pushem) na hlavní klub každého admina. Chyba se zaloguje a odesílateli nic nepokazí. */
export async function notifyAdmins(env: Bindings, title: string, body: string, link: string): Promise<void> {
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
  }
}
