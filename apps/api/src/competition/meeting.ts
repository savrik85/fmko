/**
 * Týdenní zasedání grémia soutěže.
 *
 * Zasedá jen ŘÍDÍCÍ soutěž okresu (rules.ts): grémium přeboru rozhoduje i za
 * III. třídu, volí a hlasují kluby obou soutěží. Peníze (kauce, pokuty, dotace)
 * ale jdou z a do pokladny soutěže, ve které klub hraje.
 *
 * Běží ve středu z denního ticku. Středa je jediný den bez kolize: liga hraje
 * pondělí a čtvrtek, pohár v sobotu, vesnický týdenní cyklus v pondělí a delegace
 * rozhodčích ve středu míří na pátek, kde se nehraje.
 *
 * IDEMPOTENCE je dvouvrstvá:
 *   1) claim celé schůze — INSERT OR IGNORE nad UNIQUE(league_id, game_date)
 *   2) atomický lock každého návrhu — UPDATE ... WHERE id = ? AND status = 'open'
 * Druhá vrstva je ta důležitá: pád uprostřed schůze nesmí nechat půlku návrhů viset.
 *
 * Návrhy se uzavírají podle `opened_game_date < gameDate`, NIKDY podle absolutního
 * `meeting_at <= now`. Rollover vrací herní hodiny o desítky dní zpět, takže absolutní
 * datum by po přechodu sezóny nemuselo nikdy nastat.
 */

import { logger } from "../lib/logger";
import { sendSystemSMS } from "../messaging/system-sms";
import { casesForNews, markCasesPublished, type CaseNews } from "./cases";
import {
  DEFAULT_RULES, PROPOSAL_KINDS, ROLE_LABEL, SIMPLE_MAJORITY, hlasovanyBod, type OfficialRole,
} from "./defaults";
import type { GrantKind } from "./grants";
import { recomputeBalance, recordCompetitionEntry } from "./ledger";
import { presidentOf, recallOfficial, resolveElections, restoreOfficial } from "./officials";
import { voterStats } from "./proposals";
import { loadLeagueMeta } from "./rules";

const M = "competition-meeting";
const SMS_ROLE = "Sekretariát grémia";

interface OpenProposal {
  id: string;
  league_id: string;
  season_number: number;
  kind: string;
  title: string;
  gesce: string;
  majority: number;
  quorum: number;
  proposed_by_team_id: string;
  target_team_id: string | null;
  payload: string;
  deposit: number;
  effective_from_season: number | null;
}

export interface MeetingOutcome {
  leagueId: string;
  closed: number;
  passed: number;
  balance: number;
}

export interface MeetingsResult {
  meetings: number;
  closed: number;
  passed: number;
}

/** Projde všechny soutěže se zapnutou samosprávou a odbaví jejich schůzi. */
export async function runCompetitionMeetings(
  db: D1Database, gameDate: string,
): Promise<MeetingsResult> {
  const leagues = await db.prepare(
    "SELECT league_id FROM competition_governance WHERE enabled = 1"
  ).all<{ league_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "seznam soutěží se samosprávou", e); return { results: [] }; });

  let meetings = 0, closed = 0, passed = 0;
  for (const row of leagues.results) {
    try {
      // Řádek III. třídy je jen značka otevřené pokladny — zasedá grémium okresu
      // u přeboru. Pokladně se jen srovná cache, jako by ji srovnala schůze.
      const { governingLeagueId } = await import("./rules");
      const governingId = await governingLeagueId(db, row.league_id);
      if (governingId !== row.league_id) {
        // Návrhy, které III. třída otevřela ještě s vlastním grémiem, by tu visely
        // navždy (i s kaucí). Projedná je grémium okresu. Odvolání funkcionáře
        // a sponzor se týkají vedení a nabídek III. třídy, ty grémium okresu
        // rozhodnout nemůže; propadnou se starými mandáty při rolloveru.
        await db.prepare(
          `UPDATE competition_proposals SET league_id = ?
            WHERE league_id = ? AND status = 'open' AND kind NOT IN ('recall','sponsor')`
        ).bind(governingId, row.league_id).run()
          .catch((e) => logger.warn({ module: M }, `převod otevřených návrhů ${row.league_id} na grémium okresu`, e));
        await recomputeBalance(db, row.league_id, gameDate);
        continue;
      }
      const out = await runOneMeeting(db, row.league_id, gameDate);
      if (!out) {
        await publishDeskDecisions(db, row.league_id, gameDate);
        continue;
      }
      meetings++; closed += out.closed; passed += out.passed;
    } catch (e) {
      // Jedna rozbitá soutěž nesmí shodit schůze ostatních.
      logger.error({ module: M }, `schůze soutěže ${row.league_id} selhala`, e);
    }
  }
  return { meetings, closed, passed };
}

/** Rozhodnutí funkcionářů pro zápis z daného dne. Když nejdou načíst, zápis vyjde bez nich a zkusí se to za týden. */
async function deskDecisions(db: D1Database, leagueId: string, seasonNumber: number, gameDate: string): Promise<CaseNews[]> {
  const { CASE_RULES } = await import("./case-rules");
  return casesForNews(db, { leagueId, seasonNumber, gameDate }, CASE_RULES)
    .catch((e) => { logger.warn({ module: M }, `rozhodnutí funkcionářů ${leagueId} pro Zpravodaj`, e); return []; });
}

/**
 * Zasedání se nekonalo: co mezitím rozhodli funkcionáři, vyjde samostatně. Když se dnes už zasedalo
 * a ranní běh se jen opakuje, počkají novější rozhodnutí na příští týden.
 */
