/**
 * Random life events — náhodné drobné události ze života vesnice ovlivňující kondici.
 * Aplikují se v daily-tick s ~2% šancí per hráč (po cooldown checku).
 */

import { WAITING_TEAMS_SQL } from "../league/waiting-league";
import { logConditionStmt } from "../lib/condition-log";
import { logger } from "../lib/logger";
import { climateFits, type Climate } from "./climate";

interface LifeEvent {
  description: string;
  /** Range [min, max] inclusive — final delta = randInt(min, max). Záporné = drain, kladné = boost. */
  range: [number, number];
  /** Vyšší = častěji vybráno z poolu. Default 1. */
  weight?: number;
  /** Jen v teplé, nebo jen ve studené části roku. Seno se v lednu neseče. */
  climate?: Climate;
}

export const EVENT_POOL: readonly LifeEvent[] = [
  // ── Drsné (vážné) ──
  { description: "Spadl z vlastního traktoru, lámou ho záda", range: [-18, -12] },
  { description: "Celou noc se učil bruslit kvůli jedné slečně", range: [-15, -10], climate: "cold" },
  { description: "Zkoušel sníst 2 kg ovaru na sázku", range: [-14, -10] },
  { description: "Pomáhal sousedovi stěhovat pianino do třetího patra", range: [-10, -6] },
  { description: "Spadl ze žebříku při natírání plotu", range: [-12, -8], climate: "warm" },
  { description: "Spadl ze žebříku při čištění okapu", range: [-12, -8] },
  { description: "Celý den sekal trávu na prudkém slunci", range: [-10, -6], climate: "warm" },
  { description: "Snědl pizzu z benzinky, není mu dobře", range: [-12, -7] },
  { description: "Tahal sudy do hospody pro kamaráda", range: [-8, -4] },
  { description: "Ujel mu autobus, šel 10 km pěšky", range: [-9, -5] },
  { description: "Přejedl se na zabíjačce", range: [-10, -5], climate: "cold" },
  { description: "Hrál karty s chlapama do tří do rána", range: [-12, -7] },
  { description: "Uklouzl na náledí před barákem", range: [-12, -8], climate: "cold" },
  { description: "Celou noc ho trápil zub", range: [-12, -7] },
  { description: "Spálil se u vody a nemohl spát", range: [-10, -6], climate: "warm" },
  { description: "Vsadil se, že vyběhne na rozhlednu bez zastávky", range: [-11, -7] },
  { description: "Šestkrát vstával k ucpanému odpadu", range: [-10, -6] },

  // ── Běžné (drobné) ──
  { description: "Naštípal dříví na celou zimu", range: [-6, -3], weight: 2 },
  { description: "Rýpal mámě zahradu", range: [-5, -2], weight: 2, climate: "warm" },
  { description: "Celé odpoledne ležel pod autem v garáži", range: [-4, -2], weight: 2 },
  { description: "Pomáhal se senem", range: [-7, -4], weight: 2, climate: "warm" },
  { description: "Byl na pohřbu, dlouho se stálo", range: [-6, -3] },
  { description: "Odhazoval sníh sobě i oběma sousedům", range: [-7, -4], weight: 2, climate: "cold" },
  { description: "Skládal uhlí do sklepa", range: [-7, -4], weight: 2, climate: "cold" },
  { description: "Celý den maloval kuchyň", range: [-6, -3], weight: 2 },
  { description: "Nosil nákup za celou rodinu", range: [-4, -2], weight: 2 },
  { description: "Skládal skříň podle návodu, tři šroubky zbyly", range: [-4, -2], weight: 2 },
  { description: "Hlídal dvojčata od sestry", range: [-6, -3], weight: 2 },
  { description: "Vracel se dvakrát pro klíče", range: [-3, -1], weight: 2 },
  { description: "Hledal psa, co utekl za fenou", range: [-5, -3], weight: 2 },

  // ── Pozitivní ──
  { description: "Babička udělala vepřové se zelím", range: [5, 9], weight: 2 },
  { description: "Vyhrál v tombole koš s uzeným", range: [3, 6], weight: 2 },
  { description: "Byl na rybách a měl celý den klid", range: [7, 12], climate: "warm" },
  { description: "Manželka odjela k matce, doma je pohoda", range: [5, 8] },
  { description: "Vypnul budík a spal dvanáct hodin", range: [6, 10] },
  { description: "Dostal v práci nečekanou prémii", range: [4, 7] },
  { description: "Dostal kus hovězího za pomoc zvěrolékaři", range: [4, 8] },
  { description: "Byl u strejdy na chatě a pořádně si odpočinul", range: [6, 10] },
  { description: "Prospal celou neděli u kamen", range: [6, 10], climate: "cold" },
  { description: "Vyhříval se v sauně u souseda", range: [5, 9], climate: "cold" },
  { description: "Koupal se v rybníku, jako by mu bylo deset", range: [5, 9], climate: "warm" },
  { description: "Máma mu navařila na celý týden", range: [5, 9], weight: 2 },
  { description: "Vzal si volno a nikomu to neřekl", range: [6, 10] },
  { description: "Sousedka mu namasírovala záda, je jí osmdesát a má sílu", range: [5, 9] },

  // ── Vtipné neutrální / mírně záporné ──
  { description: "Ztratil se v lese, ale našel hřiby", range: [-3, 2], weight: 2, climate: "warm" },
  { description: "Na rybách nechytil nic, zato vychladil pivo", range: [-2, 3], weight: 2, climate: "warm" },
  { description: "Pomohl babičce přes silnici, pak ho hodinu zdržovala", range: [-4, -1], weight: 2 },
  { description: "Stavěl sněhuláka se synovcem a prohrál koulovačku", range: [-3, 2], weight: 2, climate: "cold" },
  { description: "Zkusil jógu z internetu a zasekl se", range: [-4, -1], weight: 2 },
  { description: "Šel spát v devět, vzbudil se ve tři a už neusnul", range: [-3, 2], weight: 2 },
  { description: "Honil po dvoře cizí slepici", range: [-3, 1], weight: 2 },
  { description: "Dal se na dietu, vydržela do večeře", range: [-3, 2], weight: 2 },
];

