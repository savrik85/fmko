/**
 * Převzetí opuštěných lidských klubů AI trenérem.
 *
 * Klub, jehož vlastník se 21 dní nepřihlásil (`users.last_activity_at`, reálný čas), převezme
 * AI trenér: áčko i U21 dostanou `user_id = 'ai'`, zapíše se kdy (`ai_since`) a komu klub
 * patřil (`ai_former_user_id`). Lidský trenér se od klubu odpojí (`team_id = NULL`), ale
 * zůstane uložený, aby se k němu vlastník mohl vrátit (ai-clubs/reclaim.ts). Klub pak
 * dostane AI trenéra s povahou a všechno, co má mít AI klub (completeAiClub).
 *
 * Propojení klubů (`club_links`) zůstává: převzatý klub dál nesmí obchodovat ani hrát
 * o peníze s ostatními kluby téhož vlastníka. Dva kluby pod jedním účtem se dřív poznaly
 * jen podle společného `user_id`, proto se před převzetím zapíšou do skupiny výslovně.
 *
 * Volá se denně z cronu `0 3 * * *` po denním ticku.
 */

import { completeAiClub } from "./complete-club";
import { ABANDONED_AFTER_DAYS, daysBefore, lastActivitySql } from "./owner-activity";
import { logger } from "../lib/logger";

const M = "abandoned-clubs";

export interface AbandonedClub {
  teamId: string;
  userId: string;
}

/** Lidská áčka v soutěži, jejichž vlastník je aspoň `days` dní neaktivní. */
export async function findAbandonedClubs(db: D1Database, now: Date, days = ABANDONED_AFTER_DAYS): Promise<AbandonedClub[]> {
  const activity = await lastActivitySql(db, "u");
  const rows = await db.prepare(
    `SELECT t.id AS team_id, t.user_id
       FROM teams t JOIN users u ON u.id = t.user_id
      WHERE t.user_id <> 'ai' AND t.parent_team_id IS NULL AND COALESCE(t.team_type, 'senior') <> 'u21'
        AND t.league_id IS NOT NULL AND t.name NOT LIKE 'DELETED%'
        AND julianday(${activity}) <= julianday(?)
      ORDER BY t.id`,
  ).bind(daysBefore(now, days)).all<{ team_id: string; user_id: string }>()
    .catch((e) => {
      logger.error({ module: M }, "hledání opuštěných klubů", e);
      return { results: [] as Array<{ team_id: string; user_id: string }> };
    });
  return rows.results.map((r) => ({ teamId: r.team_id, userId: r.user_id }));
}

/**
 * Klub pod jedním účtem s jiným áčkem je s ním propojený jen přes společné user_id.
 * Po převzetí by to propojení zmizelo, proto se zapíše do club_links (stejná skupina).
 */
async function keepOwnerLinks(db: D1Database, teamId: string, userId: string): Promise<void> {
  const others = await db.prepare(
    `SELECT id FROM teams WHERE user_id = ? AND id <> ? AND parent_team_id IS NULL AND COALESCE(team_type, 'senior') <> 'u21'`,
  ).bind(userId, teamId).all<{ id: string }>();
  if (others.results.length === 0) return;
  const ids = [teamId, ...others.results.map((r) => r.id)];
  const existing = await db.prepare(
    `SELECT group_id FROM club_links WHERE team_id IN (${ids.map(() => "?").join(",")}) LIMIT 1`,
  ).bind(...ids).first<{ group_id: string }>();
  const groupId = existing?.group_id ?? `owner-${userId}`;
  await db.batch(ids.map((id) => db.prepare(
    "INSERT OR IGNORE INTO club_links (team_id, group_id, note) VALUES (?, ?, ?)",
  ).bind(id, groupId, "Stejný účet, propojeno při převzetí klubu AI trenérem")));
}

/**
 * Převezme klub AI trenérem. Jen lidské áčko, jehož vlastník je pořád `minInactiveDays`
 * neaktivní (kontroluje se znovu v zápisu, kdyby se mezitím přihlásil). Vrací true, když
 * klub převzal. Opakované volání nic nezmění.
 */
