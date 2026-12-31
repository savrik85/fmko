/**
 * Vánoční stránka (web /vanoce): poděkování za hraní a nepovinné přání Ježíškovi.
 * Dárek pro klub (web /vanoce/darek) má pravidla v christmas/gifts.ts.
 * Stejně se jednou na účet ukáže i novoroční přání (web /novy-rok), jen 1. ledna.
 *
 * Každému účtu se ukáže jednou, do konce Štědrého dne. Že ji hráč viděl, ví databáze
 * a ne prohlížeč, takže po zavření na mobilu nevyskočí znovu na počítači.
 * Přání čte autor hry v administraci (záložka Hlášení).
 */

import { Hono, type Context } from "hono";
import { CHRISTMAS_WISH_MAX, CHRISTMAS_YEAR, NEW_YEAR_CARD, isChristmasOpen, isNewYearsDay } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { requireAuth } from "../auth/middleware";
import { deliverGift, getGift, openGift } from "../christmas/gifts";
import { logger } from "../lib/logger";
import { excerpt, notifyAdmins } from "../lib/notify-admins";

const M = "christmas";
const ADMIN_LINK = "/admin?tab=hlaseni";

export interface ChristmasCard {
  /** Má se stránka hráči teď otevřít? True dostane účet jen jednou. */
  show: boolean;
  /** Přání, které už hráč poslal. */
  wish: string | null;
}

/**
 * Zabere účtu jediné zobrazení stránky. Rozhoduje zápis do databáze, ne prohlížeč: když hráč
 * otevře hru na mobilu i na počítači (třeba i naráz), řádek založí jen jeden z nich a druhý dostane false.
 *
 * Nový účet stránku hned nedostane: první den hráč prochází založením klubu
 * a poděkování za hraní by mu nedávalo smysl.
 */
async function claimCard(db: D1Database, userId: string, card: number, now: Date): Promise<boolean> {
  const claimed = await db.prepare(
    `INSERT INTO christmas_cards (user_id, year)
     SELECT id, ?1 FROM users WHERE id = ?2 AND datetime(created_at) <= datetime(?3, '-1 day')
     ON CONFLICT (user_id, year) DO NOTHING`,
  ).bind(card, userId, now.toISOString()).run();
  return claimed.meta.changes > 0;
}

export async function openChristmasCard(db: D1Database, userId: string, now: Date): Promise<ChristmasCard> {
  const show = isChristmasOpen(now) && await claimCard(db, userId, CHRISTMAS_YEAR, now);
  const row = await db.prepare("SELECT wish FROM christmas_cards WHERE user_id = ? AND year = ?")
    .bind(userId, CHRISTMAS_YEAR).first<{ wish: string | null }>();
  return { show, wish: row?.wish ?? null };
}

/** Uloží přání. Platí jedno na účet: další už první nepřepíše a vrátí se false. */
export async function saveChristmasWish(db: D1Database, userId: string, teamId: string | null, wish: string, now: Date): Promise<boolean> {
  const result = await db.prepare(
    `INSERT INTO christmas_cards (user_id, year, team_id, wish, wished_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (user_id, year) DO UPDATE SET team_id = ?3, wish = ?4, wished_at = ?5
      WHERE christmas_cards.wish IS NULL`,
  ).bind(userId, CHRISTMAS_YEAR, teamId, wish, now.toISOString()).run();
  return result.meta.changes > 0;
}

function userIdOf(c: Context<{ Bindings: Bindings }>): string {
  return (c.get("session" as never) as { userId: string }).userId;
}

/** Klub trenéra: áčko, ne jeho dorost. */
async function mainTeamOf(db: D1Database, userId: string): Promise<{ id: string; name: string } | null> {
  return db.prepare("SELECT id, name FROM teams WHERE user_id = ? ORDER BY (parent_team_id IS NOT NULL), created_at LIMIT 1")
    .bind(userId).first<{ id: string; name: string }>();
}

