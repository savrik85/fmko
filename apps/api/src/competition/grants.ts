/**
 * Dotace, ceny a půjčky z pokladny soutěže.
 *
 * Doteď z pokladny tekly jen peníze, o kterých kluby nerozhodovaly — odměny za
 * zápasy a za umístění podle sazebníku. Dotace jsou opak: konkrétní částka pro
 * konkrétní kluby, o které se hlasuje jednotlivě.
 *
 * Pořadí zápisu je závazné a stejné jako u pokut: nejdřív ubere pokladně, pak
 * připíše klubu. Kdyby to bylo obráceně a druhý zápis selhal, vznikly by peníze
 * z ničeho. Obojí drží na stabilním `reference_id`, takže opakovaný běh nic
 * nepřipíše podruhé.
 */

import { WAITING_TEAMS_SQL } from "../league/waiting-league";
import { logger } from "../lib/logger";
import { recordCompetitionEntry } from "./ledger";
import { districtLeagueIds, sqlPlaceholders, treasuryLeagueForTeam } from "./rules";

import type { CompetitionRules } from "./defaults";

const M = "competition-grants";

/** Na co všechno může soutěž dát peníze. Zrcadlí CHECK v migraci 0150. */
export type GrantKind = "equipment" | "pitch" | "travel" | "award" | "loan" | "surplus";

export const GRANT_LABEL: Record<GrantKind, string> = {
  equipment: "Dotace na vybavení",
  pitch: "Dotace na opravu hřiště",
  travel: "Příspěvek na cestovné",
  award: "Sezónní cena",
  loan: "Bezúročná půjčka",
  surplus: "Podíl z přebytku",
};

/** Kolik nejvýš smí jedna dotace stát. Strop je proti vysátí pokladny jedním hlasováním. */
export const GRANT_MIN = 1_000;
export const GRANT_MAX = 300_000;
/** Z přebytku se rozdělí nejvýš tolik — zbytek musí soutěži zůstat. */
export const SURPLUS_MAX_PCT = 60;

/**
 * Žádost o dotaci pro vlastní klub. Žádat může každý klub s hlasem, rozhoduje zasedání.
 * Strop je nižší než u dotace všem: jeden klub si nemá odhlasovat půlku pokladny.
 */
export const OWN_GRANT_KINDS: readonly GrantKind[] = ["equipment", "pitch", "travel"];
export const OWN_GRANT_MAX = 50_000;
/** Nejkratší odůvodnění žádosti ve znacích. */
export const OWN_GRANT_NOTE_MIN = 15;
export const OWN_GRANT_TITLE: Partial<Record<GrantKind, string>> = {
  equipment: "Žádost o dotaci na vybavení",
  pitch: "Žádost o dotaci na opravu hřiště",
  travel: "Žádost o příspěvek na cestovné",
};

/**
 * Jdou peníze z návrhu klubu, který ho podal? Pak je to žádost pro vlastní klub, i když
 * ji podal jako „dotaci pro kluby“ s cílem na sebe (cestovné, cena): jinak by šel limit
 * „jen jednou za sezónu“ obejít. Bezúročná půjčka dotace není, vrací se.
 */
export function isSelfGrant(
  teamId: string,
  o: { forOwnClub: boolean; kind: GrantKind; targetTeamId: string | null | undefined },
): boolean {
  if (o.forOwnClub) return true;
  return o.kind !== "loan" && !!o.targetTeamId && o.targetTeamId === teamId;
}

/**
 * Smí klub podat žádost o dotaci pro vlastní klub? Když grémium odsouhlasilo pravidlo
 * „jen jednou za sezónu“ (`grant_once_per_season`), počítá se každá žádost téhle sezóny
 * kromě stažené. Vrací důvod pro manažera, nebo null.
 */