async function publishDeskDecisions(db: D1Database, leagueId: string, gameDate: string): Promise<void> {
  const meta = await loadLeagueMeta(db, leagueId);
  if (!meta) return;
  if (await db.prepare("SELECT 1 FROM competition_meetings WHERE league_id = ? AND game_date = ?").bind(leagueId, gameDate).first()) return;
  const fresh = (await deskDecisions(db, leagueId, meta.season_number, gameDate)).filter((d) => !d.published);
  const { publishDecisionsOnly } = await import("./minutes");
  const newsId = await publishDecisionsOnly(db, {
    leagueId, leagueName: meta.name, seasonNumber: meta.season_number, gameDate, decisions: fresh.map((d) => d.text),
  });
  if (newsId) await markCasesPublished(db, fresh, gameDate);
}

/** Vrací null, když se schůze nekonala (žádný bod na programu, nebo už proběhla). */
export async function runOneMeeting(
  db: D1Database, leagueId: string, gameDate: string,
): Promise<MeetingOutcome | null> {
  const meta = await loadLeagueMeta(db, leagueId);
  if (!meta) return null;

  // Schůze se koná, jen když je na programu aspoň jeden bod — návrh nebo volba.
  // Prázdné zasedání každý týden je nejrychlejší způsob, jak samospráva zevšední.
  const open = await db.prepare(
    `SELECT id, league_id, season_number, kind, title, gesce, majority, quorum,
            proposed_by_team_id, target_team_id, payload, deposit, effective_from_season
       FROM competition_proposals
      WHERE league_id = ? AND status = 'open' AND opened_game_date < ?
      ORDER BY created_at ASC`
  ).bind(leagueId, gameDate).all<OpenProposal>()
    .catch((e) => { logger.warn({ module: M }, `otevřené návrhy ${leagueId}`, e); return { results: [] }; });

  const dueElections = await db.prepare(
    "SELECT COUNT(*) AS n FROM competition_elections WHERE league_id = ? AND status = 'open' AND opened_game_date < ?"
  ).bind(leagueId, gameDate).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, `splatné volby ${leagueId}`, e); return null; });

  // Porušené pravidlo je bod programu jako každý jiný — kdyby se kontrola dělala
  // až za touhle branou, vymáhala by se pravidla jen v týdnech, kdy někdo něco
  // navrhl. Čte se před uzavřením návrhů, takže pravidlo přijaté dnes platí
  // až od příštího týdne a klub má čas se přizpůsobit.
  const { resolveRules } = await import("./rules");
  const rules = await resolveRules(db, leagueId, meta.season_number);
  const { collectCompliance } = await import("./compliance");
  const porusení = await collectCompliance(db, leagueId, rules)
    .catch((e) => { logger.warn({ module: M }, `kontrola pravidel ${leagueId}`, e); return []; });

  if (open.results.length === 0 && (dueElections?.n ?? 0) === 0 && porusení.length === 0) return null;

  // Claim celé schůze. changes === 0 znamená, že řádek už existuje.
  const claim = await db.prepare(
    `INSERT OR IGNORE INTO competition_meetings (id, league_id, season_number, game_date)
     VALUES (?,?,?,?)`
  ).bind(crypto.randomUUID(), leagueId, meta.season_number, gameDate).run()
    .catch((e) => { logger.warn({ module: M }, `claim schůze ${leagueId}`, e); return null; });
  if (!claim) return null;

  if ((claim.meta?.changes ?? 0) === 0) {
    // Řádek existuje — buď schůze doopravdy proběhla, nebo se claim stihl zapsat
    // a běh pak umřel dřív, než cokoli uložil. Druhý případ nechal soutěž bez
    // pokut, bez zápisu i bez článku a claim ji navíc zamkl, takže se to už
    // nikdy nezopakovalo. Nedokončená schůze (summary IS NULL) se proto smí
    // zabrat znovu — a zabrání ji zase jen jeden běh, protože i tohle je
    // atomický UPDATE.
    const reclaim = await db.prepare(
      `UPDATE competition_meetings SET season_number = ?
        WHERE league_id = ? AND game_date = ? AND summary IS NULL`
    ).bind(meta.season_number, leagueId, gameDate).run()
      .catch((e) => { logger.warn({ module: M }, `převzetí nedokončené schůze ${leagueId}`, e); return null; });
    if (!reclaim || (reclaim.meta?.changes ?? 0) === 0) return null;
    logger.warn({ module: M }, `soutěž ${leagueId}: schůze ${gameDate} zůstala nedokončená, běží znovu`);
  }

  const stats = await voterStats(db, leagueId);
  const president = await presidentOf(db, leagueId, meta.season_number);
  const results: Array<Record<string, unknown>> = [];
  let closedCount = 0, passedCount = 0;

  for (const p of open.results) {
    const decided = await closeProposal(db, p, gameDate, stats.quorumNeeded, stats.voters.length, president?.teamId ?? null);
    if (!decided) continue;   // jiný běh ho mezitím uzavřel
    closedCount++;
    if (decided.status === "passed") passedCount++;
    results.push(decided as unknown as Record<string, unknown>);
  }

  // Volby se vyhodnocují na stejné schůzi jako návrhy. Tajné zůstávají i potom —
  // do zápisu jde jen jméno vítěze a poměr, nikdy kdo koho volil.
  const elections = await resolveElections(db, leagueId, meta.season_number, gameDate);
  for (const e of elections) {
    results.push({
      kind: "election",
      title: `Volba: ${ROLE_LABEL[e.role] ?? e.role}`,
      status: e.winnerTeamId ? "passed" : "no_quorum",
      // V zápisu jméno být musí — tam se zvolený nikde jinde neuvádí.
      resultNote: e.winner ? `Zvolen ${e.winner}. ${e.note}` : e.note,
      winnerTeamId: e.winnerTeamId,
      // Pro článek: zasedání s volbou se píše jako událost, ne jako protokol.
      zvolen: e.winner, roleLabel: ROLE_LABEL[e.role] ?? e.role, role: e.role,
    } as unknown as Record<string, unknown>);
    // Volba je plnohodnotný bod programu — musí se počítat do zápisu stejně jako návrh.
    closedCount++;
    if (e.winnerTeamId) passedCount++;
  }

  const { punishCompliance } = await import("./compliance");
  await punishCompliance(db, {
    leagueId, seasonNumber: meta.season_number, rules, gameDate, hits: porusení,
  }).catch((e) => logger.warn({ module: M }, `pokuty za pravidla ${leagueId}`, e));
  for (const h of porusení) {
    results.push({
      kind: "compliance",
      title: `${h.reason} ${h.teamName}`,
      status: rules.fine_rule > 0 ? "passed" : "no_quorum",
      resultNote: rules.fine_rule > 0
        ? `${h.detail} Pokuta ${rules.fine_rule.toLocaleString("cs")} Kč.`
        : `${h.detail} Sazba pokuty je nula, takže zůstalo u napomenutí.`,
      // Bez id se pokutovanému klubu nedalo napsat — hlášení o zasedání mu
      // přišlo stejně obecné jako všem ostatním a o vlastní pokutě se z něj
      // nedozvěděl.
      teamId: h.teamId,
    } as unknown as Record<string, unknown>);
    closedCount++;
  }

  // Funkce po klubech, které mezitím osiřely. Musí se uvolnit dřív, než se
  // vyhlašují doplňovací volby — jinak by se na ně letos už nedostalo.
  const { openElections, vacateAbandonedSeats } = await import("./officials");
  const opustene = await vacateAbandonedSeats(db, leagueId, meta.season_number, gameDate)
    .catch((e) => { logger.warn({ module: M }, `osiřelé funkce ${leagueId}`, e); return []; });
  for (const o of opustene) {
    results.push({
      kind: "vacated",
      title: `Uvolněna funkce ${ROLE_LABEL[o.role]}`,
      status: "passed",
      resultNote: `${o.teamName} zůstal bez trenéra. Funkci převezme doplňovací volba.`,
    } as unknown as Record<string, unknown>);
    closedCount++;
  }

  // Doplňovací volby na funkce, které zůstaly neobsazené — po neúspěšné volbě,
  // po odvolání i po demisi. Vyhlásí se dnes, hlasuje se do příštího zasedání.
  await openElections(db, leagueId, meta.season_number, gameDate)
    .catch((e) => logger.warn({ module: M }, `doplňovací volby ${leagueId}`, e));

  // Spokojenost sponzora — kouká na to, jestli je v soutěži klid.
  try {
    const { updateSatisfaction } = await import("./sponsors");
    await updateSatisfaction(db, { leagueId, seasonNumber: meta.season_number, gameDate });
  } catch (e) {
    logger.warn({ module: M }, `spokojenost sponzora ${leagueId}`, e);
  }

  const balance = await recomputeBalance(db, leagueId, gameDate);
  const attendance = {
    voters: stats.voters.length,
    active: stats.active.length,
    quorum: stats.quorumNeeded,
  };

  // Kolik klubů se dnes vůbec ozvalo — do zápisu i do článku. Počítá se přes
  // uzavřené body, ne přes jeden návrh: klub mohl hlasovat jen o části programu.
  const ucastniku = await db.prepare(
    `SELECT COUNT(DISTINCT b.team_id) AS n
       FROM competition_ballots b
       JOIN competition_proposals p ON p.id = b.proposal_id
      WHERE p.league_id = ? AND p.closed_game_date = ?`
  ).bind(leagueId, gameDate).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, `účast na zasedání ${leagueId}`, e); return null; });
  const odevzdanoHlasu = ucastniku?.n ?? 0;

  await db.prepare(
    `UPDATE competition_meetings
        SET proposals_closed = ?, proposals_passed = ?, attendance = ?, balance_after = ?, summary = ?
      WHERE league_id = ? AND game_date = ?`
  ).bind(
    closedCount, passedCount, JSON.stringify(attendance), balance,
    JSON.stringify(results), leagueId, gameDate,
  ).run().catch((e) => logger.warn({ module: M }, `zápis schůze ${leagueId}`, e));

  await db.prepare(
    "UPDATE competition_governance SET last_meeting_at = ? WHERE league_id = ?"
  ).bind(gameDate, leagueId).run()
    .catch((e) => logger.warn({ module: M }, `poslední schůze ${leagueId}`, e));

  await notifyMeeting(db, leagueId, meta.name, results, stats.voters);

  // Zápis do Zpravodaje. Až po uložení zasedání, aby se čísla v článku shodovala
  // s tím, co je v databázi — a jen jednou, protože zasedání samo je proti
  // dvojímu běhu chráněné claimem.
  try {
    const { publikujZapis, nactiProtiHlasy, mluvci } = await import("./minutes");
    const decisions = await deskDecisions(db, leagueId, meta.season_number, gameDate);
    const newsId = await publikujZapis(db, {
      leagueId, leagueName: meta.name, seasonNumber: meta.season_number, gameDate,
      items: results as unknown as Array<{ title: string; status: string }>,
      attendance, hlasovalo: odevzdanoHlasu, balance,
      protiHlasy: await nactiProtiHlasy(db, leagueId, gameDate),
      prezident: await mluvci(db, leagueId, meta.season_number),
      decisions: decisions.map((d) => d.text),
    });
    if (newsId) {
      await db.prepare("UPDATE competition_meetings SET news_id = ? WHERE league_id = ? AND game_date = ?")
        .bind(newsId, leagueId, gameDate).run();
      await markCasesPublished(db, decisions, gameDate);
    }
  } catch (e) {
    // Zpravodaj je výkladní skříň, ne účetnictví — když se článek nepovede,
    // zasedání i tak platí.
    logger.warn({ module: M }, `zápis ze zasedání ${leagueId} do zpravodaje`, e);
  }

  return { leagueId, closed: closedCount, passed: passedCount, balance };
}

