/**
 * Výzva k přiznání ve skupinové konverzaci kabiny („Kdo rozmlátil ty záchody, ať se přizná!“).
 *
 * Dřív se zpráva do kabiny k incidentu nepočítala vůbec, výslech běžel jen v soukromém chatu
 * (Kávoviny 11/2026: čtyři výzvy v kabině bez jakéhokoli dopadu). Teď výzva:
 * - zapíše celý kádr jako tázaný (detail incidentu pak u cizího pachatele pozná, že kádr nic neví),
 * - jednou za incident dá pachateli a svědkům šanci ozvat se trenérovi soukromou SMS.
 *   Šance je díl soukromého výslechu (`SQUAD_APPEAL_FACTOR`): před celou kabinou se nikdo nehrne.
 *
 * Kdo se neozve, nic neztrácí: výsledek se zapíše jen při úspěchu, soukromý výslech zůstává.
 */

import { createRng } from "../generators/rng";
import { logger } from "../lib/logger";
import { seedFromString } from "../lib/seed";
import { sendIncidentPlayerSms, sendIncidentPlayerTemplate } from "./club-messages";
import { nactiHraceKadru, nactiIncident, proAkce, smsIncidentu, type IncidentRadek } from "./incident-db";
import { SQUAD_APPEAL_FACTOR } from "./nastaveni";
import { nactiZtraty } from "./popis";
import { MISTO_INCIDENTU, MISTO_TEXT } from "./stopy";
import { nactiStopy } from "./stopy-db";
import { najdiIncidentVTextu } from "./tema";
import { TEXTY, variantIndex, vypln } from "./texty";
import { lzeVyslychat, sancePriznani, stopaNaHrace } from "./vysetrovani";
import { markAsked, recordInterrogation, sanceProzrazeni } from "./vyslech";
import type { RoleSvedka, RoleZnalosti, VysledekVyslechu } from "./znalosti";
import { nastavTema } from "./zprava-trenera";

const M = "incidents-squad-appeal";

const SECRET_ROLES = ["svedek", "kamarad", "rival", "pachatel"] as const;

/** Kdo se po výzvě ozval a jak. */
export interface SquadAppealResult {
  incidentId: string;
  responders: Array<{ playerId: string; result: VysledekVyslechu }>;
}

/** Šance v procentech, že se hráč po výzvě v kabině trenérovi ozve. */
export function squadAppealChance(
  o: { isCulprit: true; confessChance: number } | { isCulprit: false; roles: ReadonlyArray<{ role: RoleSvedka; willingness: number }>; trust: number },
): number {
  if (o.isCulprit) return o.confessChance * SQUAD_APPEAL_FACTOR;
  if (o.roles.length === 0) return 0;
  return Math.min(...o.roles.map((r) => sanceProzrazeni(r.role, r.willingness, o.trust))) * SQUAD_APPEAL_FACTOR;
}

/**
 * Zpráva trenéra do kabiny. Když mluví o otevřeném neodhaleném incidentu, je to výzva.
 * Vrací `null`, když zpráva o žádném takovém incidentu nemluví. Nikdy nehází.
 */