export async function ownGrantRequestBlocked(
  db: D1Database,
  o: { teamId: string; seasonNumber: number; rules: CompetitionRules },
): Promise<string | null> {
  if (o.rules.grant_once_per_season !== 1) return null;
  const earlier = await db.prepare(
    `SELECT 1 AS x FROM competition_proposals
      WHERE proposed_by_team_id = ? AND season_number = ? AND kind = 'grant' AND status != 'withdrawn'
        AND (json_extract(payload, '$.request') = 1
          OR (target_team_id = proposed_by_team_id AND COALESCE(json_extract(payload, '$.grantKind'), '') != 'loan'))
      LIMIT 1`,
  ).bind(o.teamId, o.seasonNumber).first<{ x: number }>();
  return earlier
    ? "Grémium odsouhlasilo, že o dotaci pro vlastní klub jde žádat jen jednou za sezónu. Letos už jsi žádal."
    : null;
}

export interface GrantPayment {
  teamId: string;
  amount: number;
}

/**
 * Vyplatí dotaci skupině klubů.
 *
 * Vrací, kolik korun z pokladny opravdu odešlo — volající to potřebuje do zápisu
 * a nesmí si to dopočítávat sám, protože část plateb mohla být přeskočená jako
 * duplicitní.
 */
export async function payGrants(db: D1Database, opts: {
  leagueId: string;
  seasonNumber: number;
  kind: GrantKind;
  /** Stabilní klíč celé dotace — obvykle id návrhu. */
  referenceKey: string;
  payments: GrantPayment[];
  gameDate: string;
  description?: string;
}): Promise<number> {
  const { recordTransaction } = await import("../season/finance-processor");
  const popis = opts.description ?? GRANT_LABEL[opts.kind];
  let vyplaceno = 0;

  for (const p of opts.payments) {
    const amount = Math.round(p.amount);
    if (amount <= 0) continue;
    const refId = `grant-${opts.referenceKey}-${p.teamId}`;

    // Pokladna první. Když je klíč už použitý, recordCompetitionEntry nic neudělá
    // a klubu se taky nic nepřipíše — obojí visí na témže referenceId.
    const uz = await db.prepare("SELECT 1 FROM competition_ledger WHERE reference_id = ?")
      .bind(refId).first()
      .catch((e) => { logger.warn({ module: M }, "kontrola dotace", e); return null; });
    if (uz) continue;

    // Dotaci odhlasuje grémium okresu, vyplácí ji ale pokladna soutěže, ve které
    // klub hraje. Klub z III. třídy, jejíž pokladna ještě není otevřená, dostane
    // peníze z pokladny řídící soutěže.
    const treasuryLeagueId = await treasuryLeagueForTeam(db, p.teamId, opts.leagueId, true);

    await recordCompetitionEntry(db, {
      leagueId: treasuryLeagueId, seasonNumber: opts.seasonNumber, type: "grant",
      amount: -amount, description: popis, teamId: p.teamId,
      gameDate: opts.gameDate, referenceId: refId,
    });

    await recordTransaction(db, p.teamId, "competition_grant", amount, popis, opts.gameDate, refId)
      .catch((e) => logger.error({ module: M }, `připsání dotace klubu ${p.teamId}`, e));

    await db.prepare(
      `INSERT INTO competition_grants
        (id, league_id, season_number, proposal_id, team_id, kind, amount, game_date)
       VALUES (?,?,?,?,?,?,?,?)`
    ).bind(
      // Evidence dotace patří k pokladně, ze které odešla: z ní se pak půjčka
      // splácí (repayLoans při odměnách za umístění téže soutěže).
      crypto.randomUUID(), treasuryLeagueId, opts.seasonNumber, opts.referenceKey,
      p.teamId, opts.kind, amount, opts.gameDate,
    ).run().catch((e) => logger.warn({ module: M }, "evidence dotace", e));

    vyplaceno += amount;
  }

  if (vyplaceno > 0) {
    logger.info({ module: M }, `soutěž ${opts.leagueId}: ${popis}, vyplaceno ${vyplaceno} Kč`);
  }
  return vyplaceno;
}