/**
 * Prostá většina = ostře víc hlasů pro než proti (při rovnosti rozhoduje prezident).
 * Kvalifikovaná = aspoň dvě třetiny rozhodujících hlasů, přesná dvoutřetina stačí.
 * Počítá se v celých číslech, aby na 8:4 nezáleželo na zaokrouhlení dvou třetin.
 */
export function hasMajority(pro: number, proti: number, majority: number): boolean {
  const decisive = pro + proti;
  if (decisive === 0) return false;
  if (majority > SIMPLE_MAJORITY) return pro * 3 >= decisive * 2;
  return pro > proti;
}

interface DecidedProposal {
  id: string;
  kind: string;
  title: string;
  status: "passed" | "rejected" | "no_quorum";
  pro: number;
  proti: number;
  zdrzel: number;
  quorum: number;
  effectiveFromSeason: number | null;
  /** Komu o výsledku napsat. Bez těchhle dvou polí zůstalo hlášení obecné a
   *  navrhovatel se o osudu vlastního návrhu nedozvěděl. */
  proposedByTeamId: string;
  targetTeamId: string | null;
  /** Výsledek slovem. Do zápisu i do článku — poměr „4:3" sám o sobě neřekne,
   *  jestli návrh prošel: u kvalifikované většiny je to zamítnutí. */
  resultNote: string;
}