function pickWeighted<T extends { weight?: number }>(items: readonly T[], rand: () => number): T {
  const totalWeight = items.reduce((sum, it) => sum + (it.weight ?? 1), 0);
  let roll = rand() * totalWeight;
  for (const it of items) {
    roll -= it.weight ?? 1;
    if (roll <= 0) return it;
  }
  return items[items.length - 1];
}

/**
 * Aplikuje random life events v rámci daily-tick.
 * Pravidla:
 * - Per hráč 2% šance dostat event
 * - Cooldown 5 dní (pokud hráč v posledních 5 dnech měl source='event' v condition_log, skip)
 * - Příhody vázané na léto nebo zimu jen při odpovídající teplotě dne (climate.ts)
 * - Hráči zranění/suspendovaní jsou OK pro events (klidně se může dostat domu)
 *
 * Volá se POUZE z daily-tick.ts, který je idempotentní per herní den.
 */
export async function applyRandomLifeEvents(db: D1Database, temperature?: number): Promise<{ applied: number }> {
  // Aktivní hráči všech klubů, lidských i AI (stejná pravidla), kteří nejsou v cooldownu.
  // Událost mění jen kondici a zapíše se do jejího deníku, nikomu se nepíše.
  //
  // Cooldown se vyhodnocuje přímo v SQL. Dřív šel samostatným dotazem s `IN (?, ?, …)`
  // přes id všech hráčů. D1 povoluje jen omezený počet vázaných parametrů na dotaz,
  // při stovkách hráčů dotaz spadl, `.catch` vrátil prázdno a cooldown tiše přestal
  // platit: na testu dostávali hráči události i dva dny po sobě.
  const players = await db.prepare(
    `SELECT p.id, p.team_id, p.first_name, p.last_name, json_extract(p.life_context, '$.condition') as cond
     FROM players p JOIN teams t ON p.team_id = t.id
     WHERE (p.status IS NULL OR p.status = 'active')
       AND t.id NOT IN (${WAITING_TEAMS_SQL})
       AND NOT EXISTS (
         SELECT 1 FROM condition_log cl
         WHERE cl.player_id = p.id AND cl.source = 'event'
           AND cl.created_at >= datetime('now', '-5 days')
       )`,
  ).all<{ id: string; team_id: string; first_name: string; last_name: string; cond: number }>()
    .catch((e) => { logger.warn({ module: "random-events" }, "load players", e); return { results: [] }; });

  if (players.results.length === 0) return { applied: 0 };

  const pool = EVENT_POOL.filter((e) => climateFits(e.climate, temperature));
  const stmts: D1PreparedStatement[] = [];
  let applied = 0;

  for (const p of players.results) {
    if (Math.random() >= 0.02) continue; // 2 % per den per hráč

    const event = pickWeighted(pool, Math.random);
    const [min, max] = event.range;
    const delta = Math.floor(Math.random() * (max - min + 1)) + min;
    if (delta === 0) continue; // dej tomu šanci dál

    const oldCond = p.cond ?? 100;
    const newCond = Math.max(5, Math.min(100, oldCond + delta));
    const realDelta = newCond - oldCond;
    if (realDelta === 0) continue;

    stmts.push(db.prepare(
      `UPDATE players SET life_context = json_set(life_context, '$.condition', ?) WHERE id = ?`,
    ).bind(newCond, p.id));
    stmts.push(logConditionStmt(db, p.id, p.team_id, oldCond, newCond, "event", event.description));
    applied++;
  }

  if (stmts.length > 0) {
    await db.batch(stmts).catch((e) => logger.error({ module: "random-events" }, "batch apply events", e));
  }

  logger.info({ module: "random-events" }, `applied ${applied} random events (${players.results.length} players mimo cooldown)`);
  return { applied };
}