export async function takeOverAbandonedClub(
  db: D1Database, teamId: string, now: Date, opts: { minInactiveDays?: number } = {},
): Promise<boolean> {
  const team = await db.prepare(
    `SELECT id, user_id FROM teams WHERE id = ? AND parent_team_id IS NULL AND COALESCE(team_type, 'senior') <> 'u21'`,
  ).bind(teamId).first<{ id: string; user_id: string }>();
  if (!team || team.user_id === "ai") return false;
  const formerUserId = team.user_id;

  await keepOwnerLinks(db, teamId, formerUserId)
    .catch((e) => logger.error({ module: M, teamId }, "zápis propojení klubů před převzetím", e));

  const activity = await lastActivitySql(db, "u");
  const since = now.toISOString();
  const cutoff = daysBefore(now, opts.minInactiveDays ?? ABANDONED_AFTER_DAYS);
  // Jedna dávka = jedna transakce. U21 a trenér se přepnou, jen když se přepnulo áčko.
  const [senior] = await db.batch([
    db.prepare(
      `UPDATE teams SET user_id = 'ai', ai_since = ?1, ai_former_user_id = ?2
        WHERE id = ?3 AND user_id = ?2
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ?2 AND julianday(${activity}) > julianday(?4))`,
    ).bind(since, formerUserId, teamId, cutoff),
    db.prepare(
      `UPDATE teams SET user_id = 'ai', ai_since = ?1, ai_former_user_id = ?2
        WHERE parent_team_id = ?3 AND COALESCE(team_type, 'senior') = 'u21'
          AND EXISTS (SELECT 1 FROM teams a WHERE a.id = ?3 AND a.user_id = 'ai' AND a.ai_former_user_id = ?2 AND a.ai_since = ?1)`,
    ).bind(since, formerUserId, teamId),
    // Lidský trenér se odpojí, ale zůstane (návrat vlastníka ho připojí zpátky).
    db.prepare(
      `UPDATE managers SET team_id = NULL
        WHERE team_id = ?1 AND user_id <> 'ai'
          AND EXISTS (SELECT 1 FROM teams a WHERE a.id = ?1 AND a.user_id = 'ai' AND a.ai_former_user_id = ?2 AND a.ai_since = ?3)`,
    ).bind(teamId, formerUserId, since),
  ]);
  if ((senior.meta?.changes ?? 0) === 0) return false;

  // AI trenér s povahou, stadion, vybavení, čísla dresů a bydliště, co chybí.
  await completeAiClub(db, teamId);
  const u21 = await db.prepare("SELECT id FROM teams WHERE parent_team_id = ? AND COALESCE(team_type, 'senior') = 'u21'")
    .bind(teamId).all<{ id: string }>()
    .catch((e) => { logger.warn({ module: M, teamId }, "U21 převzatého klubu", e); return { results: [] as Array<{ id: string }> }; });
  for (const r of u21.results) await completeAiClub(db, r.id);

  logger.info({ module: M, teamId }, `klub převzal AI trenér (bývalý vlastník ${formerUserId})`);
  return true;
}

/** Nejkratší nečinnost vlastníka, po které smí admin klub ručně uvolnit pro nového hráče. */
export const RELEASE_MIN_INACTIVE_DAYS = 7;

export type ReleaseResult =
  | { released: true }
  | { released: false; reason: "not_found" | "already_free" | "linked" | "active_owner" };

/**
 * Ruční uvolnění klubu pro nového hráče (admin). Klub převezme AI trenér jako opuštěný klub,
 * jen bez ochrany bývalého vlastníka: příští registrace v okrese ho hned přepíše vlastním
 * klubem (ai-clubs/overwrite.ts). Bývalý vlastník se k němu už nevrátí, po přihlášení si
 * založí nový klub. Jde to i u klubu, který AI trenér už převzal a ještě ho chrání 45 dní.
 *
 * Propojený klub (`club_links` nebo jiné áčko pod stejným účtem) se neuvolní: přepsání
 * propojení nemaže, takže by ho zdědil nováček.
 *
 * `ownerAgreed` = vlastník klub sám předává. Lhůta `RELEASE_MIN_INACTIVE_DAYS` ho chrání před
 * uvolněním bez jeho vědomí, takže se souhlasem neplatí. Propojený klub se neuvolní ani tak.
 */
