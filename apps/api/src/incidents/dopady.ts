/**
 * Zápis incidentu a jeho skutečné následky (spec Část 6c, 7e, 7f).
 */

import { createNotification } from "../community/notifications";
import { CATEGORIES } from "../equipment/equipment-generator";
import { recordClubEvent } from "../fans/club-events";
import { createRng } from "../generators/rng";
import type { Bindings } from "../index";
import { gameExpiry } from "../lib/game-time";
import { logger } from "../lib/logger";
import { applyReputationDelta } from "../lib/reputation";
import { seedFromString } from "../lib/seed";
import { sendSystemSMS } from "../messaging/system-sms";
import { poskodZarizeni } from "../stadium/stadium-damage";
import { ensureGlobalFavor } from "../villages/officials-store";
import { denBazaru } from "./bazar";
import { clubReceivesMessages, sendIncidentSystemSms } from "./club-messages";
import { posunKadru } from "./hraci";
import { smsIncidentu } from "./incident-db";
import { KATALOG_PODLE_KIND } from "./katalog";
import {
  HRDINA_MORALKA_KADRU, HRDINA_PRIZEN, HRDINA_REPUTACE, LHUTA_ROZHODNUTI_DNI, NALEZCE_PRIZEN, NALEZCE_REPUTACE,
  SMS_ROLE_KUSTOD,
} from "./nastaveni";
import { odhalujePachatele, vygenerujStopy } from "./stopy";
import { nactiZdrojeStop, prikazyStop } from "./stopy-db";
import { TEXTY, vypln } from "./texty";
import type { NavrhIncidentu, StavKlubu, Ztrata } from "./typy";
import { zapisZnalosti } from "./znalosti-db";

const M = "incidents-dopady";

export function idIncidentu(teamId: string, kind: string, den: string): string {
  return `inc-${teamId}-${kind}-${den}`;
}

export interface ZapsanyIncident {
  id: string;
  /** Texty stop, které klub našel hned (kamera, správce, soused). */
  nalezeneStopy: string[];
  /** Pachatel je známý hned při vzniku (kopnuté dveře, kamera ho natočila). */
  odhalen: boolean;
}

/**
 * Zapíše incident, teprve potom provede škody a nakonec zapíše stopy.
 *
 * Vrací `null`, když incident už existoval (opakované zpracování dne)
 * nebo se žádná škoda nepovedla (vybavení mezitím prodáno, zařízení už na nule).
 * `zHroziciho`: čin ohlášený v hospodě (spec 9a) se stal. Záznam už existuje ve stavu `hrozi`
 * a přepíše se hlídaným UPDATE, znalosti hrozby se nahradí znalostmi činu.
 */
