/**
 * Akce manažera nad incidentem: obvinění, policie, tresty (spec 7b, 7c, 7d).
 *
 * Každá akce si nejdřív hlídaným UPDATE zabere přechod stavu a teprve po
 * úspěchu provede následky. Dvojklik ani souběh je tak nezdvojí.
 *
 * „Zeptat se" a „Promluvit si" jdou u člověka přes chat. AI trenér nepíše, proto má tytéž
 * akce bez konverzace (`askWithoutChat`, `talkWithoutChat`): stejné podmínky a stejné
 * následky ve hře, jaké člověku zapíše jeho zpráva hráči.
 */

import { createRng } from "../generators/rng";
import type { Bindings } from "../index";
import { gameExpiry } from "../lib/game-time";
import { logger } from "../lib/logger";
import { applyManagerAttrDelta, type ManagerAttr } from "../lib/manager-attrs";
import { seedFromString } from "../lib/seed";
import { recordTransaction } from "../season/finance-processor";
import { removePlayer } from "../transfers/remove-player";
import { denPlus, prikazAbsence } from "./absence-hracu";
import { sendIncidentPlayerSms, sendIncidentSystemSms } from "./club-messages";
import { posunHrace, posunKadru, posunKamaradu } from "./hraci";
import { zaznamenejPromluvu } from "./hrozi-db";
import { herniDatum, jeRecidivista, nactiHraceKadru, nactiIncident, pozdejsi, proAkce, smsIncidentu } from "./incident-db";
import { nazevIncidentu } from "./katalog";
import {
  LHUTA_PO_ODHALENI_DNI, OBVINENI_PAMET_DNI, POLICIE_DNI_MAX, POLICIE_DNI_MIN, SMS_ROLE_POLICIE, SRAZKA_TYDNU,
  VYRAZENI_MAX_ZAPASU, VYSLECH_ZA_DNI,
} from "./nastaveni";
import { nactiZtraty } from "./popis";
import { nactiStopy, prikazyStop } from "./stopy-db";
import { text, TEXTY, vypln } from "./texty";
import { castkaPokuty, castkaSrazky, hodnotaSkody, jeOblibeny } from "./tresty";
import type { AkceTrestu, Obvineni, VysledekObvineni } from "./typy";
import { dostupneAkce, lzeVyslychat, nactiObvineni, rozhodniObvineni } from "./vysetrovani";
import { markAsked, vyslechni } from "./vyslech";
import type { VysledekVyslechu } from "./znalosti";
import { ACCUSATION_TALK_RE, aiReplyCoveredIt } from "./button-sms";
import { sendPunishmentReaction } from "./punishment-reaction";
import { nastavTema } from "./zprava-trenera";

const M = "incidents-akce";

export type VysledekAkce<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; kod: 400 | 404 | 409 | 500; chyba: string };

const NENALEZENO = { ok: false, kod: 404, chyba: "Incident nenalezen" } as const;
const ZMENENO = { ok: false, kod: 409, chyba: "Incident se mezitím změnil, načti ho znovu" } as const;

/** Atribut trenéra za rozhodnutí o incidentu. Selhání se zaloguje, akci nezvrací. */
async function atributTrenera(
  db: D1Database, teamId: string, incidentId: string, attr: ManagerAttr, delta: number,
  popis: string, gameDate: string, klic: string = attr,
): Promise<void> {
  await applyManagerAttrDelta(db, teamId, attr, delta, "incident", popis, { referenceId: `inc-${incidentId}-mgr-${klic}`, gameDate })
    .catch((e) => logger.warn({ module: M }, `atribut trenéra ${attr} za incident ${incidentId}`, e));
}