/**
 * Uzavře jeden návrh. Vrací null, když ho mezitím uzavřel jiný běh.
 *
 * Většina se počítá z hlasů PRO a PROTI; zdržel se se počítá do kvóra, ne do většiny.
 * Rovnost hlasů zatím znamená zamítnutí — rozhodující hlas předsedy přijde s volbami.
 */
async function closeProposal(
  db: D1Database, p: OpenProposal, gameDate: string, quorumNeeded: number, voters: number,
  presidentTeamId: string | null,
): Promise<DecidedProposal | null> {
  const presidentVote = presidentTeamId
    ? (await db.prepare("SELECT answer FROM competition_ballots WHERE proposal_id = ? AND team_id = ?")
        .bind(p.id, presidentTeamId).first<{ answer: string }>()
        .catch((e) => { logger.warn({ module: M }, "hlas prezidenta", e); return null; }))?.answer ?? null
    : null;

  const tally = await db.prepare(
    `SELECT
       SUM(CASE WHEN answer = 'pro' THEN 1 ELSE 0 END)    AS pro,
       SUM(CASE WHEN answer = 'proti' THEN 1 ELSE 0 END)  AS proti,
       SUM(CASE WHEN answer = 'zdrzel' THEN 1 ELSE 0 END) AS zdrzel
     FROM competition_ballots WHERE proposal_id = ?`
  ).bind(p.id).first<{ pro: number | null; proti: number | null; zdrzel: number | null }>()
    .catch((e) => { logger.warn({ module: M }, `sečtení hlasů ${p.id}`, e); return null; });

  const pro = tally?.pro ?? 0;
  const proti = tally?.proti ?? 0;
  const zdrzel = tally?.zdrzel ?? 0;
  const cast = pro + proti + zdrzel;
  const decisive = pro + proti;

  let status: DecidedProposal["status"];
  let note: string;
  if (cast < quorumNeeded) {
    status = "no_quorum";
    note = `Neusnášeníschopné, hlasovalo ${cast} z potřebných ${quorumNeeded}.`;
  } else if (decisive === 0) {
    status = "rejected";
    note = "Všichni se zdrželi, návrh nebyl přijat.";
  } else if (hasMajority(pro, proti, p.majority)) {
    status = "passed";
    note = `Přijato ${pro}:${proti}${zdrzel ? ` (${zdrzel} se zdrželo)` : ""}.`;
  } else if (pro === proti && pro > 0 && p.majority <= SIMPLE_MAJORITY && presidentVote) {
    // Rovnost rozetne prezident soutěže. Je to jeho nadřízenost v praxi:
    // nehlasuje dvakrát, ale jeho hlas rozhoduje, když se grémium nedohodne.
    const forIt = presidentVote === "pro";
    status = forIt ? "passed" : "rejected";
    note = `${forIt ? "Přijato" : "Zamítnuto"} ${pro}:${proti}, při rovnosti rozhodl prezident soutěže.`;
  } else {
    status = "rejected";
    note = pro === proti && pro > 0
      ? `Zamítnuto ${pro}:${proti}, rovnost hlasů a prezident nehlasoval.`
      : `Zamítnuto ${pro}:${proti}${zdrzel ? ` (${zdrzel} se zdrželo)` : ""}.`;
  }

  // Atomický lock: jen ten běh, který změní řádek, smí aplikovat důsledky.
  const locked = await db.prepare(
    `UPDATE competition_proposals
        SET status = ?, closed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'), closed_game_date = ?,
            votes_pro = ?, votes_proti = ?, votes_zdrzel = ?, eligible_voters = ?,
            decided_by = 'vote', result_note = ?
      WHERE id = ? AND status = 'open'`
  ).bind(status, gameDate, pro, proti, zdrzel, voters, note, p.id).run()
    .catch((e) => { logger.warn({ module: M }, `uzavření návrhu ${p.id}`, e); return null; });

  if (!locked || (locked.meta?.changes ?? 0) === 0) return null;

  // Odvolání neprošlo → pozastavená pravomoc se vrací a prezident za to zaplatí.
  if (p.kind === "recall" && status !== "passed") {
    try {
      const payload = JSON.parse(p.payload || "{}") as { role?: string };
      if (payload.role) {
        await restoreOfficial(db, p.league_id, payload.role as never, p.season_number,
          p.proposed_by_team_id, gameDate);
      }
    } catch (e) {
      logger.warn({ module: M }, `navrácení pravomoci u návrhu ${p.id}`, e);
    }
  }

  // Sazebníkové změny se aplikují až při rolloveru — competition_rules se mid-season
  // zásadně needitují. Okamžitý dopad mají jen sankce, odvolání a bany rozhodčích.
  if (status === "passed") {
    const ucinek = await applyImmediateEffect(db, p, gameDate);
    // Přijatý návrh, jehož důsledek spadl, vypadal navenek úplně stejně jako
    // ten, co prošel — chyba skončila v logu a klub se dál řídil rozhodnutím,
    // které nikdy nezačalo platit. Do zápisu proto patří i tohle.
    if (!ucinek) {
      note += " Účinek se zatím nepodařilo uplatnit, řeší se.";
      await db.prepare("UPDATE competition_proposals SET result_note = ? WHERE id = ?")
        .bind(note, p.id).run()
        .catch((e) => logger.warn({ module: M }, `poznámka o neuplatněném účinku ${p.id}`, e));
    }
    if (p.deposit > 0) await refundDeposit(db, p, gameDate);
  }

  return {
    id: p.id, kind: p.kind, title: p.title, status,
    pro, proti, zdrzel, quorum: quorumNeeded,
    effectiveFromSeason: p.effective_from_season,
    proposedByTeamId: p.proposed_by_team_id, targetTeamId: p.target_team_id,
    resultNote: note,
  };
}