export const christmasRouter = new Hono<{ Bindings: Bindings }>();

christmasRouter.use("/me/christmas/*", requireAuth);
christmasRouter.use("/me/new-year/*", requireAuth);

christmasRouter.post("/me/new-year/open", async (c) => {
  const now = new Date();
  return c.json({ show: isNewYearsDay(now) && await claimCard(c.env.DB, userIdOf(c), NEW_YEAR_CARD, now) });
});

christmasRouter.post("/me/christmas/open", async (c) => c.json(await openChristmasCard(c.env.DB, userIdOf(c), new Date())));

christmasRouter.post("/me/christmas/wish", async (c) => {
  const userId = userIdOf(c);
  const body = await c.req.json<{ text?: unknown }>().catch((e) => {
    logger.warn({ module: M }, "přání: neplatné JSON", e);
    return {} as { text?: unknown };
  });
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return c.json({ error: "Napiš, co si přeješ." }, 400);
  if (text.length > CHRISTMAS_WISH_MAX) return c.json({ error: `Přání může mít nejvýš ${CHRISTMAS_WISH_MAX} znaků.` }, 400);

  const now = new Date();
  if (!isChristmasOpen(now)) return c.json({ error: "Ježíšek už letos přání nepřijímá." }, 410);

  const team = await mainTeamOf(c.env.DB, userId);
  if (!await saveChristmasWish(c.env.DB, userId, team?.id ?? null, text, now)) {
    return c.json({ error: "Jedno přání už Ježíšek od tebe má." }, 409);
  }
  await notifyAdmins(c.env, "Přání Ježíškovi", `${team?.name ?? "Hráč"}: „${excerpt(text, 100)}“`, ADMIN_LINK);
  return c.json({ ok: true, wish: text });
});

christmasRouter.get("/me/christmas/gift", async (c) => {
  const team = await mainTeamOf(c.env.DB, userIdOf(c));
  return c.json({ gift: team ? await getGift(c.env.DB, team.id) : null });
});

christmasRouter.post("/me/christmas/gift/open", async (c) => {
  const team = await mainTeamOf(c.env.DB, userIdOf(c));
  const gift = team ? await openGift(c.env.DB, team.id, new Date()) : null;
  return gift ? c.json({ gift }) : c.json({ error: "Žádný dárek tu pro tvůj klub není." }, 404);
});

// Dárek jednomu klubu hned, mimo Štědrý den: na vyzkoušení, nebo když se klubu nedoručil.
christmasRouter.post("/admin/christmas-gifts", async (c) => {
  const body = await c.req.json<{ teamId?: unknown }>().catch((e) => {
    logger.warn({ module: M }, "doručení dárku: neplatné JSON", e);
    return {} as { teamId?: unknown };
  });
  const team = typeof body.teamId === "string"
    ? await c.env.DB.prepare("SELECT id FROM teams WHERE id = ? AND parent_team_id IS NULL").bind(body.teamId).first<{ id: string }>()
    : null;
  if (!team) return c.json({ error: "Klub nenalezen" }, 404);
  return c.json({ delivered: await deliverGift(c.env.DB, team.id) });
});

christmasRouter.get("/admin/christmas-wishes", async (c) => {
  const [seen, wishes] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM christmas_cards WHERE year = ?").bind(CHRISTMAS_YEAR).first<{ n: number }>(),
    c.env.DB.prepare(
      `SELECT c.user_id AS userId, c.team_id AS teamId, t.name AS teamName, c.wish, c.wished_at AS wishedAt
         FROM christmas_cards c LEFT JOIN teams t ON t.id = c.team_id
        WHERE c.year = ? AND c.wish IS NOT NULL
        ORDER BY c.wished_at DESC`,
    ).bind(CHRISTMAS_YEAR).all<{ userId: string; teamId: string | null; teamName: string | null; wish: string; wishedAt: string }>(),
  ]);
  return c.json({ seenCount: seen?.n ?? 0, wishes: wishes.results });
});
