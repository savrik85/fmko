/**
 * Oznámení a push o zranění hráče v zápase.
 *
 * Zranění ze zápasu se zapsalo do `injuries` a trenér se o něm dozvěděl, až když si
 * otevřel kádr nebo mu chyběl hráč v sestavě. Tahle funkce projde zranění jednoho
 * zápasu a majiteli klubu pošle oznámení (a push, když má zapnuté „Události a ostatní“).
 *
 * Klub dostane za zápas jednu zprávu: jedno zranění s odkazem na hráče, víc zranění jako
 * seznam s odkazem na zápas. Dřív šlo každé zranění zvlášť a U21 Greenwattu 11. 12. přišlo
 * osm pushů za sebou.
 *
 * Volat po zápisu zranění zápasu. Opakované volání (recovery kola, oprava zápasu) nic
 * nezdvojí: oznámení má id odvozené od zranění, nebo od zápasu a klubu, a vkládá se
 * přes INSERT OR IGNORE.
 */

import { logger } from "../lib/logger";
import { getNotificationPreferences, sendWebPushToTeam, type PushEnv } from "../community/web-push";

const M = "match-injury-alerts";

interface InjuryRow {
  id: string;
  player_id: string;
  description: string;
  days_total: number;
  first_name: string;
  last_name: string;
  /** Klub, kterému jde oznámení: áčko, u hráče z U21 jeho mateřský klub. */
  club_team_id: string;
  is_u21: number;
}

/** „1 den“, „3 dny“, „12 dní“. */
function daysText(days: number): string {
  if (days === 1) return "1 den";
  return days >= 2 && days <= 4 ? `${days} dny` : `${days} dní`;
}

/** „na 1 den“, „na 3 dny“, „na 12 dní“. */
export function injuryDaysText(days: number): string {
  return `na ${daysText(days)}`;
}

export function injuryAlertText(r: Pick<InjuryRow, "first_name" | "last_name" | "description" | "days_total" | "is_u21">): { title: string; body: string } {
  const name = `${r.first_name} ${r.last_name}`;
  return {
    title: `🚑 ${name} se v zápase zranil`,
    body: `${r.description ? `${r.description}. ` : ""}Mimo hru bude ${injuryDaysText(r.days_total)}${r.is_u21 === 1 ? " (hráč U21)" : ""}.`,
  };
}

/** Víc zraněných hráčů jednoho klubu v jednom zápase: jedna zpráva se seznamem, nejdelší zranění první. */
export function matchInjuriesAlertText(
  players: Pick<InjuryRow, "first_name" | "last_name" | "description" | "days_total">[],
  isU21: boolean,
): { title: string; body: string } {
  const n = players.length;
  const injured = n <= 4 ? `se zranili ${n} hráči` : `se zranilo ${n} hráčů`;
  const list = [...players]
    .sort((a, b) => b.days_total - a.days_total)
    .map((p) => `${p.first_name} ${p.last_name} (${p.description ? `${p.description}, ` : ""}${daysText(p.days_total)})`);
  return { title: `🚑 V zápase${isU21 ? " U21" : ""} ${injured}`, body: `${list.join(", ")}.` };
}

/**
 * Starší kód oznamoval každé zranění zvlášť (`injury-<id zranění>`). Zápas, který už takhle
 * oznámil, se souhrnnou zprávou znovu neoznamuje (oprava zápasu po nasazení by ho zdvojila).
 */
async function notifiedOneByOne(db: D1Database, injuryIds: string[]): Promise<boolean> {
  const row = await db.prepare(`SELECT 1 AS yes FROM notifications WHERE id IN (${injuryIds.map(() => "?").join(", ")}) LIMIT 1`)
    .bind(...injuryIds.map((id) => `injury-${id}`)).first<{ yes: number }>();
  return row !== null;
}

/**
 * Pošle oznámení o zraněních ze zápasu `matchId`, každému klubu jedno. Jen klubům s lidským
 * majitelem a jen skutečná zranění (ne osobní volno ani předstíraná). Vrací počet nových oznámení.
 */
export async function notifyMatchInjuries(db: D1Database, matchId: string, pushEnv?: PushEnv): Promise<number> {
  const rows = await db.prepare(
    `SELECT i.id, i.player_id, i.description, i.days_total, p.first_name, p.last_name,
            COALESCE(t.parent_team_id, t.id) AS club_team_id,
            CASE WHEN t.parent_team_id IS NOT NULL THEN 1 ELSE 0 END AS is_u21
       FROM injuries i
       JOIN players p ON p.id = i.player_id
       JOIN teams t ON t.id = i.team_id
       JOIN teams club ON club.id = COALESCE(t.parent_team_id, t.id)
      WHERE i.match_id = ? AND club.user_id IS NOT NULL AND club.user_id != 'ai'
        AND COALESCE(i.osobni_volno, 0) = 0 AND COALESCE(i.is_fake, 0) = 0`,
  ).bind(matchId).all<InjuryRow>()
    .catch((e) => { logger.warn({ module: M }, `zranění zápasu ${matchId}`, e); return { results: [] as InjuryRow[] }; });

  // Zranění po klubech. Hráč se dvěma zraněními z jednoho zápasu je ve zprávě jednou, s tím delším.
  const clubs = new Map<string, { injuryIds: string[]; players: Map<string, InjuryRow> }>();
  for (const r of rows.results) {
    const club = clubs.get(r.club_team_id) ?? { injuryIds: [], players: new Map<string, InjuryRow>() };
    club.injuryIds.push(r.id);
    const known = club.players.get(r.player_id);
    if (!known || r.days_total > known.days_total) club.players.set(r.player_id, r);
    clubs.set(r.club_team_id, club);
  }

  let sent = 0;
  for (const [clubTeamId, club] of clubs) {
    try {
      const injured = [...club.players.values()];
      const one = injured.length === 1 ? injured[0] : null;
      if (!one && await notifiedOneByOne(db, club.injuryIds)) continue;
      const { title, body } = one ? injuryAlertText(one) : matchInjuriesAlertText(injured, injured.every((r) => r.is_u21 === 1));
      const actionUrl = one ? `/hrac/${one.player_id}` : `/zapas/${matchId}`;
      const inserted = await db.prepare(
        "INSERT OR IGNORE INTO notifications (id, team_id, type, title, body, action_url) VALUES (?, ?, 'event', ?, ?, ?)",
      ).bind(one ? `injury-${one.id}` : `injury-match-${matchId}-${clubTeamId}`, clubTeamId, title, body, actionUrl).run();
      if ((inserted.meta?.changes ?? 0) !== 1) continue;
      sent++;
      if (pushEnv?.VAPID_PUBLIC_KEY && pushEnv.VAPID_PRIVATE_KEY) {
        const prefs = await getNotificationPreferences(db, clubTeamId);
        if (prefs.event !== false) await sendWebPushToTeam(pushEnv, clubTeamId, title, body, actionUrl);
      }
    } catch (e) {
      logger.warn({ module: M, teamId: clubTeamId }, `oznámení o zraněních ze zápasu ${matchId}`, e);
    }
  }
  return sent;
}