/** Komu dotace patří. Vrací prázdno, když cíl neexistuje — volající to musí zvládnout. */
export async function prijemci(db: D1Database, opts: {
  leagueId: string;
  kind: GrantKind;
  /** Celková částka k rozdělení, nebo částka pro jeden klub u cílené dotace. */
  amount: number;
  targetTeamId?: string | null;
  /** Pod jakým stavem hřiště se považuje za potřebné. Bere se ze sazebníku. */
  pitchThreshold?: number;
}): Promise<GrantPayment[]> {
  // Cílená dotace jednomu klubu — půjčka, cena, cestovné.
  if (opts.targetTeamId) return [{ teamId: opts.targetTeamId, amount: opts.amount }];

  // Dotace grémia okresu jde klubům všech jeho soutěží, které hrají. Zavřená čekající liga
  // z ní nic nemá (16. 12. 2026 si IV. třída ukrojila třetinu dotace na vybavení).
  const ids = await districtLeagueIds(db, opts.leagueId);
  const kluby = await db.prepare(
    `SELECT t.id,
            (SELECT s.pitch_condition FROM stadiums s WHERE s.team_id = t.id) AS pitch
       FROM teams t
      WHERE t.league_id IN (${sqlPlaceholders(ids)}) AND t.team_type = 'senior' AND t.parent_team_id IS NULL
        AND t.id NOT IN (${WAITING_TEAMS_SQL})
      ORDER BY t.id`
  ).bind(...ids).all<{ id: string; pitch: number | null }>()
    .catch((e) => { logger.warn({ module: M }, "příjemci dotace", e); return { results: [] }; });

  // Dotace na hřiště jde jen tam, kde je co spravovat. Kdyby ji dostali všichni,
  // byla by to jen jinak pojmenovaná výplata.
  const vybrani = opts.kind === "pitch"
    ? kluby.results.filter((t) => t.pitch !== null && t.pitch < (opts.pitchThreshold ?? 30))
    : kluby.results;

  if (vybrani.length === 0) return [];

  // Rovným dílem. Zbytek po dělení zůstává v pokladně — rozdávat koruny navíc
  // podle abecedy by bylo tiché zvýhodnění.
  const podil = Math.floor(opts.amount / vybrani.length);
  return podil <= 0 ? [] : vybrani.map((t) => ({ teamId: t.id, amount: podil }));
}

/**
 * Sezónní ceny: fair play, návštěvnost, nejlepší střelec.
 *
 * Počítá se z odehraných zápasů sezóny, ne z ničeho — cena bez měřitelného
 * důvodu je jen přesun peněz kamarádovi.
 *
 * Sezónu zápasu nese `season_calendar` (přes `matches.calendar_id`), `matches` vlastní
 * číslo sezóny nemá. Dřív se filtrovalo podle neexistujícího `matches.season_number`,
 * dotazy padaly a žádná cena se nikdy neudělila.
 */