/**
 * Vrátí kauci navrhovateli. Peníze musí ubýt POKLADNĚ, ne vzniknout z ničeho —
 * kauce do ní při podání přitekla, takže odchází stejnou cestou zpátky.
 * Obě strany mají vlastní reference_id, takže opakovaný běh nepřipíše nic navíc.
 */
/**
 * Důsledky návrhů, které platí okamžitě. Sazebník sem nepatří — ten čeká na rollover.
 * Každá větev má vlastní idempotenci uvnitř, takže opakované volání nic nezdvojí.
 *
 * Vrací false, když se důsledek uplatnit nepodařilo. Volající to zapíše do
 * výsledku návrhu — přijaté rozhodnutí, které nikde nezačalo platit, nesmí
 * vypadat stejně jako to, které platí.
 */
async function applyImmediateEffect(
  db: D1Database, p: OpenProposal, gameDate: string,
): Promise<boolean> {
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(p.payload || "{}") as Record<string, unknown>; }
  catch (e) { logger.warn({ module: M }, `payload návrhu ${p.id} nejde přečíst`, e); return false; }

  try {
    if (p.kind === "sanction" && p.target_team_id) {
      const { issueSanction } = await import("./discipline");
      await issueSanction(db, {
        leagueId: p.league_id, seasonNumber: p.season_number, teamId: p.target_team_id,
        amount: Number(payload.amount) || 0, kind: String(payload.offence ?? "other"),
        reason: String(payload.reason ?? p.title), evidence: (payload.evidence as string) ?? null,
        issuedBy: "vote", issuedByTeamId: p.proposed_by_team_id, proposalId: p.id, gameDate,
      });
      return true;
    }

    if (p.kind === "appeal" && payload.sanctionId) {
      const { refundSanction } = await import("./discipline");
      await refundSanction(db, String(payload.sanctionId), gameDate);
      return true;
    }

    if (p.kind === "recall" && payload.role) {
      await recallOfficial(db, p.league_id, payload.role as never, p.season_number, gameDate);
      return true;
    }

    // Dotace vyplatitelné hned. Sezónní ceny a přebytek čekají na konec sezóny,
    // protože se počítají z odehrané sezóny — proto se tady vědomě přeskočí.
    if (p.kind === "grant" && payload.grantKind) {
      const kind = String(payload.grantKind) as GrantKind;
      if (kind === "award" || kind === "surplus") return true;

      const { payGrants, prijemci } = await import("./grants");
      const { resolveRules } = await import("./rules");
      const r = await resolveRules(db, p.league_id, p.season_number);
      const komu = await prijemci(db, {
        leagueId: p.league_id, kind, amount: Number(payload.amount) || 0,
        targetTeamId: (payload.targetTeamId as string) ?? null,
        pitchThreshold: r.min_pitch_condition > 0 ? r.min_pitch_condition : 30,
      });
      if (komu.length === 0) {
        logger.warn({ module: M }, `dotace ${p.id}: nikdo ji nesplňuje, peníze zůstávají v pokladně`);
        return true;
      }
      await payGrants(db, {
        leagueId: p.league_id, seasonNumber: p.season_number, kind,
        referenceKey: p.id, payments: komu, gameDate,
      });
      return true;
    }

    if (p.kind === "sponsor" && payload.offerId) {
      const { acceptOffer } = await import("./sponsors");
      const out = await acceptOffer(db, {
        leagueId: p.league_id, offerId: String(payload.offerId), seasonNumber: p.season_number, gameDate,
      });
      if (!out.ok) logger.warn({ module: M }, `přijetí sponzora: ${out.reason}`);
      return out.ok;
    }

    if (p.kind === "referee_ban" && payload.refereeId) {
      const { applyRefereeBan } = await import("./referee-bans");
      await applyRefereeBan(db, {
        leagueId: p.league_id, seasonNumber: p.season_number,
        refereeId: String(payload.refereeId), reason: String(payload.reason ?? p.title),
        source: "snem", proposalId: p.id, gameDate,
      });
      return true;
    }

    // Pravidla soutěže (zákaz transferů, stav hřiště, velikost soupisky) platí
    // hned — nejsou to peníze, takže na rollover čekat nemusí. Název sloupce jde
    // výhradně z katalogu PROPOSAL_KINDS, nikdy z požadavku.
    const spec = PROPOSAL_KINDS[p.kind];
    if (spec?.rulesField && !spec.nextSeason && typeof payload.value === "number") {
      const field = spec.rulesField;
      if (!(field in DEFAULT_RULES)) {
        logger.error({ module: M }, `návrh ${p.kind} míří na neznámé pravidlo ${field}`);
        return false;
      }
      const zapis = await db.prepare(
        `UPDATE competition_rules SET ${field} = ? WHERE league_id = ? AND season_number = ?`
      ).bind(payload.value, p.league_id, p.season_number).run();
      // Soutěž, které pro tuhle sezónu ještě nevznikl řádek sazebníku, spolkla
      // změnu beze stopy: UPDATE nenašel co přepsat, ale ani nespadl. Návrh pak
      // svítil jako přijatý a pravidlo dál platilo staré.
      if ((zapis.meta?.changes ?? 0) === 0) {
        logger.error({ module: M }, `soutěž ${p.league_id}: sazebník sezóny ${p.season_number} neexistuje, ${field} se nezapsalo`);
        return false;
      }
      logger.info({ module: M }, `soutěž ${p.league_id}: ${field} = ${payload.value}`);
      return true;
    }
    // Sazebník příští sezóny sem spadne bez zásahu — uplatní ho rollover.
    return true;
  } catch (e) {
    // Efekt nesmí shodit celé zasedání — návrh zůstane přijatý a chyba je v logu
    // i ve výsledku návrhu, aby se klub neřídil rozhodnutím, které neplatí.
    logger.error({ module: M }, `aplikace důsledku návrhu ${p.id} (${p.kind}) selhala`, e);
    return false;
  }
}