export async function obvinHrace(
  env: Bindings, teamId: string, incidentId: string, playerId: string,
): Promise<VysledekAkce<{ vysledek: VysledekObvineni; odhalen: boolean }>> {
  const db = env.DB;
  const [inc, gameDate] = await Promise.all([nactiIncident(db, teamId, incidentId), herniDatum(db, teamId)]);
  if (!inc || !gameDate) return NENALEZENO;
  if (!dostupneAkce(proAkce(inc, false)).obvinit) return { ok: false, kod: 409, chyba: "Obvinit teď nejde" };

  const obvineny = await nactiHraceKadru(db, teamId, playerId);
  if (!obvineny) return { ok: false, kod: 400, chyba: "Hráč není v kádru" };

  const stopy = await nactiStopy(db, incidentId);
  const poradi = inc.accusations + 1;
  const rng = createRng(seedFromString(`obvineni|${incidentId}|${playerId}|${poradi}`));
  const { vysledek, vinen } = rozhodniObvineni({
    obvineny, pachatelId: inc.culprit_type === "hrac" ? inc.culprit_player_id : null, stopy, rng,
  });
  const odhalen = vinen && vysledek !== "zapira";
  const obvineni: Obvineni[] = [...nactiObvineni(inc.accused), { playerId, jmeno: obvineny.jmeno, den: gameDate.slice(0, 10), vysledek }];
  const deadline = odhalen ? pozdejsi(inc.deadline, gameExpiry(gameDate, LHUTA_PO_ODHALENI_DNI)) : inc.deadline;

  const narok = await db.prepare(
    `UPDATE club_incidents SET accusations = ?, accused = ?, culprit_revealed = ?, deadline = ?
      WHERE id = ? AND team_id = ? AND status = 'otevreny' AND culprit_revealed = 0 AND accusations = ?`,
  ).bind(poradi, JSON.stringify(obvineni), odhalen ? 1 : 0, deadline, incidentId, teamId, inc.accusations).run()
    .catch((e) => { logger.error({ module: M }, `obvinění ${incidentId}`, e); return null; });
  if ((narok?.meta?.changes ?? 0) === 0) return ZMENENO;

  const davka: D1PreparedStatement[] = [];
  if (odhalen) {
    davka.push(...prikazyStop(db, teamId, incidentId, [{
      zdroj: "priznani", ukazujeNa: playerId, podezreli: null, drzitel: null, sila: 3, bonusPolicie: 0, nalezena: true,
      text: text(rng, vysledek === "priznal" ? "stopa_priznani" : "stopa_usvedcen", { hrac: obvineny.jmeno }),
    }], gameDate));
  } else if (vinen) {
    davka.push(...posunHrace(db, teamId, playerId, { vztah: -8, description: "Obvinil jsi ho z incidentu v klubu" }));
  } else {
    davka.push(
      ...posunHrace(db, teamId, playerId, { morale: -12, vztah: -20, description: "Křivě jsi ho obvinil z incidentu v klubu" }),
      posunKamaradu(db, teamId, playerId, -3),
      posunKadru(db, teamId, -2, [playerId], playerId),
    );
  }
  if (vysledek === "zapira") {
    // Znalost je veřejná (jde do promptu každému hráči 60 dní) a text je neutrální schválně:
    // kdyby prozrazovala vinu, chat by odhalil nevinného hráče stejně jako přiznaného pachatele.
    davka.push(db.prepare(
      `INSERT OR REPLACE INTO club_incident_knowledge (incident_id, player_id, team_id, role, fact, willingness, until, season_number)
       VALUES (?, ?, ?, 'obvineny', ?, 50, ?, ?)`,
    ).bind(
      incidentId, playerId, teamId, vypln(TEXTY.znalost_obvineny[0], { nazev: nazevIncidentu(inc.kind) }),
      gameExpiry(gameDate, OBVINENI_PAMET_DNI), inc.season_number,
    ));
  }
  await db.batch(davka).catch((e) => logger.error({ module: M }, `následky obvinění ${incidentId}`, e));
  if (vysledek === "zapira") {
    await atributTrenera(db, teamId, incidentId, "motivation", -1, `Obvinění bez přiznání: ${obvineny.jmeno}`, gameDate, `motivation-${poradi}`);
  }

  const klic = vysledek === "priznal" ? "obvineni_priznani" : vysledek === "usvedcen" ? "obvineni_usvedcen" : "obvineni_zapira";
  // Zapírá, a v rozhovoru na obvinění před chvílí odpověděl taky: druhé zapírání ze šablony by
  // bylo navíc. Přiznání nebo usvědčení je nová věc, ta přijde vždycky.
  const covered = vysledek === "zapira"
    && await aiReplyCoveredIt(db, { teamId, playerId, coachRe: ACCUSATION_TALK_RE });
  if (!covered) {
    await sendIncidentPlayerSms(db, teamId, { id: playerId, firstName: obvineny.krestni, lastName: obvineny.prijmeni }, text(rng, klic), smsIncidentu(incidentId))
      .catch((e) => logger.warn({ module: M }, `SMS po obvinění ${incidentId}`, e));
  }
  return { ok: true, vysledek, odhalen };
}