export async function zapisIncident(
  db: D1Database,
  stav: StavKlubu,
  navrh: NavrhIncidentu,
  id: string = idIncidentu(stav.teamId, navrh.kind, stav.den),
  opts: { zHroziciho?: boolean } = {},
): Promise<ZapsanyIncident | null> {
  const deadline = navrh.status === "otevreny" ? gameExpiry(stav.gameDate, LHUTA_ROZHODNUTI_DNI) : null;
  const resolvedOn = navrh.status === "uzavreny" ? stav.gameDate : null;
  const endsOn = navrh.dniTrvani ? gameExpiry(stav.gameDate, navrh.dniTrvani) : null;

  const vlozeno = opts.zHroziciho
    ? await db.prepare(
      `UPDATE club_incidents SET category = ?, status = ?, severity = ?, game_date = ?, deadline = ?,
          culprit_type = ?, culprit_player_id = ?, culprit_revealed = ?, loss = ?, text = ?, resolved_on = ?
        WHERE id = ? AND team_id = ? AND status = 'hrozi'`,
    ).bind(
      navrh.category, navrh.status, navrh.severity, stav.gameDate, deadline, navrh.culpritType, navrh.culpritPlayerId,
      navrh.culpritRevealed ? 1 : 0, JSON.stringify(navrh.ztraty), navrh.text, resolvedOn, id, stav.teamId,
    ).run().catch((e) => { logger.error({ module: M }, `přechod hrozícího incidentu ${id}`, e); return null; })
    : await db.prepare(
      `INSERT OR IGNORE INTO club_incidents
         (id, team_id, league_id, season_number, kind, category, status, severity, game_date, deadline,
          culprit_type, culprit_player_id, culprit_staff_id, culprit_revealed, subject_player_id, ends_on, loss, text, resolved_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, stav.teamId, stav.leagueId, stav.seasonNumber, navrh.kind, navrh.category, navrh.status,
      navrh.severity, stav.gameDate, deadline, navrh.culpritType, navrh.culpritPlayerId, navrh.culpritStaffId ?? null,
      navrh.culpritRevealed ? 1 : 0, navrh.subjectPlayerId ?? null, endsOn,
      JSON.stringify(navrh.ztraty), navrh.text, resolvedOn,
    ).run().catch((e) => { logger.error({ module: M }, `zápis incidentu ${id}`, e); return null; });
  if ((vlozeno?.meta?.changes ?? 0) === 0) return null;

  if (opts.zHroziciho) {
    // „V hospodě jsi vykládal…" už neplatí, čin se stal: znalosti se zapíšou znovu podle činu.
    await db.prepare("DELETE FROM club_incident_knowledge WHERE incident_id = ?").bind(id).run()
      .catch((e) => logger.warn({ module: M }, `znalosti hrozby ${id}`, e));
  }

  if (navrh.ztraty.length === 0) {
    await zapisZnalosti(db, stav, navrh, id, []);
    await zapisOsobniDopady(db, stav, navrh, id);
    return { id, nalezeneStopy: [], odhalen: navrh.culpritRevealed };
  }

  const provedene: Ztrata[] = [];
  for (const z of navrh.ztraty) {
    const hotovo = await provedZtratu(db, stav, id, z, navrh.text);
    if (hotovo) provedene.push(hotovo);
  }

  if (provedene.length === 0) {
    // Hrozící čin, který nakonec nic nerozbil, se nestal. Obyčejný incident je bez škody (v přehledu skrytý).
    await db.prepare("UPDATE club_incidents SET status = 'uzavreny', resolution = ?, resolved_on = ?, loss = '[]' WHERE id = ?")
      .bind(opts.zHroziciho ? "nestalo_se" : "bez_skody", stav.gameDate, id).run()
      .catch((e) => logger.warn({ module: M }, `uzavření incidentu bez škody ${id}`, e));
    return null;
  }

  if (navrh.kind === "zpronevera_ekonoma" && stav.ekonom) {
    // Ekonom, který zpronevěřil peníze, odchází z klubu: stejné SQL jako výpověď
    // (apps/api/src/routes/staff.ts), včetně vynulování role kvůli unikátnímu indexu.
    const listedUntil = new Date(new Date(stav.gameDate).getTime() + 14 * 24 * 3600 * 1000).toISOString();
    await db.prepare(
      "UPDATE staff_members SET team_id = NULL, role = NULL, extra_role = NULL, hired_at = NULL, listed_until = ?, course_attribute = NULL, course_points = NULL, course_weeks_remaining = NULL WHERE id = ? AND team_id = ?",
    ).bind(listedUntil, stav.ekonom.id, stav.teamId).run()
      .catch((e) => logger.warn({ module: M }, `odchod ekonoma po zpronevěře ${id}`, e));
  }

  // Stopy až po skutečné škodě. Vlastní seed: stejný incident dá vždy stejné stopy.
  const zdroje = await nactiZdrojeStop(db, stav.teamId, navrh.culpritType === "hrac" ? navrh.culpritPlayerId : null);
  const stopy = vygenerujStopy(stav, navrh, zdroje, createRng(seedFromString(`stopy|${id}`)));
  const odhalen = navrh.culpritRevealed || odhalujePachatele(stopy);
  // Kradené prodejné zboží se po pár dnech může objevit v bazaru (spec 8). Vlastní seed: stejný incident, stejný den.
  const bazarOn = denBazaru(navrh.kind, provedene, stav.gameDate, createRng(seedFromString(`bazar|${id}`)));
  const zapsanoDavkou = await db.batch([
    db.prepare("UPDATE club_incidents SET loss = ?, culprit_revealed = ?, bazar_on = ? WHERE id = ?").bind(JSON.stringify(provedene), odhalen ? 1 : 0, bazarOn, id),
    ...prikazyStop(db, stav.teamId, id, stopy, stav.gameDate),
  ]).catch((e) => { logger.error({ module: M }, `uložení škody a stop ${id}`, e); return null; });
  // Retry stejného dne skončí na INSERT OR IGNORE gate výš, takže o nalezené stopy
  // a odhalení bychom bez tohohle přišli navždy — oznámení proto nesmí předstírat víc, než se zapsalo.
  if (!zapsanoDavkou) {
    // Dávka nespadla kvůli téhle UPDATE, jen kvůli INSERTům stop vedle ní — `loss` musí
    // odpovídat skutečně provedené škodě, jinak zůstane viset plánovaná (bez `cena`, `damageId`
    // a upravených úrovní), a ta krmí zobrazenou ztrátu, pokuty i náhradu od policie.
    await db.prepare("UPDATE club_incidents SET loss = ?, bazar_on = ? WHERE id = ?")
      .bind(JSON.stringify(provedene), bazarOn, id).run()
      .catch((e) => logger.error({ module: M }, `zápis škody po selhání dávky ${id}`, e));
    // Stopy se nezapsaly, svědci by neměli co prozradit: jen kádr a pachatel.
    await zapisZnalosti(db, stav, navrh, id, []);
    return { id, nalezeneStopy: [], odhalen: navrh.culpritRevealed };
  }
  await zapisZnalosti(db, stav, navrh, id, stopy);
  return { id, nalezeneStopy: stopy.filter((s) => s.nalezena).map((s) => s.text), odhalen };
}

/**
 * Dopady pozitivních incidentů o osobě (spec 4d, Task 3): hrdina a poctivý nálezce.
 * Oba mají prázdné `ztraty` (nic se v equipmentu ani na stadionu nemění), takže
 * `zapisIncident` sem skočí z větve „bez ztrát" a nikam jinam. Bez efektu na cizí kind.
 *
 * Každý dopad má vlastní `.catch`, incident stojí i když se některý nepovede.
 */
async function zapisOsobniDopady(db: D1Database, stav: StavKlubu, navrh: NavrhIncidentu, id: string): Promise<void> {
  if (navrh.kind !== "hrdina" && navrh.kind !== "poctivy_nalezce") return;
  const jeHrdina = navrh.kind === "hrdina";

  await applyReputationDelta(
    db, stav.teamId, jeHrdina ? HRDINA_REPUTACE : NALEZCE_REPUTACE, "incident", navrh.text,
    { referenceId: `${navrh.kind}-${id}`, gameDate: stav.gameDate },
  ).catch((e) => logger.error({ module: M }, `reputace ${navrh.kind} ${id}`, e));

  if (jeHrdina) {
    await posunKadru(db, stav.teamId, HRDINA_MORALKA_KADRU).run()
      .catch((e) => logger.error({ module: M }, `morálka kádru po hrdinovi ${id}`, e));
  }

  await zvedniPrizenObce(db, stav.teamId, jeHrdina ? HRDINA_PRIZEN : NALEZCE_PRIZEN, id, navrh.kind)
    .catch((e) => logger.error({ module: M }, `přízeň obce ${navrh.kind} ${id}`, e));

  if (jeHrdina) {
    const hrac = stav.kadr.find((h) => h.id === navrh.subjectPlayerId);
    await recordClubEvent(db, {
      teamId: stav.teamId, kind: "hrdina_v_kadru", severity: 0.6,
      payload: { co: hrac?.jmeno ?? "Hráč" }, gameDate: stav.gameDate, referenceId: `${id}-udalost`,
    }).catch((e) => logger.error({ module: M }, `klubová událost hrdiny ${id}`, e));
  }
}

/**
 * Přízeň obce +`delta`, hlídaně. Bez existujícího řádku ve `village_team_favor` by holý
 * `UPDATE` tiše nedělal nic, proto napřed `ensureGlobalFavor` řádek založí. Bez známé
 * obce (odchozí tým bez `village_id`) se přízeň přeskočí, nikdy nehází.
 */
async function zvedniPrizenObce(db: D1Database, teamId: string, delta: number, id: string, popis: string): Promise<void> {
  const tym = await db.prepare("SELECT village_id FROM teams WHERE id = ?").bind(teamId)
    .first<{ village_id: string | null }>()
    .catch((e) => { logger.error({ module: M }, `obec týmu pro přízeň ${popis} ${id}`, e); return null; });
  if (!tym?.village_id) return;

  await ensureGlobalFavor(db, tym.village_id, teamId)
    .catch((e) => logger.error({ module: M }, `založení přízně obce ${popis} ${id}`, e));

  await db.prepare("UPDATE village_team_favor SET favor = MAX(0, MIN(100, favor + ?)) WHERE team_id = ? AND official_id IS NULL")
    .bind(delta, teamId).run()
    .catch((e) => logger.error({ module: M }, `přízeň obce ${popis} ${id}`, e));
}

async function provedZtratu(db: D1Database, stav: StavKlubu, incidentId: string, z: Ztrata, popis: string): Promise<Ztrata | null> {
  const zmeneno = (r: D1Result | null) => (r?.meta?.changes ?? 0) > 0;

  if (z.typ === "vybaveni" || z.typ === "vybaveni_stav") {
    // Kategorie jde do názvu sloupce: whitelist je povinný.
    if (!(CATEGORIES as readonly string[]).includes(z.kategorie)) {
      logger.error({ module: M }, `neznámá kategorie vybavení ${z.kategorie} v ${incidentId}`);
      return null;
    }
  }

  switch (z.typ) {
    case "vybaveni": {
      const nova = Math.max(0, z.uroven - z.urovniDolu);
      // Úplně ztracená kategorie se vrací na výchozí stav 50, stejně jako prodej v bazaru.
      const stavPo = nova === 0 ? 50 : z.stav;
      const r = await db.prepare(`UPDATE equipment SET ${z.kategorie} = ?, ${z.kategorie}_condition = ? WHERE team_id = ? AND ${z.kategorie} = ?`)
        .bind(nova, stavPo, stav.teamId, z.uroven).run()
        .catch((e) => { logger.error({ module: M }, `ztráta vybavení ${incidentId}`, e); return null; });
      if (zmeneno(r)) {
        // Ukradené nebo zničené vybavení nesmí dál viset v bazaru (stejně jako u zastavárny).
        await db.prepare("UPDATE equipment_listings SET status = 'withdrawn', resolved_at = ? WHERE team_id = ? AND category = ? AND status = 'active'")
          .bind(new Date().toISOString(), stav.teamId, z.kategorie).run()
          .catch((e) => logger.warn({ module: M }, `stažení inzerátu po incidentu ${incidentId}`, e));
        return z;
      }
      return null;
    }
    case "vybaveni_stav": {
      const r = await db.prepare(`UPDATE equipment SET ${z.kategorie}_condition = ? WHERE team_id = ? AND ${z.kategorie}_condition = ?`)
        .bind(z.stavPo, stav.teamId, z.stavPred).run()
        .catch((e) => { logger.error({ module: M }, `opotřebení vybavení ${incidentId}`, e); return null; });
      return zmeneno(r) ? z : null;
    }
    case "stadion": {
      const d = await poskodZarizeni(db, {
        teamId: stav.teamId, incidentId, facility: z.zarizeni, levels: z.urovni, gameDate: stav.gameDate, popis,
      });
      return d ? { ...z, urovni: d.levels, damageId: d.damageId, cena: d.cost } : null;
    }
    case "travnik": {
      const r = await db.prepare("UPDATE stadiums SET pitch_condition = ? WHERE team_id = ? AND pitch_condition = ?")
        .bind(z.po, stav.teamId, z.pred).run()
        .catch((e) => { logger.error({ module: M }, `poškození trávníku ${incidentId}`, e); return null; });
      return zmeneno(r) ? z : null;
    }
    case "oprava": {
      // Řemeslník opraví zdarma (remeslnik_opravil, spec 4d): stejná idempotence jako
      // placená oprava, jen bez transakce. Úspěch se pozná podle `ok`, ne podle vrácené
      // úrovně, která může legitimně vyjít na nulu.
      const { opravZdarma } = await import("../stadium/stadium-damage");
      const r = await opravZdarma(db, { teamId: stav.teamId, damageId: z.damageId, gameDate: stav.gameDate })
        .catch((e) => { logger.error({ module: M }, `oprava zdarma ${incidentId}`, e); return null; });
      return r?.ok ? z : null;
    }
    case "vybaveni_nahoru": {
      // Kategorie jde do názvu sloupce: whitelist je povinný, stejně jako u "vybaveni"/"vybaveni_stav".
      if (!(CATEGORIES as readonly string[]).includes(z.kategorie)) {
        logger.error({ module: M }, `neznámá kategorie vybavení ${z.kategorie} v ${incidentId}`);
        return null;
      }
      // Přírůstek se počítá přímo v SQL (MIN se stropem), žádné čtení "před" stavem
      // netřeba: incident se zapisuje jen jednou (INSERT OR IGNORE výš), takže dvojitý
      // přírůstek nehrozí. Úspěch se pozná podle `meta.changes`, ne podle toho, co
      // vrátila oprava zpátky.
      const sety: string[] = [];
      const hodnoty: number[] = [];
      if (z.urovniNahoru) {
        sety.push(`${z.kategorie} = MIN(3, ${z.kategorie} + ?)`);
        hodnoty.push(z.urovniNahoru);
      }
      if (z.stavNahoru !== undefined) {
        sety.push(`${z.kategorie}_condition = MIN(100, ${z.kategorie}_condition + ?)`);
        hodnoty.push(z.stavNahoru);
      }
      if (sety.length === 0) return null;
      const r = await db.prepare(`UPDATE equipment SET ${sety.join(", ")} WHERE team_id = ?`)
        .bind(...hodnoty, stav.teamId).run()
        .catch((e) => { logger.error({ module: M }, `zlepšení vybavení ${incidentId}`, e); return null; });
      return zmeneno(r) ? z : null;
    }
    case "penize": {
      // Peníze se odepisují transakcí, ne přímým zápisem do teams.budget — recordTransaction
      // je jediný způsob jak měnit rozpočet. Dynamický import kvůli cyklu incidents ↔ season.
      if (z.castka <= 0) return null;
      const { recordTransaction } = await import("../season/finance-processor");
      // Úspěch se pozná podle chybějící výjimky, ne podle vráceného čísla: nula je platný
      // zůstatek po odečtení. Jedna skulina v tom zůstává. Když `UPDATE teams ... RETURNING`
      // nenajde řádek týmu, vrátí recordTransaction nulu bez výjimky a bez transakce
      // (finance-processor.ts), a my bychom zapsali ztrátu, která z rozpočtu neodešla.
      // Od platné nuly to z návratové hodnoty odlišit nejde a kvůli případu, kdy tým zmizí
      // uprostřed ticku, nemá smysl předělávat jediný vstup do rozpočtu. Je to tedy
      // popsané, ne ošetřené.
      const ok = await recordTransaction(db, stav.teamId, "incident_loss", -z.castka, `Ukradená hotovost: ${popis}`, stav.gameDate, `ztrata-${incidentId}`)
        .then(() => true)
        .catch((e) => { logger.error({ module: M }, `odepsání ukradené hotovosti ${incidentId}`, e); return false; });
      return ok ? z : null;
    }
    case "dar": {
      // Opak "penize" výš (spec 4d): recordTransaction je jediný způsob jak měnit
      // rozpočet, "incident_gift" schválně NENÍ v PURCHASE_TYPES (finance-processor.ts),
      // takže dar dorazí i při záporném rozpočtu klubu.
      if (z.castka <= 0) return null;
      const { recordTransaction } = await import("../season/finance-processor");
      // Úspěch se pozná podle chybějící výjimky, ne podle vráceného čísla, stejně jako
      // u "penize" výš: nula je platný zůstatek.
      const ok = await recordTransaction(db, stav.teamId, "incident_gift", z.castka, `Dar klubu: ${popis}`, stav.gameDate, `dar-${incidentId}`)
        .then(() => true)
        .catch((e) => { logger.error({ module: M }, `dar klubu ${incidentId}`, e); return false; });
      return ok ? z : null;
    }
  }
  return null;
}

/**
 * SMS od kustoda (s tím, co se hned zjistilo) a notifikace. Selhání oznámení incident nezvrací.
 * AI klub se nic nedozví (club-messages.ts), incident za něj řeší AI trenér (ai-coach/incidents.ts).
 */
export async function oznamIncident(env: Bindings, teamId: string, navrh: NavrhIncidentu, zapsany: ZapsanyIncident): Promise<void> {
  if (!(await clubReceivesMessages(env.DB, teamId))) return;
  const def = KATALOG_PODLE_KIND.get(navrh.kind);
  const emoji = def?.emoji ?? "❗";
  await sendSystemSMS(env.DB, teamId, SMS_ROLE_KUSTOD, `${emoji} ${[navrh.text, ...zapsany.nalezeneStopy].join(" ")}`, smsIncidentu(zapsany.id));
  await createNotification(
    env.DB, teamId, "event", `${emoji} ${def?.label ?? "Incident v klubu"}`, navrh.text.slice(0, 140),
    `/incidenty?id=${encodeURIComponent(zapsany.id)}`, env,
  ).catch((e) => logger.warn({ module: M }, `notifikace incidentu ${navrh.kind}`, e));
}

/**
 * Uzavře incidenty z minulé sezóny a otevřené incidenty po lhůtě (spec 7e, fáze 1:
 * jen výsledek `nevyreseno`). Vrací počet uzavřených po lhůtě.
 */
export async function uzavriProsleIncidenty(
  env: Bindings,
  t: { teamId: string; gameDate: string; seasonNumber: number },
): Promise<number> {
  const db = env.DB;
  await db.prepare(
    `UPDATE club_incidents SET status = 'uzavreny', resolution = 'konec_sezony', resolved_on = ?
      WHERE team_id = ? AND season_number < ? AND status IN ('hrozi', 'otevreny', 'policie', 'probiha')`,
  ).bind(t.gameDate, t.teamId, t.seasonNumber).run()
    .catch((e) => logger.warn({ module: M }, `uzavření incidentů minulé sezóny ${t.teamId}`, e));

  const prosle = await db.prepare(
    `UPDATE club_incidents SET status = 'uzavreny',
        resolution = CASE WHEN culprit_revealed = 1 THEN 'nechat_byt' ELSE 'nevyreseno' END,
        resolved_on = ?
      WHERE team_id = ? AND status = 'otevreny' AND deadline IS NOT NULL AND deadline <= ?
      RETURNING id, kind, category, culprit_revealed`,
  ).bind(t.gameDate, t.teamId, t.gameDate).all<{ id: string; kind: string; category: string; culprit_revealed: number }>()
    .catch((e) => { logger.warn({ module: M }, `uzavření incidentů po lhůtě ${t.teamId}`, e); return { results: [] as Array<{ id: string; kind: string; category: string; culprit_revealed: number }> }; });

  for (const r of prosle.results) {
    const nazev = KATALOG_PODLE_KIND.get(r.kind)?.label ?? r.kind;
    const pool = r.culprit_revealed === 1
      ? TEXTY.lhuta_znamy
      : r.category === "kradez" ? TEXTY.lhuta_kradez : TEXTY.lhuta_poskozeni;
    const template = pool[seedFromString(r.id) % pool.length];
    await sendIncidentSystemSms(db, t.teamId, SMS_ROLE_KUSTOD, vypln(template, { nazev }), smsIncidentu(r.id));
  }
  return prosle.results.length;
}