async function refundDeposit(db: D1Database, p: OpenProposal, gameDate: string): Promise<void> {
  const refId = `dep-refund-${p.id}`;
  // Kauci vrací pokladna, která ji přijala — u klubu z III. třídy to je pokladna
  // III. třídy, i když návrh visí u grémia přeboru.
  const { ledgerLeagueOf } = await import("./ledger");
  const treasuryLeagueId = (await ledgerLeagueOf(db, `dep-${p.id}`)) ?? p.league_id;
  const out = await recordCompetitionEntry(db, {
    leagueId: treasuryLeagueId, seasonNumber: p.season_number, type: "deposit",
    amount: -p.deposit, description: "Vrácení kauce za přijatý návrh",
    teamId: p.proposed_by_team_id, gameDate, referenceId: refId,
  });
  // Pokladna kauci vrací jen jednou; když už zápis existoval, klub ji taky dostal.
  if (!out.written) return;

  try {
    const { recordTransaction } = await import("../season/finance-processor");
    await recordTransaction(
      db, p.proposed_by_team_id, "competition_deposit", p.deposit,
      "Vrácení kauce za přijatý návrh", gameDate, refId,
    );
  } catch (e) {
    logger.error({ module: M }, `kauce odešla z pokladny, ale klubu ${p.proposed_by_team_id} se nepřipsala (návrh ${p.id})`, e);
  }
}