export async function zavolejPolicii(
  env: Bindings, teamId: string, incidentId: string,
): Promise<VysledekAkce<{ vysledekOn: string }>> {
  const db = env.DB;
  const [inc, gameDate] = await Promise.all([nactiIncident(db, teamId, incidentId), herniDatum(db, teamId)]);
  if (!inc || !gameDate) return NENALEZENO;
  if (!dostupneAkce(proAkce(inc, false)).policie) return { ok: false, kod: 409, chyba: "Policii teď zavolat nejde" };

  const rng = createRng(seedFromString(`policie-prijeti|${incidentId}`));
  const vysledekOn = gameExpiry(gameDate, rng.int(POLICIE_DNI_MIN, POLICIE_DNI_MAX));
  const narok = await db.prepare(
    `UPDATE club_incidents SET status = 'policie', police_result_on = ?
      WHERE id = ? AND team_id = ? AND status = 'otevreny' AND culprit_revealed = 0 AND police_success IS NULL`,
  ).bind(vysledekOn, incidentId, teamId).run()
    .catch((e) => { logger.error({ module: M }, `policie ${incidentId}`, e); return null; });
  if ((narok?.meta?.changes ?? 0) === 0) return ZMENENO;

  await sendIncidentSystemSms(db, teamId, SMS_ROLE_POLICIE, `🚓 ${text(rng, "policie_prijato", { nazev: nazevIncidentu(inc.kind) })}`, smsIncidentu(incidentId))
    .catch((e) => logger.warn({ module: M }, `SMS policie ${incidentId}`, e));
  return { ok: true, vysledekOn };
}

/** Konverzace s hráčem kádru s tématem na zbytek herního dne (spec 7a, 9a). Otázku píše trenér sám. */
async function otevriRozhovor(
  db: D1Database, teamId: string, incidentId: string, playerId: string, gameDate: string,
): Promise<VysledekAkce<{ conversationId: string }>> {
  const hrac = await db.prepare(
    "SELECT id, first_name, last_name, nickname, avatar FROM players WHERE id = ? AND team_id = ? AND (status IS NULL OR status = 'active')",
  ).bind(playerId, teamId).first<{ id: string; first_name: string; last_name: string; nickname: string | null; avatar: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `hráč k otázce ${playerId}`, e); return null; });
  if (!hrac) return { ok: false, kod: 400, chyba: "Hráč není v kádru" };

  const { getOrCreatePlayerConversation } = await import("../messaging/ai-player-spawn");
  const conversationId = await getOrCreatePlayerConversation(db, teamId, {
    id: hrac.id, firstName: hrac.first_name, lastName: hrac.last_name, nickname: hrac.nickname, avatar: hrac.avatar,
  }).catch((e) => { logger.error({ module: M }, `konverzace k incidentu ${incidentId}`, e); return null; });
  if (!conversationId) return { ok: false, kod: 500, chyba: "Konverzaci s hráčem se nepodařilo otevřít" };

  if (!(await nastavTema(db, conversationId, incidentId, gameDate.slice(0, 10)))) {
    return { ok: false, kod: 500, chyba: "Téma rozhovoru se nepodařilo uložit" };
  }
  return { ok: true, conversationId };
}

/** Otevře konverzaci s hráčem a nastaví téma na zbytek herního dne (spec 7a). Otázku píše trenér sám. */
export async function zeptejSe(
  env: Bindings, teamId: string, incidentId: string, playerId: string,
): Promise<VysledekAkce<{ conversationId: string }>> {
  const db = env.DB;
  const [inc, gameDate] = await Promise.all([nactiIncident(db, teamId, incidentId), herniDatum(db, teamId)]);
  if (!inc || !gameDate) return NENALEZENO;
  if (!lzeVyslychat(proAkce(inc, false))) return { ok: false, kod: 409, chyba: "Na tenhle incident se už ptát nejde" };
  return otevriRozhovor(db, teamId, incidentId, playerId, gameDate);
}

/**
 * Promluvit si s hráčem, který v hospodě ohlásil čin (spec 9a). Rozhovor se do incidentu zapíše
 * až zprávou trenéra (`zpracujZpravuTrenera`), samotné otevření konverzace šanci nesníží.
 */