export async function seasonAwards(db: D1Database, opts: {
  leagueId: string;
  seasonNumber: number;
  amountPerAward: number;
}): Promise<Array<{ teamId: string; title: string; amount: number }>> {
  const out: Array<{ teamId: string; title: string; amount: number }> = [];

  const fairplay = await db.prepare(
    `SELECT t.id, t.name,
            COALESCE(SUM(mps.yellow_cards), 0) + 3 * COALESCE(SUM(mps.red_cards), 0) AS body
       FROM teams t
       JOIN matches m ON (m.home_team_id = t.id OR m.away_team_id = t.id)
                     AND m.league_id = ? AND m.status = 'simulated'
       JOIN season_calendar sc ON sc.id = m.calendar_id AND sc.season_number = ?
       LEFT JOIN match_player_stats mps ON mps.match_id = m.id AND mps.team_id = t.id
      WHERE t.league_id = ? AND t.team_type = 'senior' AND t.parent_team_id IS NULL
      GROUP BY t.id ORDER BY body ASC, t.id ASC LIMIT 1`
  ).bind(opts.leagueId, opts.seasonNumber, opts.leagueId).first<{ id: string; name: string; body: number }>()
    .catch((e) => { logger.warn({ module: M }, "fair play", e); return null; });
  if (fairplay) {
    out.push({ teamId: fairplay.id, title: `Cena fair play ${fairplay.name}`, amount: opts.amountPerAward });
  }

  const navstevnost = await db.prepare(
    `SELECT t.id, t.name, COALESCE(AVG(m.attendance), 0) AS prumer
       FROM teams t
       JOIN matches m ON m.home_team_id = t.id AND m.league_id = ? AND m.status = 'simulated'
       JOIN season_calendar sc ON sc.id = m.calendar_id AND sc.season_number = ?
      WHERE t.league_id = ? AND t.team_type = 'senior' AND t.parent_team_id IS NULL
      GROUP BY t.id ORDER BY prumer DESC, t.id ASC LIMIT 1`
  ).bind(opts.leagueId, opts.seasonNumber, opts.leagueId).first<{ id: string; name: string; prumer: number }>()
    .catch((e) => { logger.warn({ module: M }, "návštěvnost", e); return null; });
  if (navstevnost && navstevnost.prumer > 0) {
    out.push({
      teamId: navstevnost.id,
      title: `Cena za návštěvnost ${navstevnost.name} (${Math.round(navstevnost.prumer)} diváků v průměru)`,
      amount: opts.amountPerAward,
    });
  }

  const strelec = await db.prepare(
    `SELECT t.id AS team_id, t.name AS team_name,
            COALESCE(p.first_name, dp.first_name) AS jmeno,
            COALESCE(p.last_name, dp.last_name) AS prijmeni,
            SUM(mps.goals) AS golu
       FROM match_player_stats mps
       JOIN matches m ON m.id = mps.match_id AND m.league_id = ? AND m.status = 'simulated'
       JOIN season_calendar sc ON sc.id = m.calendar_id AND sc.season_number = ?
       JOIN teams t ON t.id = mps.team_id
       LEFT JOIN players p ON p.id = mps.player_id
       LEFT JOIN departed_players dp ON dp.id = mps.player_id
      GROUP BY mps.player_id HAVING golu > 0
      ORDER BY golu DESC, mps.player_id ASC LIMIT 1`
  ).bind(opts.leagueId, opts.seasonNumber)
    .first<{ team_id: string; team_name: string; jmeno: string; prijmeni: string; golu: number }>()
    .catch((e) => { logger.warn({ module: M }, "nejlepší střelec", e); return null; });
  if (strelec) {
    out.push({
      teamId: strelec.team_id,
      title: `Cena pro nejlepšího střelce ${strelec.jmeno} ${strelec.prijmeni} (${strelec.golu} gólů), ${strelec.team_name}`,
      amount: opts.amountPerAward,
    });
  }

  return out;
}

/**
 * Splátka bezúročné půjčky ze sezónní odměny.
 *
 * Vrací, kolik se z odměny strhlo. Klub, který dostal půjčku a skončil poslední,
 * splatí jen tolik, kolik odměna unese — dluh se nepřenáší, soutěž si ho odepíše.
 * Je to půjčka klubu v nouzi, ne exekuce.
 */
export async function repayLoans(db: D1Database, opts: {
  leagueId: string;
  seasonNumber: number;
  teamId: string;
  reward: number;
  gameDate: string;
}): Promise<number> {
  if (opts.reward <= 0) return 0;

  const dluh = await db.prepare(
    `SELECT COALESCE(SUM(amount), 0) AS n FROM competition_grants
      WHERE league_id = ? AND season_number = ? AND team_id = ? AND kind = 'loan' AND repaid = 0`
  ).bind(opts.leagueId, opts.seasonNumber, opts.teamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "nesplacené půjčky", e); return null; });

  const splatka = Math.min(opts.reward, dluh?.n ?? 0);
  if (splatka <= 0) return 0;

  await recordCompetitionEntry(db, {
    leagueId: opts.leagueId, seasonNumber: opts.seasonNumber, type: "loan_repaid",
    amount: splatka, description: "Splátka bezúročné půjčky", teamId: opts.teamId,
    gameDate: opts.gameDate, referenceId: `loanrep-${opts.seasonNumber}-${opts.teamId}`,
  });

  await db.prepare(
    `UPDATE competition_grants SET repaid = 1
      WHERE league_id = ? AND season_number = ? AND team_id = ? AND kind = 'loan' AND repaid = 0`
  ).bind(opts.leagueId, opts.seasonNumber, opts.teamId).run()
    .catch((e) => logger.warn({ module: M }, "označení splacené půjčky", e));

  logger.info({ module: M }, `soutěž ${opts.leagueId}: klub ${opts.teamId} splatil ${splatka} Kč z půjčky`);
  return splatka;
}