/** SMS všem lidským klubům — jedna věta o tom, co se na schůzi stalo. */
async function notifyMeeting(
  db: D1Database, leagueId: string, leagueName: string,
  results: Array<Record<string, unknown>>, voters: string[],
): Promise<void> {
  if (voters.length === 0) return;
  // Pokuta za porušené pravidlo ani uvolněná funkce nejsou usnesení — nikdo o nich
  // nehlasoval. Když se počítaly mezi přijaté body, hlásilo zasedání „8 přijato"
  // u programu, kde prošly dva návrhy a zbytek byly pokuty za neposekané hřiště.
  const hlasovane = results.filter((r) => hlasovanyBod(String(r.kind ?? "")));
  const passed = hlasovane.filter((r) => r.status === "passed").length;
  const rejected = hlasovane.filter((r) => r.status === "rejected").length;
  const noQuorum = hlasovane.filter((r) => r.status === "no_quorum").length;
  const pokut = results.filter((r) => r.kind === "compliance" && r.status === "passed").length;

  const parts: string[] = [];
  if (passed) parts.push(`${passed} přijato`);
  if (rejected) parts.push(`${rejected} zamítnuto`);
  if (noQuorum) parts.push(`${noQuorum} neusnášeníschopné`);

  const n = hlasovane.length;
  const bodu = n === 1 ? "bod" : n <= 4 ? "body" : "bodů";
  const pokutaSlovem = pokut === 1 ? "1 pokuta"
    : pokut <= 4 ? `${pokut} pokuty` : `${pokut} pokut`;
  const padla = pokut === 1 ? "padla" : pokut <= 4 ? "padly" : "padlo";
  const uvod = `Zasedání grémia soutěže (${leagueName})`;

  // Když se o ničem nehlasovalo, je pokuta celý program, ne přídavek. Věta
  // „nemělo na programu žádné hlasování. K tomu padla 1 pokuta" nedávala smysl —
  // k čemu k tomu, když nebylo nic.
  const spolecne = n === 0
    ? (pokut === 0
      ? `${uvod} skončilo bez rozhodnutí.`
      : `${uvod} řešilo jen porušení pravidel soutěže, ${padla} ${pokutaSlovem}.`)
    : `${uvod} projednalo ${n} ${bodu}: ${parts.join(", ") || "bez rozhodnutí"}.`
      + (pokut === 0 ? "" : ` K tomu ${padla} ${pokutaSlovem} za porušení pravidel soutěže.`);

  // Co se týká přímo tebe. Bez tohohle dostal nově zvolený prezident tentýž
  // obecný souhrn jako všichni ostatní a o svém zvolení se nedozvěděl.
  const osobni = new Map<string, string[]>();
  const pridej = (teamId: string | null | undefined, veta: string) => {
    if (!teamId) return;
    const l = osobni.get(teamId) ?? [];
    l.push(veta);
    osobni.set(teamId, l);
  };

  for (const r of results) {
    const kind = String(r.kind ?? "");
    const title = String(r.title ?? "");

    if (kind === "election" && r.winnerTeamId) {
      const role = String(r.role ?? "");
      pridej(
        r.winnerTeamId as string,
        `Byl jsi zvolen do funkce ${ROLE_LABEL[role as OfficialRole] ?? "ve vedení soutěže"}.`,
      );
      continue;
    }
    // Uvolněná funkce se týká jen klubu, který zůstal bez trenéra — tomu psát
    // nemá kdo číst, proto sem patří výhradně pokuty.
    if (kind === "compliance") {
      pridej(r.teamId as string, `${title} ${r.resultNote ?? ""}`.trim());
      continue;
    }
    if (kind === "vacated") continue;
    // Návrhy: zajímá to navrhovatele a klub, kterého se bod týká.
    const vysledek = r.status === "passed" ? "prošel"
      : r.status === "rejected" ? "neprošel"
      : r.status === "no_quorum" ? "spadl pod stůl, nesešlo se dost hlasů"
      : null;
    if (!vysledek) continue;
    pridej(r.proposedByTeamId as string, `Tvůj návrh „${title}" ${vysledek}.`);
    if (r.targetTeamId && r.targetTeamId !== r.proposedByTeamId) {
      pridej(r.targetTeamId as string, `Bod „${title}", který se tě týká, ${vysledek}.`);
    }
  }

  // Zvolení nemusí být mezi hlasujícími (klub bez hlasovacího práva kandidovat
  // nemůže, ale pokutovaný nebo odvolaný ano) — sjednotíme příjemce.
  const prijemci = new Set<string>([...voters, ...osobni.keys()]);

  for (const teamId of prijemci) {
    const moje = osobni.get(teamId);
    const body = moje?.length
      ? `${moje.join(" ")} ${spolecne} Zápis najdeš v sekci Grémium.`
      : `${spolecne} Zápis najdeš v sekci Grémium.`;
    await sendSystemSMS(db, teamId, SMS_ROLE, body)
      .catch((e) => logger.warn({ module: M }, `SMS o schůzi pro tým ${teamId}`, e));
  }
}

/**
 * Složí zápis ze zasedání zpět z toho, co je v databázi.
 *
 * Zasedání zapisuje svůj claim na začátku, ale zápis až na konci. Když běh mezi
 * tím umře — na produkci se to stalo 2. 9. 2026 — zůstanou návrhy uzavřené
 * a jejich důsledky platí, jenže zasedání po sobě nenechá ani řádek: žádný
 * program, žádný článek, žádná zpráva klubům. Znovuspuštění to nespraví, protože
 * uzavřené návrhy už nejsou `open` a druhý běh je nenajde.
 *
 * Tahle funkce proto nečte návrhy podle stavu, ale podle `closed_game_date` —
 * tedy přesně ty, které to zasedání rozhodlo. Nic nerozhoduje a nic nemění na
 * výsledcích; jen z nich znovu poskládá program, přepočítá čísla a nechá napsat
 * článek. Volat se smí opakovaně.
 */