export async function promluvSi(
  env: Bindings, teamId: string, incidentId: string,
): Promise<VysledekAkce<{ conversationId: string }>> {
  const db = env.DB;
  const [inc, gameDate] = await Promise.all([nactiIncident(db, teamId, incidentId), herniDatum(db, teamId)]);
  if (!inc || !gameDate) return NENALEZENO;
  if (inc.status !== "hrozi" || !inc.culprit_player_id) return { ok: false, kod: 409, chyba: "Tady už není o čem mluvit" };
  const r = await otevriRozhovor(db, teamId, incidentId, inc.culprit_player_id, gameDate);
  return !r.ok && r.kod === 400 ? { ok: false, kod: 409, chyba: "Hráč už v kádru není" } : r;
}

/**
 * „Zeptat se" bez chatu (AI trenér). Stejné podmínky jako `zeptejSe` a stejný výsledek, jaký člověku
 * zapíše jeho zpráva v konverzaci (`zpracujZpravuTrenera` → `vyslechni`): uložený výsledek výslechu,
 * nalezená stopa, přiznání pachatele i posun vztahů. Konverzace ani téma nevznikají.
 * `answer` je `null`, když hráč k incidentu nic neví (žádná role svědka, kamaráda, rivala ani pachatele).
 */
export async function askWithoutChat(
  env: Bindings, teamId: string, incidentId: string, playerId: string,
): Promise<VysledekAkce<{ answer: VysledekVyslechu | null }>> {
  const db = env.DB;
  const [inc, gameDate] = await Promise.all([nactiIncident(db, teamId, incidentId), herniDatum(db, teamId)]);
  if (!inc || !gameDate) return NENALEZENO;
  if (!lzeVyslychat(proAkce(inc, false))) return { ok: false, kod: 409, chyba: "Na tenhle incident se už ptát nejde" };
  if (!(await nactiHraceKadru(db, teamId, playerId))) return { ok: false, kod: 400, chyba: "Hráč není v kádru" };
  await markAsked(db, { teamId, incidentId, playerId, gameDate });
  const answer = await vyslechni(db, { teamId, incidentId, playerId, gameDate });
  return { ok: true, answer: answer?.vysledek ?? null };
}

/**
 * „Promluvit si" bez chatu (AI trenér). Stejné podmínky jako `promluvSi` a stejný výsledek jako trenérova
 * zpráva hráči, který v hospodě ohlásil čin: rozhovor se zapíše k incidentu (`zaznamenejPromluvu`)
 * a šance, že čin opravdu udělá, klesne (`sanceHroziciho`).
 */
export async function talkWithoutChat(env: Bindings, teamId: string, incidentId: string): Promise<VysledekAkce> {
  const db = env.DB;
  const [inc, gameDate] = await Promise.all([nactiIncident(db, teamId, incidentId), herniDatum(db, teamId)]);
  if (!inc || !gameDate) return NENALEZENO;
  if (inc.status !== "hrozi" || !inc.culprit_player_id) return { ok: false, kod: 409, chyba: "Tady už není o čem mluvit" };
  if (!(await nactiHraceKadru(db, teamId, inc.culprit_player_id))) return { ok: false, kod: 409, chyba: "Hráč už v kádru není" };
  const recorded = await zaznamenejPromluvu(db, { teamId, incidentId, playerId: inc.culprit_player_id, den: gameDate.slice(0, 10) });
  // Stav jsme ověřili těsně předtím, nezapsaný rozhovor je tedy skoro vždy chyba databáze: ať se dá zopakovat.
  return recorded ? { ok: true } : { ok: false, kod: 500, chyba: "Rozhovor se nepodařilo zapsat" };
}

/** SMS, kterou pachatel odpoví na trest. U ostatních trestů hráč nepíše. */
/**
 * Pachatelův řádek znalostí platí po celou dobu trestu: srážka běží `SRAZKA_TYDNU` týdnů od
 * rozhodnutí, a to může přijít až dny po incidentu. Bez řádku (pachatel přišel do kádru po
 * incidentu) se založí, ať o verdiktu ví. Selhání se zaloguje, trest platí dál.
 */