export async function releaseClubForNewcomer(
  db: D1Database, teamId: string, now: Date, opts: { ownerAgreed?: boolean } = {},
): Promise<ReleaseResult> {
  const minInactiveDays = opts.ownerAgreed ? 0 : RELEASE_MIN_INACTIVE_DAYS;
  const team = await db.prepare(
    `SELECT user_id, ai_former_user_id FROM teams WHERE id = ? AND parent_team_id IS NULL AND COALESCE(team_type, 'senior') <> 'u21'`,
  ).bind(teamId).first<{ user_id: string; ai_former_user_id: string | null }>();
  if (!team) return { released: false, reason: "not_found" };
  const ownerId = team.user_id === "ai" ? team.ai_former_user_id : team.user_id;
  if (!ownerId) return { released: false, reason: "already_free" };

  const linked = await db.prepare(
    `SELECT 1 AS x FROM club_links WHERE team_id = ?1
     UNION ALL
     SELECT 1 AS x FROM teams WHERE user_id = ?2 AND id <> ?1 AND parent_team_id IS NULL AND COALESCE(team_type, 'senior') <> 'u21'
     LIMIT 1`,
  ).bind(teamId, ownerId).first<{ x: number }>();
  if (linked) return { released: false, reason: "linked" };

  if (team.user_id !== "ai") {
    const taken = await takeOverAbandonedClub(db, teamId, now, { minInactiveDays });
    if (!taken) return { released: false, reason: "active_owner" };
  } else {
    const activity = await lastActivitySql(db, "u");
    const active = await db.prepare(`SELECT 1 AS x FROM users u WHERE u.id = ? AND julianday(${activity}) > julianday(?)`)
      .bind(ownerId, daysBefore(now, minInactiveDays)).first<{ x: number }>();
    if (active) return { released: false, reason: "active_owner" };
  }

  await db.prepare(
    `UPDATE teams SET ai_former_user_id = NULL WHERE (id = ?1 OR parent_team_id = ?1) AND user_id = 'ai' AND ai_former_user_id = ?2`,
  ).bind(teamId, ownerId).run();
  logger.info({ module: M, teamId }, `klub uvolněn pro nového hráče (bývalý vlastník ${ownerId}${opts.ownerAgreed ? ", se souhlasem" : ""})`);
  return { released: true };
}

/** Přepínač v CACHE_KV: `off` denní převzetí vypne (např. před zálohou produkce). Bez klíče platí `on`. */
export const TAKEOVER_SWITCH_KEY = "ai_club_takeover";

export async function isTakeoverEnabled(kv: KVNamespace | undefined): Promise<boolean> {
  if (!kv) return true;
  const raw = await kv.get(TAKEOVER_SWITCH_KEY).catch((e) => {
    logger.warn({ module: M }, "čtení přepínače převzetí klubů", e);
    return null;
  });
  return raw !== "off";
}

/**
 * Brzda: víc opuštěných klubů naráz je podezřelé (typicky rozbité sledování aktivity, ne
 * hromadný odchod hráčů). Takové převzetí se neprovede samo, ohlásí ho hlídač
 * (`lib/watchdog.ts`) a admin ho může potvrdit ručně (`force`).
 */
export const MAX_TAKEOVERS_PER_RUN = 5;

/**
 * Denní kontrola: převezme opuštěné kluby. Vrací počet převzatých. Nad brzdou
 * `MAX_TAKEOVERS_PER_RUN` nepřevezme nikoho, jen s `force` (ruční potvrzení v adminu).
 */
export async function runAbandonedClubTakeover(db: D1Database, now: Date, opts: { force?: boolean } = {}): Promise<number> {
  const clubs = await findAbandonedClubs(db, now);
  if (clubs.length > MAX_TAKEOVERS_PER_RUN && !opts.force) {
    logger.error({ module: M }, `převzetí zabrzděno: ${clubs.length} opuštěných klubů naráz (brzda ${MAX_TAKEOVERS_PER_RUN}), čeká na ruční potvrzení`);
    return 0;
  }
  let taken = 0;
  for (const club of clubs) {
    try {
      if (await takeOverAbandonedClub(db, club.teamId, now)) taken++;
    } catch (e) {
      logger.error({ module: M, teamId: club.teamId }, "převzetí opuštěného klubu", e);
    }
  }
  return taken;
}