export async function handleSquadAppeal(
  db: D1Database, o: { teamId: string; text: string },
): Promise<SquadAppealResult | null> {
  const base = await db.prepare(
    `SELECT t.game_date, (SELECT number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1) AS season
       FROM teams t WHERE t.id = ?`,
  ).bind(o.teamId).first<{ game_date: string | null; season: number | null }>()
    .catch((e) => { logger.warn({ module: M }, `herní den ${o.teamId}`, e); return null; });
  if (!base?.game_date || base.season == null) return null;
  const gameDate = base.game_date;

  const candidates = await db.prepare(
    `SELECT id, kind, loss FROM club_incidents
      WHERE team_id = ? AND season_number = ? AND status IN ('otevreny', 'policie') AND culprit_revealed = 0
        AND category IN ('kradez', 'poskozeni')
      ORDER BY game_date DESC LIMIT 10`,
  ).bind(o.teamId, base.season).all<{ id: string; kind: string; loss: string }>()
    .catch((e) => { logger.warn({ module: M }, `otevřené incidenty ${o.teamId}`, e); return null; });
  const incidentId = najdiIncidentVTextu(
    o.text, (candidates?.results ?? []).map((r) => ({ id: r.id, kind: r.kind, ztraty: nactiZtraty(r.loss) })),
  );
  if (!incidentId) return null;

  // Celá kabina otázku slyšela, i ti, kdo nic nevědí.
  await markAsked(db, { teamId: o.teamId, incidentId, gameDate });

  const claimed = await db.prepare(
    `UPDATE club_incidents SET squad_appeal_on = ?
      WHERE id = ? AND team_id = ? AND squad_appeal_on IS NULL AND culprit_revealed = 0 AND status IN ('otevreny', 'policie')`,
  ).bind(gameDate, incidentId, o.teamId).run()
    .catch((e) => { logger.warn({ module: M }, `výzva v kabině ${incidentId}`, e); return null; });
  if ((claimed?.meta?.changes ?? 0) === 0) return { incidentId, responders: [] };

  const inc = await nactiIncident(db, o.teamId, incidentId);
  if (!inc || !lzeVyslychat(proAkce(inc, false))) return { incidentId, responders: [] };

  const rows = await db.prepare(
    `SELECT player_id, role, willingness FROM club_incident_knowledge
      WHERE incident_id = ? AND team_id = ? AND interrogation IS NULL
        AND role IN (${SECRET_ROLES.map(() => "?").join(", ")})`,
  ).bind(incidentId, o.teamId, ...SECRET_ROLES).all<{ player_id: string; role: RoleZnalosti; willingness: number }>()
    .catch((e) => { logger.warn({ module: M }, `svědci k výzvě ${incidentId}`, e); return null; });
  const byPlayer = new Map<string, Array<{ role: RoleZnalosti; willingness: number }>>();
  for (const r of rows?.results ?? []) byPlayer.set(r.player_id, [...(byPlayer.get(r.player_id) ?? []), r]);

  const responders: SquadAppealResult["responders"] = [];
  for (const [playerId, roles] of byPlayer) {
    const result = await appealOne(db, { teamId: o.teamId, inc, playerId, roles, gameDate });
    if (result) responders.push({ playerId, result });
  }
  logger.info({ module: M, teamId: o.teamId }, `výzva v kabině ${incidentId}: ozvalo se ${responders.length} z ${byPlayer.size}`);
  return { incidentId, responders };
}

async function appealOne(
  db: D1Database,
  o: { teamId: string; inc: IncidentRadek; playerId: string; roles: ReadonlyArray<{ role: RoleZnalosti; willingness: number }>; gameDate: string },
): Promise<VysledekVyslechu | null> {
  const player = await nactiHraceKadru(db, o.teamId, o.playerId);
  if (!player) return null;
  const isCulprit = o.roles.some((r) => r.role === "pachatel") && o.inc.culprit_player_id === o.playerId;
  const witnessRoles = o.roles.flatMap((r) => (r.role === "svedek" || r.role === "kamarad" || r.role === "rival" ? [{ role: r.role, willingness: r.willingness }] : []));
  const chance = isCulprit
    ? squadAppealChance({ isCulprit: true, confessChance: sancePriznani(player, stopaNaHrace(await nactiStopy(db, o.inc.id), player.id)) })
    : squadAppealChance({ isCulprit: false, roles: witnessRoles, trust: player.vztahKTrenerovi });
  // Vlastní seed: výzva nesmí vzít los soukromého výslechu (`vyslech|…`), ten zůstává.
  const rng = createRng(seedFromString(`kabina|${o.inc.id}|${o.playerId}`));
  if (rng.random() * 100 >= chance) return null;

  const result: VysledekVyslechu = isCulprit ? "priznal" : "prozradil";
  const recorded = await recordInterrogation(db, {
    teamId: o.teamId, incidentId: o.inc.id, playerId: o.playerId, gameDate: o.gameDate, inc: o.inc,
    playerName: player.jmeno, roles: o.roles.map((r) => r.role), result, rng,
  });
  if (!recorded) return null;

  await sendAppealSms(db, { teamId: o.teamId, inc: o.inc, player, isCulprit, gameDate: o.gameDate })
    .catch((e) => logger.warn({ module: M }, `SMS po výzvě v kabině ${o.inc.id}`, e));
  return result;
}