async function keepVerdictInMemory(
  db: D1Database, o: { teamId: string; incidentId: string; playerId: string; gameDate: string; seasonNumber: number; kind: string },
): Promise<void> {
  const until = gameExpiry(o.gameDate, SRAZKA_TYDNU * 7 + 7);
  await db.batch([
    db.prepare(
      `INSERT OR IGNORE INTO club_incident_knowledge (incident_id, player_id, team_id, role, fact, willingness, until, season_number)
       VALUES (?, ?, ?, 'pachatel', ?, 0, ?, ?)`,
    ).bind(o.incidentId, o.playerId, o.teamId, vypln(TEXTY.znalost_pachatel[0], { nazev: nazevIncidentu(o.kind) }), until, o.seasonNumber),
    db.prepare(
      "UPDATE club_incident_knowledge SET until = MAX(until, ?) WHERE incident_id = ? AND player_id = ? AND team_id = ? AND role = 'pachatel'",
    ).bind(until, o.incidentId, o.playerId, o.teamId),
  ]).catch((e) => logger.warn({ module: M }, `verdikt ve znalostech pachatele ${o.incidentId}`, e));
}

export async function rozhodni(
  env: Bindings, teamId: string, incidentId: string, akce: AkceTrestu,
  volby: {
    zapasu?: number;
    /** Reakci hráče píše model: na pozadí (`c.executionCtx.waitUntil`), ať trenér nečeká. Bez něj se čeká. */
    waitUntil?: (p: Promise<unknown>) => void;
  } = {},
): Promise<VysledekAkce<{ castka: number | null }>> {
  const db = env.DB;
  const [inc, gameDate] = await Promise.all([nactiIncident(db, teamId, incidentId), herniDatum(db, teamId)]);
  if (!inc || !gameDate) return NENALEZENO;

  const pachatel = inc.culprit_type === "hrac" && inc.culprit_player_id && inc.culprit_revealed === 1
    ? await nactiHraceKadru(db, teamId, inc.culprit_player_id)
    : null;
  if (!pachatel || !dostupneAkce(proAkce(inc, true)).tresty.includes(akce)) {
    return { ok: false, kod: 409, chyba: "Tohle rozhodnutí teď udělat nejde" };
  }
  const zapasu = volby.zapasu;
  if (akce === "vyradit" && !(zapasu !== undefined && Number.isInteger(zapasu) && zapasu >= 1 && zapasu <= VYRAZENI_MAX_ZAPASU)) {
    return { ok: false, kod: 400, chyba: "Vyber 1 až 3 zápasy" };
  }

  // Vyhazov je propuštění: procenta z příštího přestupu by propadla (stejně jako routes/game.ts).
  if (akce === "vyhodit") {
    const { sellOnReleaseError } = await import("../transfers/installments");
    const blocked = await sellOnReleaseError(db, pachatel.id, `${pachatel.krestni} ${pachatel.prijmeni}`);
    if (blocked) return { ok: false, kod: 409, chyba: blocked };
  }

  const rng = createRng(seedFromString(`trest|${incidentId}|${akce}`));
  const oblibeny = jeOblibeny(pachatel.vudcovstvi, pachatel.silnychVztahu);
  const sms = { id: pachatel.id, firstName: pachatel.krestni, lastName: pachatel.prijmeni };

  if (akce === "policie") {
    // Udání vlastního hráče: výsledek přijde za pár dní a je jistý (spec 7c).
    const vysledekOn = gameExpiry(gameDate, rng.int(POLICIE_DNI_MIN, POLICIE_DNI_MAX));
    const narok = await db.prepare(
      `UPDATE club_incidents SET status = 'policie', resolution = 'policie', police_result_on = ?
        WHERE id = ? AND team_id = ? AND status = 'otevreny' AND culprit_revealed = 1 AND police_success IS NULL`,
    ).bind(vysledekOn, incidentId, teamId).run()
      .catch((e) => { logger.error({ module: M }, `udání ${incidentId}`, e); return null; });
    if ((narok?.meta?.changes ?? 0) === 0) return ZMENENO;
    // Oblíbeného hráče kabina práskači nezapomene.
    if (oblibeny) {
      await posunKadru(db, teamId, -3, [pachatel.id]).run()
        .catch((e) => logger.warn({ module: M }, `morálka po udání ${incidentId}`, e));
    }
    // Výslech a soud jako incidentní absence (spec 7c, 17a), ohlášené dopředu.
    const den = gameDate.slice(0, 10);
    const absence = [
      prikazAbsence(db, {
        incidentId, teamId, playerId: pachatel.id, druh: "vyslech",
        od: denPlus(den, VYSLECH_ZA_DNI), do: denPlus(den, VYSLECH_ZA_DNI), zapasu: null, ohlaseno: den,
        sms: text(rng, "absence_vyslech"),
      }),
      prikazAbsence(db, {
        incidentId, teamId, playerId: pachatel.id, druh: "soud",
        od: vysledekOn.slice(0, 10), do: vysledekOn.slice(0, 10), zapasu: null, ohlaseno: den,
        sms: text(rng, "absence_soud"),
      }),
    ].filter((p): p is D1PreparedStatement => p !== null);
    if (absence.length > 0) {
      await db.batch(absence).catch((e) => logger.error({ module: M }, `absence po udání ${incidentId}`, e));
    }
    await atributTrenera(db, teamId, incidentId, "discipline", 1, `Pachatel předán policii: ${pachatel.jmeno}`, gameDate);
    if (oblibeny) {
      await atributTrenera(db, teamId, incidentId, "reputation", -1, `Udání oblíbeného hráče: ${pachatel.jmeno}`, gameDate);
    }
    await sendIncidentSystemSms(db, teamId, SMS_ROLE_POLICIE, `🚓 ${text(rng, "policie_udani", { hrac: pachatel.jmeno })}`, smsIncidentu(incidentId))
      .catch((e) => logger.warn({ module: M }, `SMS udání ${incidentId}`, e));
    return { ok: true, castka: null };
  }

  const skoda = hodnotaSkody(nactiZtraty(inc.loss));
  const castka = akce === "srazka" ? castkaSrazky(skoda, pachatel.mzda)
    : akce === "pokuta" ? castkaPokuty(skoda, pachatel.mzda)
    : null;
  const data = akce === "srazka" ? JSON.stringify({ celkem: castka, tydnuZbyva: castka ? SRAZKA_TYDNU : 0 })
    : akce === "pokuta" ? JSON.stringify({ castka })
    : akce === "vyradit" ? JSON.stringify({ zapasu })
    : null;

  const narok = await db.prepare(
    `UPDATE club_incidents SET status = 'uzavreny', resolution = ?, resolution_data = ?, resolved_on = ?
      WHERE id = ? AND team_id = ? AND status = 'otevreny' AND culprit_revealed = 1`,
  ).bind(akce, data, gameDate, incidentId, teamId).run()
    .catch((e) => { logger.error({ module: M }, `rozhodnutí ${akce} ${incidentId}`, e); return null; });
  if ((narok?.meta?.changes ?? 0) === 0) return ZMENENO;

  if (akce === "vyhodit") {
    const odebrany = await removePlayer(db, pachatel.id, "released", { toFreeAgent: true, teamId })
      .catch((e) => { logger.error({ module: M }, `vyhazov pachatele ${incidentId}`, e); return null; });
    if (!odebrany?.ok) {
      await db.prepare(
        "UPDATE club_incidents SET status = 'otevreny', resolution = NULL, resolution_data = NULL, resolved_on = NULL WHERE id = ? AND resolution = 'vyhodit'",
      ).bind(incidentId).run()
        .catch((e) => logger.error({ module: M }, `vrácení incidentu po nepovedeném vyhazovu ${incidentId}`, e));
      return { ok: false, kod: 500, chyba: "Hráče se nepodařilo vyhodit" };
    }
    await atributTrenera(db, teamId, incidentId, "discipline", 1, `Vyhozen pachatel incidentu: ${pachatel.jmeno}`, gameDate);
    await posunKadru(db, teamId, oblibeny ? -4 : 1).run()
      .catch((e) => logger.warn({ module: M }, `morálka po vyhazovu ${incidentId}`, e));
    // Kořaly „Reforma kádru: Vyhodit prvního hráče". Vyhazov pachatele je propuštění
    // stejně jako to z kádru.
    {
      const { checkReleaseAchievements } = await import("../services/achievements");
      await checkReleaseAchievements(db, teamId)
        .catch((e) => logger.warn({ module: M }, `kořaly po vyhazovu ${incidentId}`, e));
    }
    // Vyhozený jde mezi volné hráče stejně jako po propuštění z kádru, takže sledující
    // dostanou stejnou zprávu (routes/game.ts). Sledování jim `removePlayer` převedl
    // na volného hráče, seznam sledujících načetl ještě před úklidem.
    const watchers = (odebrany.watcherTeamIds ?? []).filter((id) => id !== teamId);
    if (watchers.length > 0) {
      try {
        const { sendWebPushToTeams } = await import("../community/web-push");
        await sendWebPushToTeams(
          { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT, DB: db },
          watchers,
          `⭐ ${pachatel.krestni} ${pachatel.prijmeni} je volný!`,
          `${odebrany.player?.teamName ?? "Klub"} ho uvolnil, teď je k mání jako volný hráč.`,
          "/prestupy",
        );
      } catch (e) {
        logger.warn({ module: M }, `zpráva sledujícím po vyhazovu ${incidentId}`, e);
      }
    }
    return { ok: true, castka: null };
  }

  const davka: D1PreparedStatement[] = [];
  if (akce === "odpustit") {
    davka.push(...posunHrace(db, teamId, pachatel.id, { morale: 5, vztah: 8, description: "Odpustil jsi mu prohřešek" }));
    if (inc.severity >= 2) davka.push(posunKadru(db, teamId, -2, [pachatel.id]));
  } else if (akce === "srazka") {
    davka.push(...posunHrace(db, teamId, pachatel.id, { morale: -6, vztah: -4, description: "Strhl jsi mu peníze za prohřešek" }));
  } else if (akce === "pokuta") {
    davka.push(...posunHrace(db, teamId, pachatel.id, { morale: -8, vztah: -6, description: "Dal jsi mu pokutu za prohřešek" }));
  } else if (akce === "vyradit" && zapasu !== undefined) {
    davka.push(...posunHrace(db, teamId, pachatel.id, { morale: -10 }));
    // Neoblíbeného zloděje kabina ráda nevidí (spec 7d).
    if (!oblibeny) davka.push(posunKadru(db, teamId, 1, [pachatel.id]));
    const vyrazeni = prikazAbsence(db, {
      incidentId, teamId, playerId: pachatel.id, druh: "vyrazen",
      od: null, do: null, zapasu, ohlaseno: gameDate.slice(0, 10), sms: text(rng, "absence_vyrazen"),
    });
    if (vyrazeni) davka.push(vyrazeni);
  }
  if (davka.length > 0) {
    await db.batch(davka).catch((e) => logger.error({ module: M }, `následky trestu ${incidentId}`, e));
  }

  if (akce === "pokuta" && castka) {
    await recordTransaction(db, teamId, "incident_fine", castka, `Pokuta hráči: ${pachatel.jmeno}`, gameDate, `pokuta-${incidentId}`)
      .catch((e) => logger.error({ module: M }, `pokuta ${incidentId}`, e));
  }
  if (akce === "odpustit" || akce === "srazka" || akce === "pokuta" || akce === "vyradit") {
    // Verdikt pachatel zná po celou dobu trestu (srážka běží 4 týdny od rozhodnutí), ne jen 60 dní od incidentu.
    await keepVerdictInMemory(db, { teamId, incidentId, playerId: pachatel.id, gameDate, seasonNumber: inc.season_number, kind: inc.kind });
    // Reakci píše model podle trestu, povahy a toho, co hráč před chvílí psal (punishment-reaction.ts).
    const reaction = sendPunishmentReaction(db, env, {
      teamId, incidentId, kind: akce, amount: castka, matches: zapasu ?? null, offence: nazevIncidentu(inc.kind), player: sms,
    }).catch((e) => logger.warn({ module: M }, `SMS po trestu ${incidentId}`, e));
    if (volby.waitUntil) volby.waitUntil(reaction);
    else await reaction;
  }
  if (akce === "srazka" || akce === "pokuta" || akce === "vyradit") {
    await atributTrenera(db, teamId, incidentId, "discipline", 1, `Důsledný trest za incident: ${pachatel.jmeno}`, gameDate);
  } else if (akce === "odpustit" && await jeRecidivista(db, teamId, pachatel.id, incidentId, inc.season_number, gameDate)) {
    await atributTrenera(db, teamId, incidentId, "discipline", -1, `Odpuštění recidivistovi: ${pachatel.jmeno}`, gameDate);
  }
  return { ok: true, castka };
}