export async function rebuildMeeting(
  db: D1Database, leagueId: string, gameDate: string,
  /** Rozeslat klubům i opravenou zprávu? Ve výchozím stavu ne — zasedání už
   *  jednou psalo a druhá zpráva do schránky patří jen tehdy, když ta první
   *  lhala a někdo se tak rozhodl. */
  notify = false,
): Promise<{ items: number; passed: number; newsId: string | null } | null> {
  const meta = await loadLeagueMeta(db, leagueId);
  if (!meta) return null;

  const rows = await db.prepare(
    `SELECT id, kind, title, status, votes_pro, votes_proti, votes_zdrzel,
            result_note, effective_from_season, proposed_by_team_id, target_team_id
       FROM competition_proposals
      WHERE league_id = ? AND closed_game_date = ?
      ORDER BY closed_at ASC`
  ).bind(leagueId, gameDate).all<{
    id: string; kind: string; title: string; status: string;
    votes_pro: number; votes_proti: number; votes_zdrzel: number;
    result_note: string | null; effective_from_season: number | null;
    proposed_by_team_id: string; target_team_id: string | null;
  }>().catch((e) => { logger.warn({ module: M }, `návrhy zasedání ${gameDate}`, e); return { results: [] }; });

  const stats = await voterStats(db, leagueId);
  const results: Array<Record<string, unknown>> = rows.results.map((p) => ({
    id: p.id, kind: p.kind, title: p.title, status: p.status,
    pro: p.votes_pro, proti: p.votes_proti, zdrzel: p.votes_zdrzel,
    quorum: stats.quorumNeeded,
    effectiveFromSeason: p.effective_from_season,
    proposedByTeamId: p.proposed_by_team_id, targetTeamId: p.target_team_id,
    resultNote: p.result_note ?? "",
  }));

  // Volby, které to zasedání rozhodlo. Tajné zůstávají — jen jméno a poznámka.
  const volby = await db.prepare(
    `SELECT e.role, e.result_note, e.winner_team_id, t.name AS team_name
       FROM competition_elections e
       LEFT JOIN teams t ON t.id = e.winner_team_id
      WHERE e.league_id = ? AND e.closed_game_date = ?`
  ).bind(leagueId, gameDate).all<{
    role: string; result_note: string | null; winner_team_id: string | null; team_name: string | null;
  }>().catch((e) => { logger.warn({ module: M }, `volby zasedání ${gameDate}`, e); return { results: [] }; });

  for (const v of volby.results) {
    results.push({
      kind: "election",
      title: `Volba: ${ROLE_LABEL[v.role as OfficialRole] ?? v.role}`,
      status: v.winner_team_id ? "passed" : "no_quorum",
      resultNote: v.result_note ?? "",
      winnerTeamId: v.winner_team_id,
      zvolen: v.team_name, roleLabel: ROLE_LABEL[v.role as OfficialRole] ?? v.role, role: v.role,
    });
  }

  // Pokuty za porušená pravidla — ty zasedání udělilo strojově, ne hlasováním.
  const pokuty = await db.prepare(
    `SELECT s.amount, s.reason, s.evidence, s.team_id, t.name AS team_name
       FROM competition_sanctions s JOIN teams t ON t.id = s.team_id
      WHERE s.league_id = ? AND s.game_date = ? AND s.issued_by = 'rule'`
  ).bind(leagueId, gameDate).all<{
    amount: number; reason: string; evidence: string | null; team_id: string; team_name: string;
  }>().catch((e) => { logger.warn({ module: M }, `pokuty zasedání ${gameDate}`, e); return { results: [] }; });

  for (const h of pokuty.results) {
    results.push({
      kind: "compliance",
      title: `${h.reason} ${h.team_name}`,
      status: "passed",
      resultNote: `${h.evidence ?? ""} Pokuta ${h.amount.toLocaleString("cs")} Kč.`.trim(),
      teamId: h.team_id,
    });
  }

  if (results.length === 0) return null;

  const passedCount = results.filter(
    (r) => hlasovanyBod(String(r.kind ?? "")) && r.status === "passed",
  ).length;
  const balance = await recomputeBalance(db, leagueId, gameDate);
  const attendance = {
    voters: stats.voters.length, active: stats.active.length, quorum: stats.quorumNeeded,
  };

  const ucastniku = await db.prepare(
    `SELECT COUNT(DISTINCT b.team_id) AS n
       FROM competition_ballots b
       JOIN competition_proposals p ON p.id = b.proposal_id
      WHERE p.league_id = ? AND p.closed_game_date = ?`
  ).bind(leagueId, gameDate).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, `účast na zasedání ${leagueId}`, e); return null; });

  await db.prepare(
    `INSERT INTO competition_meetings (id, league_id, season_number, game_date,
        proposals_closed, proposals_passed, attendance, balance_after, summary)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(league_id, game_date) DO UPDATE SET
       proposals_closed = excluded.proposals_closed,
       proposals_passed = excluded.proposals_passed,
       attendance = excluded.attendance,
       balance_after = excluded.balance_after,
       summary = excluded.summary`
  ).bind(
    crypto.randomUUID(), leagueId, meta.season_number, gameDate,
    results.length, passedCount, JSON.stringify(attendance), balance, JSON.stringify(results),
  ).run();

  // Starý článek (typicky ten zavádějící z neúplného běhu) nahradíme novým.
  const stary = await db.prepare(
    "SELECT news_id FROM competition_meetings WHERE league_id = ? AND game_date = ?"
  ).bind(leagueId, gameDate).first<{ news_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "starý článek zasedání", e); return null; });
  if (stary?.news_id) {
    await db.prepare("DELETE FROM news WHERE id = ?").bind(stary.news_id).run()
      .catch((e) => logger.warn({ module: M }, "smazání neúplného článku", e));
  }

  let newsId: string | null = null;
  try {
    const { publikujZapis, nactiProtiHlasy, mluvci } = await import("./minutes");
    const decisions = await deskDecisions(db, leagueId, meta.season_number, gameDate);
    newsId = await publikujZapis(db, {
      leagueId, leagueName: meta.name, seasonNumber: meta.season_number, gameDate,
      items: results as unknown as Array<{ title: string; status: string }>,
      attendance, hlasovalo: ucastniku?.n ?? 0, balance,
      protiHlasy: await nactiProtiHlasy(db, leagueId, gameDate),
      prezident: await mluvci(db, leagueId, meta.season_number),
      decisions: decisions.map((d) => d.text),
    });
    await db.prepare("UPDATE competition_meetings SET news_id = ? WHERE league_id = ? AND game_date = ?")
      .bind(newsId, leagueId, gameDate).run();
    if (newsId) await markCasesPublished(db, decisions, gameDate);
  } catch (e) {
    logger.warn({ module: M }, `článek k dopsanému zasedání ${leagueId}`, e);
  }

  if (notify) await notifyMeeting(db, leagueId, meta.name, results, stats.voters);
  logger.info({ module: M }, `soutěž ${leagueId}: zasedání ${gameDate} dopsáno ${results.length} bodů`);

  return { items: results.length, passed: passedCount, newsId };
}

export { PROPOSAL_KINDS };