/** Soukromá SMS trenérovi; konverzace dostane incident jako téma, ať na odpověď navazuje. */
async function sendAppealSms(
  db: D1Database,
  o: {
    teamId: string; inc: IncidentRadek; isCulprit: boolean; gameDate: string;
    player: { id: string; krestni: string; prijmeni: string };
  },
): Promise<void> {
  const place = MISTO_INCIDENTU[o.inc.kind];
  const key = o.isCulprit ? "sms_kabina_priznani"
    : o.inc.culprit_type === "cizi" ? (place === "stanek" ? "sms_kabina_svedek_cizi_stanek" : "sms_kabina_svedek_cizi")
    : "sms_kabina_svedek";
  const values: Record<string, string> = { misto: place ? MISTO_TEXT[place] : "u hřiště" };
  if (key === "sms_kabina_svedek") {
    const culprit = o.inc.culprit_player_id ? await nactiHraceKadru(db, o.teamId, o.inc.culprit_player_id) : null;
    if (!culprit) return;
    values.hrac = culprit.jmeno;
  }
  const extra = await db.prepare("SELECT nickname, avatar FROM players WHERE id = ?")
    .bind(o.player.id).first<{ nickname: string | null; avatar: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `avatar hráče ${o.player.id}`, e); return null; });
  const sender = { id: o.player.id, firstName: o.player.krestni, lastName: o.player.prijmeni, nickname: extra?.nickname ?? null, avatar: extra?.avatar ?? null };
  // Svědek cizího píše totéž, co má ve znalosti (a co pak řekne v chatu): stejná varianta.
  const index = key === "sms_kabina_svedek_cizi" || key === "sms_kabina_svedek_cizi_stanek"
    ? await strangerFactIndex(db, o, place === "stanek", values) : -1;
  if (index >= 0) {
    await sendIncidentPlayerSms(db, o.teamId, sender, vypln(TEXTY[key][index], values), smsIncidentu(o.inc.id));
  } else {
    await sendIncidentPlayerTemplate(db, o.teamId, sender, key, {
      seed: `kabina|${o.inc.id}|${o.player.id}`, values, metadata: smsIncidentu(o.inc.id),
    });
  }
  const { getOrCreatePlayerConversation } = await import("../messaging/ai-player-spawn");
  const convId = await getOrCreatePlayerConversation(db, o.teamId, sender);
  await nastavTema(db, convId, o.inc.id, o.gameDate.slice(0, 10));
}

/** Kterou variantu svědectví (auto, dva chlapi, hlasy) má svědek cizího ve znalosti. Nenalezeno = -1. */
async function strangerFactIndex(
  db: D1Database, o: { teamId: string; inc: IncidentRadek; player: { id: string } }, atStand: boolean, values: Record<string, string>,
): Promise<number> {
  const row = await db.prepare(
    "SELECT fact FROM club_incident_knowledge WHERE incident_id = ? AND player_id = ? AND team_id = ? AND role = 'svedek'",
  ).bind(o.inc.id, o.player.id, o.teamId).first<{ fact: string }>()
    .catch((e) => { logger.warn({ module: M }, `svědectví ${o.inc.id}`, e); return null; });
  return row ? variantIndex(atStand ? "znalost_svedek_cizi_stanek" : "znalost_svedek_cizi", row.fact, values) : -1;
}
