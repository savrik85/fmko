/**
 * Disciplinární řízení soutěže.
 *
 * Návrh na pokutu jde podat jen na skutek, který se dá v datech DOLOŽIT. Bez toho
 * by se sedm klubů domluvilo a jeden cíl praly celou sezónu — a nikdo by nepoznal,
 * jestli se něco stalo, nebo se jen někdo nudil. Důkaz vidí všichni při hlasování.
 *
 * Jediná výjimka je volná položka „nesportovní chování": nemá důkaz, a proto má
 * tvrdší podmínky — dvoutřetinovou většinu, a kdo ji podá neúspěšně, přijde
 * o kauci. Jde podat opakovaně (každý incident je jiný), strop dvou pokut za
 * sezónu ale platí i pro ni.
 */

import { isTeamInWaitingLeague, WAITING_TEAM_ERROR } from "../league/waiting-league";
import { logger } from "../lib/logger";
import { QUALIFIED_MAJORITY, SIMPLE_MAJORITY } from "./defaults";
import { ledgerLeagueOf, recordCompetitionEntry } from "./ledger";
import { governingLeagueId, treasuryLeagueForTeam } from "./rules";

const M = "competition-discipline";

/** Kolik pokut smí jeden klub schytat za sezónu, než ho soutěž nechá být. */
export const MAX_FINES_PER_TEAM = 2;
/** Do kolika zasedání se dá proti pokutě odvolat. */
export const APPEAL_WINDOW_MEETINGS = 2;
/** Strop pokuty, kterou předseda disciplinární rady uloží sám. */
export const CHAIR_FINE_LIMIT = 3_000;
/** Kolikrát za sezónu to smí udělat. */
export const CHAIR_FINE_COUNT = 4;
/** Nad tímhle heatem je vztah tak vyhrocený, že předseda musí na hlasování. */
export const CHAIR_HEAT_LIMIT = 60;

/** Od kolika zápisů o výtržnostech je to pro soutěž recidiva, ne smůla. */
export const FAN_INCIDENT_THRESHOLD = 3;

export const FINE_MIN = 1_000;
export const FINE_MAX = 15_000;

export interface Offence {
  kind: string;
  label: string;
  /** Co přesně se dokládá — jde do karty návrhu, aby to viděli všichni. */
  evidenceLabel: string;
  majority: number;
  /** Bez důkazu = tvrdší podmínky. */
  freeText?: boolean;
  /**
   * Jen jedna platná pokuta za sezónu na klub. Nesportovní chování to NEMÁ: je to
   * sběrná kolonka pro různé incidenty z různých zápasů a jeden vyřízený skutek
   * nesmí krýt všechny další. Brzdí ho dvoutřetinová většina, kauce, jeden návrh
   * na programu a strop dvou pokut za sezónu.
   */
  oncePerSeason?: boolean;
}

export const OFFENCES: Record<string, Offence> = {
  pitch: {
    kind: "pitch",
    label: "Neudržované hřiště",
    evidenceLabel: "stav trávníku pod 30",
    majority: QUALIFIED_MAJORITY,
  },
  cards: {
    kind: "cards",
    label: "Hrubá nedisciplinovanost",
    evidenceLabel: "tři a více červených karet za sezónu",
    majority: QUALIFIED_MAJORITY,
  },
  transfer: {
    kind: "transfer",
    label: "Podezřelý přestup",
    evidenceLabel: "přestup mezi kluby stejného majitele",
    majority: QUALIFIED_MAJORITY,
  },
  referee_abuse: {
    kind: "referee_abuse",
    label: "Opakované napadání rozhodčích",
    evidenceLabel: "dvakrát a víckrát kritika sudího v pozápasovém rozhovoru",
    majority: QUALIFIED_MAJORITY,
  },
  bet_manipulation: {
    kind: "bet_manipulation",
    label: "Manipulace se sázkami",
    // Strojová detekce domluvy nefunguje a falešné obvinění je horší než
    // přehlédnutý obchod. Navrhovatel doloží sám z knihy sázek.
    evidenceLabel: "bez strojového důkazu, navrhovatel doloží sám",
    majority: QUALIFIED_MAJORITY,
    freeText: true,
    // Do stropu dvou pokut se nepočítá, takže jinou brzdu proti opakovanému
    // obviňování nemá.
    oncePerSeason: true,
  },
  fan_violence: {
    kind: "fan_violence",
    label: "Opakované výtržnosti fanoušků",
    evidenceLabel: "tři a více zápisů o výtržnostech za sezónu",
    majority: QUALIFIED_MAJORITY,
  },
  // Rvačka je jiná liga než pokřiky: je u ní vždycky druhý klub a postihuje se
  // i ten, kdo si ji přivezl na výjezd. Proto vlastní skutek, ne jen další
  // zápis do „výtržností" — soutěž o ní má hlasovat zvlášť.
  fan_fight: {
    kind: "fan_fight",
    label: "Rvačka fanoušků",
    evidenceLabel: "aspoň jedna rvačka jejich kotle v sezóně",
    majority: QUALIFIED_MAJORITY,
  },
  other: {
    kind: "other",
    label: "Nesportovní chování",
    evidenceLabel: "bez důkazu, rozhodne zasedání",
    majority: QUALIFIED_MAJORITY,
    freeText: true,
  },
};

/**
 * Výchozí hranice „neudržovaného hřiště", když si soutěž vlastní neodhlasovala.
 * Odpovídá hodnotě, která tu byla natvrdo před zavedením pravidla min_pitch_condition.
 */
export const DEFAULT_PITCH_THRESHOLD = 30;

/** Popisek důkazu u neudržovaného hřiště s hranicí, kterou si soutěž odhlasovala. */
export function pitchEvidenceLabel(threshold: number): string {
  return `stav trávníku pod ${threshold}`;
}

/** Meze, podle kterých se sbírají důkazy — obojí si soutěž odhlasovala. */
export interface EvidenceLimits {
  /** Hranice stavu hřiště. Odhlasované `min_pitch_condition` má přednost. */
  pitchThreshold: number;
  /** Platí v soutěži zákaz obchodů mezi kluby stejného majitele? */
  ownerTransfersBanned: boolean;
  /**
   * Herní den začátku sezóny (`YYYY-MM-DD`) — okno pro důkazy, které se počítají
   * „za sezónu". Jen den, bez času: výtržnost zapsaná k samotnému dni by jinak podle
   * hodiny v řetězci vypadla. Prázdné = bez omezení (starší data, kde se začátek
   * nedohledá).
   */
  seasonStart?: string;
}

export const DEFAULT_EVIDENCE_LIMITS: EvidenceLimits = {
  pitchThreshold: DEFAULT_PITCH_THRESHOLD,
  ownerTransfersBanned: false,
  seasonStart: "",
};

/**
 * Meze platné pro danou soutěž.
 *
 * Bez tohohle měla disciplinárka vlastní pevnou třicítku, zatímco automatika
 * porušení pravidel (compliance.ts) i dotace na hřiště braly odhlasovanou hodnotu —
 * liga s minimem 50 tak viděla porušení, které se nedalo doložit jako skutek.
 */
export async function evidenceLimitsFor(
  db: D1Database, leagueId: string, seasonNumber: number,
): Promise<EvidenceLimits> {
  try {
    const { resolveRules } = await import("./rules");
    const r = await resolveRules(db, leagueId, seasonNumber);
    // Začátek sezóny jako jinde ve hře (vývoj hráčů, počasí): `teams.season_start`
    // zapisuje rollover a patří k němu i předsezóna, kdy se přestupuje. Liga, která
    // rolloverem ještě neprošla, ho nemá, a tam platí první kolo sezóny z kalendáře.
    //
    // Dřív se tu četl `MIN(match_date)`, jenže kalendář drží `scheduled_at`. Dotaz
    // pokaždé spadl do catch, začátek vyšel prázdný a „za sezónu" znamenalo celou
    // historii klubu.
    const zacatek = await db.prepare(
      `SELECT COALESCE(
         (SELECT MAX(season_start) FROM teams WHERE league_id = ?),
         (SELECT MIN(scheduled_at) FROM season_calendar WHERE league_id = ? AND season_number = ?)
       ) AS d`,
    ).bind(leagueId, leagueId, seasonNumber).first<{ d: string | null }>()
      .catch((e) => { logger.warn({ module: M }, "zacatek sezony pro dukazy", e); return null; });
    return {
      pitchThreshold: r.min_pitch_condition > 0 ? r.min_pitch_condition : DEFAULT_PITCH_THRESHOLD,
      ownerTransfersBanned: r.ban_own_owner_transfers > 0,
      seasonStart: zacatek?.d ? zacatek.d.slice(0, 10) : "",
    };
  } catch (e) {
    logger.warn({ module: M }, "nacteni mezi pro dukazy", e);
    return { ...DEFAULT_EVIDENCE_LIMITS };
  }
}
const RED_CARD_THRESHOLD = 3;
const CRITICISM_THRESHOLD = 2;

export interface EvidenceItem {
  kind: string;
  label: string;
  /** Konkrétní doložení, které uvidí hlasující. */
  detail: string;
}

/**
 * Co se dá klubu právě teď doložit. Vrací jen skutky, které opravdu nastaly —
 * formulář z toho udělá seznam a nic jiného nabídnout nemůže.
 */
export async function collectEvidence(
  db: D1Database, teamId: string,
  /** Meze platné v té soutěži — viz evidenceLimitsFor. */
  limits: EvidenceLimits = DEFAULT_EVIDENCE_LIMITS,
): Promise<EvidenceItem[]> {
  const { pitchThreshold, ownerTransfersBanned } = limits;
  const out: EvidenceItem[] = [];
  // Okno „za sezónu" pro všechno kromě hřiště (to je stav, ne skutek). Prázdné okno
  // pustí všechno: `'' <= cokoli`.
  const seasonFrom = limits.seasonStart ?? "";

  const pitch = await db.prepare("SELECT pitch_condition FROM stadiums WHERE team_id = ?")
    .bind(teamId).first<{ pitch_condition: number }>()
    .catch((e) => { logger.warn({ module: M }, "stav hřiště", e); return null; });
  if (pitch && pitch.pitch_condition < pitchThreshold) {
    out.push({
      kind: "pitch", label: OFFENCES.pitch.label,
      detail: `Stav trávníku ${pitch.pitch_condition} ze 100, pod hranicí ${pitchThreshold}.`,
    });
  }

  // Jednotlivou výtržnost řeší automatická pokuta rovnou po zápase. Sem patří
  // až recidiva — tam už soutěž může chtít něco tvrdšího než sazebník.
  //
  // POZOR na okno: popisek slibuje „za sezónu" a dřív se počítala celá historie,
  // takže klub, který jednou v minulosti něco měl, byl žalovatelný navždy.
  // `fan_incidents` číslo sezóny nenese, ale nese herní datum — okno se proto
  // bere od začátku aktuální sezóny.
  const bordel = await db.prepare(
    `SELECT
       COUNT(*) AS n,
       SUM(CASE WHEN kind = 'bitka_kotle' THEN 1 ELSE 0 END) AS rvacky
     FROM fan_incidents WHERE team_id = ? AND COALESCE(game_date, '') >= ?`
  ).bind(teamId, seasonFrom).first<{ n: number; rvacky: number }>()
    .catch((e) => { logger.warn({ module: M }, "výtržnosti fanoušků", e); return null; });
  if (bordel && bordel.n >= FAN_INCIDENT_THRESHOLD) {
    out.push({
      kind: "fan_violence", label: OFFENCES.fan_violence.label,
      detail: `${bordel.n} ${bordel.n < 5 ? "zápisy" : "zápisů"} o výtržnostech za tuhle sezónu.`,
    });
  }
  // Rvačka stačí jedna. Je u ní vždycky druhý klub a zápas se kvůli ní přerušuje.
  if (bordel && (bordel.rvacky ?? 0) >= 1) {
    out.push({
      kind: "fan_fight", label: OFFENCES.fan_fight.label,
      detail: bordel.rvacky === 1
        ? "Jejich kotel se v téhle sezóně pral s fanoušky soupeře."
        : `${bordel.rvacky} rvačky jejich kotle v téhle sezóně.`,
    });
  }

  // Červené karty téhle sezóny ze zápasů, které řídil rozhodčí: liga, pohár a turnaj.
  // Dřív se sčítala bilance klubu u rozhodčích (`referee_team_relations`), jenže ta se
  // přes sezóny nenuluje, takže klub s jednou červenou za rok byl po třech letech
  // „hrubě nedisciplinovaný" navždy. Termín zápasu je herní datum: kolo z kalendáře,
  // pohárový nebo turnajový zápas ze své tabulky. Přátelák rozhodčího nemá.
  const reds = await db.prepare(
    `SELECT COALESCE(SUM(mps.red_cards), 0) AS n
       FROM match_player_stats mps
       LEFT JOIN matches m ON m.id = mps.match_id
       LEFT JOIN season_calendar sc ON sc.id = m.calendar_id
       LEFT JOIN cup_matches cm ON cm.id = mps.match_id
       LEFT JOIN tournament_matches tm ON tm.id = mps.match_id
      WHERE mps.team_id = ? AND mps.red_cards > 0
        AND COALESCE(sc.scheduled_at, cm.scheduled_at, tm.scheduled_at) >= ?`
  ).bind(teamId, seasonFrom).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "červené karty", e); return null; });
  if (reds && reds.n >= RED_CARD_THRESHOLD) {
    out.push({
      kind: "cards", label: OFFENCES.cards.label,
      detail: `${reds.n} ${reds.n < 5 ? "červené karty" : "červených karet"} v sezóně.`,
    });
  }

  // Přestup mezi kluby stejného majitele. Skutek to je jen tehdy, když si soutěž
  // ten zákaz odhlasovala — do té doby je převod mezi vlastními kluby dovolený
  // a stavět na něm obvinění by znamenalo trestat za pravidlo, které neplatí.
  // Dřív se sem obchody dostávaly vždycky, takže přepínač v sazebníku nic neměnil.
  //
  // Jen obchody téhle sezóny: dřív se počítala celá historie a obchod z první sezóny
  // šel klubu vytknout donekonečna. Nabídka nese reálný čas uzavření, ne herní. Rollover
  // ale herní hodiny nuluje, takže `season_start` je zároveň reálný den rolloveru
  // a obchod z minulé sezóny je vždycky před ním.
  const suspicious = ownerTransfersBanned ? await db.prepare(
    `SELECT COUNT(*) AS n FROM transfer_offers o
       JOIN teams f ON f.id = o.from_team_id
       JOIN teams t ON t.id = o.to_team_id
      WHERE o.status = 'accepted' AND f.user_id = t.user_id AND f.user_id != 'ai'
        AND (o.from_team_id = ? OR o.to_team_id = ?)
        AND COALESCE(o.resolved_at, o.created_at) >= ?`
  ).bind(teamId, teamId, seasonFrom).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "podezřelé přestupy", e); return null; })
    : null;
  if (suspicious && suspicious.n > 0) {
    out.push({
      kind: "transfer", label: OFFENCES.transfer.label,
      detail: `${suspicious.n}× obchod s klubem stejného majitele.`,
    });
  }

  // Pozápasový rozhovor patří ke kolu (`match_calendar_id`), takže sezónu nese jeho
  // termín. Dřív se počítaly rozhovory ze všech sezón.
  const criticism = await db.prepare(
    `SELECT COUNT(*) AS n FROM coach_interviews ci
       LEFT JOIN season_calendar sc ON sc.id = ci.match_calendar_id
      WHERE ci.team_id = ? AND ci.kind = 'post_match' AND ci.analysis IS NOT NULL
        AND json_extract(ci.analysis, '$.rozhodci.postoj') = 'kritika'
        AND COALESCE(sc.scheduled_at, ci.created_at) >= ?`
  ).bind(teamId, seasonFrom).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "kritika rozhodčích", e); return null; });
  if (criticism && criticism.n >= CRITICISM_THRESHOLD) {
    out.push({
      kind: "referee_abuse", label: OFFENCES.referee_abuse.label,
      detail: `${criticism.n}× kritika sudího v pozápasovém rozhovoru.`,
    });
  }

  return out;
}

export interface FineCheck { ok: boolean; reason?: string }

/**
 * Smí se na tenhle klub podat návrh na pokutu?
 *
 * Strop dvou pokut za sezónu je brzda proti tomu, aby se soutěž sesypala na jeden
 * terč. Kdo už dvě má, je pro tuhle sezónu vyřízený — ať udělal cokoliv.
 */
export async function canFine(
  db: D1Database, leagueId: string, targetTeamId: string, seasonNumber: number, kind: string,
): Promise<FineCheck> {
  const offence = OFFENCES[kind];
  if (!offence) return { ok: false, reason: "Neznámý skutek." };
  // Zavřená čekající liga nehraje a její trenéři se nemůžou bránit ani nic napravit.
  if (await isTeamInWaitingLeague(db, targetTeamId)) return { ok: false, reason: WAITING_TEAM_ERROR };
  // Sankce i návrhy vede grémium okresu u řídící soutěže — strop pokut platí
  // za celý okres, ne zvlášť za přebor a III. třídu.
  leagueId = await governingLeagueId(db, leagueId);

  // Pokuty z kontroly pravidel se do stropu nepočítají — jinak by stačilo dvakrát
  // porušit pravidlo a klub by byl na zbytek sezóny nedotknutelný pro hlasování.
  //
  // Manipulace se sázkami je ze stropu vyjmutá ze stejného důvodu: klub, který
  // dostal dvě pokuty za neposekaný trávník, nesmí být nedotknutelný pro
  // obvinění z domluvy. Je to jiná váha provinění.
  if (kind !== "bet_manipulation") {
    const issued = await db.prepare(
      `SELECT COUNT(*) AS n FROM competition_sanctions
        WHERE league_id = ? AND team_id = ? AND season_number = ?
          AND status IN ('issued','appealed','paid') AND issued_by IN ('vote','chair')
          AND kind <> 'bet_manipulation'`
    ).bind(leagueId, targetTeamId, seasonNumber).first<{ n: number }>()
      .catch((e) => { logger.warn({ module: M }, "počet pokut klubu", e); return null; });
    if ((issued?.n ?? 0) >= MAX_FINES_PER_TEAM) {
      return { ok: false, reason: `Tenhle klub už letos dostal ${MAX_FINES_PER_TEAM} pokuty. Víc jich soutěž v jedné sezóně neuloží.` };
    }
  }

  const pending = await db.prepare(
    `SELECT COUNT(*) AS n FROM competition_proposals
      WHERE league_id = ? AND target_team_id = ? AND status = 'open' AND kind LIKE 'sanction%'`
  ).bind(leagueId, targetTeamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "otevřené návrhy na pokutu", e); return null; });
  if ((pending?.n ?? 0) > 0) {
    return { ok: false, reason: "Na tenhle klub už jeden návrh na pokutu na programu je." };
  }

  if (offence.oncePerSeason) {
    // Zrušená pokuta (vyhrané odvolání) se nepočítá — jinak by klub, kterému
    // soutěž křivdila, byl za odměnu na zbytek sezóny nedotknutelný.
    const used = await db.prepare(
      `SELECT COUNT(*) AS n FROM competition_sanctions
        WHERE league_id = ? AND team_id = ? AND season_number = ? AND kind = ?
          AND status IN ('issued','appealed','paid')`
    ).bind(leagueId, targetTeamId, seasonNumber, kind).first<{ n: number }>()
      .catch((e) => { logger.warn({ module: M }, `volné pokuty (${kind})`, e); return null; });
    if ((used?.n ?? 0) > 0) {
      return { ok: false, reason: `${offence.label} se dá tomuhle klubu vytknout jen jednou za sezónu.` };
    }
  }

  return { ok: true };
}

export interface IssueSanctionOpts {
  leagueId: string;
  seasonNumber: number;
  teamId: string;
  amount: number;
  kind: string;
  reason: string;
  evidence: string | null;
  issuedBy: "vote" | "chair" | "rule";
  issuedByTeamId: string | null;
  proposalId: string | null;
  gameDate: string;
  /**
   * Stabilní klíč pro pokuty, které padají samy (kontrola pravidel). Bez něj by
   * opakovaný běh téhož zasedání udělil pokutu podruhé.
   */
  referenceId?: string | null;
}

/**
 * Uloží pokutu: záznam, stržení klubu, příjem pokladny a SMS.
 *
 * Peníze se strhnou i při záporném rozpočtu — pokuta není nákup a nezaplatit ji nejde.
 * Idempotence drží na id sankce, které je zároveň reference_id obou zápisů.
 */
export async function issueSanction(db: D1Database, opts: IssueSanctionOpts): Promise<string | null> {
  const id = crypto.randomUUID();
  const amount = Math.max(0, Math.round(opts.amount));
  if (amount <= 0) return null;

  // `opts.leagueId` může být soutěž zápasu (výtržnost v III. třídě) i grémium.
  // Sankce patří grémiu okresu (odvolání, strop pokut, vývěska), peníze pokladně
  // soutěže, ve které potrestaný klub hraje.
  const governingId = await governingLeagueId(db, opts.leagueId);
  const treasuryLeagueId = await treasuryLeagueForTeam(db, opts.teamId, opts.leagueId);

  const res = await db.prepare(
    `INSERT OR IGNORE INTO competition_sanctions
      (id, league_id, season_number, team_id, kind, amount, reason, evidence,
       issued_by, issued_by_team_id, proposal_id, appeal_deadline_gd, game_date, reference_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    id, governingId, opts.seasonNumber, opts.teamId, opts.kind, amount,
    opts.reason, opts.evidence, opts.issuedBy, opts.issuedByTeamId,
    opts.proposalId, null, opts.gameDate, opts.referenceId ?? null,
  ).run().catch((e) => { logger.error({ module: M }, "zápis sankce", e); return null; });
  if (!res) return null;
  // Klíč už v tabulce byl — tuhle pokutu někdo udělil dřív a peníze se hnuly s ní.
  if ((res.meta?.changes ?? 0) === 0) return null;

  // Pokutu dorostu platí mateřský klub: U21 má vlastní řádek v teams, ale jeho
  // rozpočet manažer nikde nevidí. Sankce sama zůstává vedená na tým, který ji dostal.
  const { recordTransaction, clubAccountOf, YOUTH_LABEL } = await import("../season/finance-processor");
  const account = await clubAccountOf(db, opts.teamId);
  await recordTransaction(
    db, account.payerId, "disciplinary_fine", -amount,
    `Pokuta disciplinární rady${account.isYouth ? ` (${YOUTH_LABEL})` : ""}: ${opts.reason}`, opts.gameDate, `sanc-${id}`,
  ).catch((e) => logger.error({ module: M }, `stržení pokuty klubu ${account.payerId}`, e));

  await recordCompetitionEntry(db, {
    leagueId: treasuryLeagueId, seasonNumber: opts.seasonNumber, type: "sanction",
    amount, description: `Pokuta: ${opts.reason}`, teamId: opts.teamId,
    gameDate: opts.gameDate, referenceId: `sanc-${id}`,
  });

  try {
    const { sendSystemSMS } = await import("../messaging/system-sms");
    await sendSystemSMS(db, opts.teamId, "Disciplinární rada",
      `Byla vám uložena pokuta ${amount.toLocaleString("cs")} Kč: ${opts.reason}. `
      + `Proti rozhodnutí se můžeš odvolat na nejbližším zasedání grémia.`);
  } catch (e) {
    logger.warn({ module: M }, "SMS o pokutě", e);
  }

  await afterSanction(db, governingId, opts.teamId, opts.seasonNumber);
  return id;
}

/**
 * Následky pro potrestaný klub. Kdo schytá druhou pokutu v sezóně, má u rozhodčích
 * kredit — soutěž ho zjevně pere a sudí to vidí taky.
 */
async function afterSanction(
  db: D1Database, leagueId: string, teamId: string, seasonNumber: number,
): Promise<void> {
  // Počítají se JEN pokuty, které soutěž vyslovila sama (hlasování nebo předseda).
  // Automatické pokuty (`issued_by = 'rule'`) sem nepatří — do stropu se nepočítají
  // taky (viz canFine) a klub s opakovanými výtržnostmi by jinak měl brzy všechny
  // sudí okresu na sentimentu +100, což je pravý opak zaslouženého trestu.
  const count = await db.prepare(
    `SELECT COUNT(*) AS n FROM competition_sanctions
      WHERE league_id = ? AND team_id = ? AND season_number = ?
        AND issued_by IN ('vote','chair')`
  ).bind(leagueId, teamId, seasonNumber).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "počet pokut pro kredit u sudích", e); return null; });
  if ((count?.n ?? 0) < MAX_FINES_PER_TEAM) return;

  await db.prepare(
    `UPDATE referee_team_relations
        SET sentiment = MIN(100, sentiment + 10),
            duvod = 'Kluky z okresu zjevně perou, budu shovívavější.'
      WHERE team_id = ?`
  ).bind(teamId).run()
    .catch((e) => logger.warn({ module: M }, "sentiment rozhodčích po druhé pokutě", e));
}

/**
 * Text bodu programu pro odvolání. Nadpis říká, o čem se hlasuje: hlas PRO pokutu ruší.
 * Dřívější „Odvolání proti pokutě 1 500 Kč" s tlačítky Pro a Proti šlo číst obráceně
 * („jsem proti pokutě") a dva kluby tak hlasovaly proti vlastnímu odvolání.
 */
export function appealProposalText(amount: number, reason: string): { title: string; body: string } {
  return {
    title: `Odvolání: zrušit pokutu ${amount.toLocaleString("cs")} Kč?`,
    body: `Klub se odvolává a žádá zrušení pokuty. Hlas pro pokutu zruší a peníze vrátí, hlas proti ji ponechá. Důvod pokuty: ${reason}`,
  };
}

/**
 * Vrátí pokutu při úspěšném odvolání. Peníze putují z pokladny zpátky klubu.
 * `reason` = pokuta se vrací z jiného důvodu než po odvolání (text do pokladny, účtu i SMS).
 */
export async function refundSanction(
  db: D1Database, sanctionId: string, gameDate: string, reason?: string,
): Promise<boolean> {
  const s = await db.prepare(
    "SELECT * FROM competition_sanctions WHERE id = ? AND status IN ('issued','appealed')"
  ).bind(sanctionId).first<{
    id: string; league_id: string; season_number: number; team_id: string; amount: number; reason: string;
  }>().catch((e) => { logger.warn({ module: M }, "načtení sankce", e); return null; });
  if (!s) return false;

  const locked = await db.prepare(
    "UPDATE competition_sanctions SET status = 'overturned' WHERE id = ? AND status IN ('issued','appealed')"
  ).bind(sanctionId).run()
    .catch((e) => { logger.warn({ module: M }, "zrušení sankce", e); return null; });
  if (!locked || (locked.meta?.changes ?? 0) === 0) return false;

  // Vrací pokladna, do které pokuta přitekla — sankce sama visí u grémia okresu.
  const treasuryLeagueId = (await ledgerLeagueOf(db, `sanc-${s.id}`)) ?? s.league_id;
  const entry = await recordCompetitionEntry(db, {
    leagueId: treasuryLeagueId, seasonNumber: s.season_number, type: "sanction",
    amount: -s.amount, description: reason ? `Vrácení pokuty, ${reason}: ${s.reason}` : `Vrácení pokuty po odvolání: ${s.reason}`,
    teamId: s.team_id, gameDate, referenceId: `sanc-refund-${s.id}`,
  });
  if (!entry.written) return true;   // už vráceno dřív

  // Peníze se vrací tomu, kdo pokutu zaplatil. U dorostu je to mateřský klub,
  // u pokut z doby před přesunem ještě účet dorostu.
  const paidBy = await db.prepare(
    "SELECT team_id FROM transactions WHERE reference_id = ? AND type = 'disciplinary_fine' AND amount < 0 LIMIT 1"
  ).bind(`sanc-${s.id}`).first<{ team_id: string }>()
    .catch((e) => { logger.warn({ module: M }, `plátce pokuty ${s.id}`, e); return null; });
  const refundTo = paidBy?.team_id ?? s.team_id;

  const { recordTransaction } = await import("../season/finance-processor");
  await recordTransaction(
    db, refundTo, "disciplinary_fine", s.amount,
    reason ? `Vrácení pokuty, ${reason}` : "Vrácení pokuty po úspěšném odvolání", gameDate, `sanc-refund-${s.id}`,
  ).catch((e) => logger.error({ module: M }, `vrácení pokuty klubu ${refundTo}`, e));

  try {
    const { sendSystemSMS } = await import("../messaging/system-sms");
    await sendSystemSMS(db, s.team_id, "Disciplinární rada",
      reason
        ? `Pokuta ${s.amount.toLocaleString("cs")} Kč vám byla vrácena, ${reason}.`
        : `Odvolání vyhověno, pokuta ${s.amount.toLocaleString("cs")} Kč vám byla vrácena.`);
  } catch (e) {
    logger.warn({ module: M }, "SMS o vrácení pokuty", e);
  }
  return true;
}

/**
 * Smí předseda disciplinární rady uložit pokutu sám?
 *
 * Nesmí trestat vlastní klub ani klub, se kterým má vyhrocený vztah — bez toho
 * je z funkce jen zbraň proti rivalovi.
 */
export async function canChairFine(
  db: D1Database, leagueId: string, chairTeamId: string, targetTeamId: string,
  seasonNumber: number, amount: number, asPresident = false,
): Promise<FineCheck> {
  if (chairTeamId === targetTeamId) {
    return { ok: false, reason: "Vlastní klub potrestat nemůžeš. Podej návrh a nech rozhodnout zasedání." };
  }
  if (amount > CHAIR_FINE_LIMIT) {
    return { ok: false, reason: `Sám můžeš uložit nejvýš ${CHAIR_FINE_LIMIT.toLocaleString("cs")} Kč. Vyšší pokuta patří na zasedání.` };
  }

  // Prezident, který zastupuje neobsazenou disciplinárku, čerpá vlastní počítadlo.
  const role = asPresident ? "predseda" : "disciplinarni";
  leagueId = await governingLeagueId(db, leagueId);
  const used = await db.prepare(
    `SELECT used_fines FROM competition_officials
      WHERE league_id = ? AND role = ? AND team_id = ? AND season_number = ? AND status = 'active'`
  ).bind(leagueId, role, chairTeamId, seasonNumber).first<{ used_fines: number }>()
    .catch((e) => { logger.warn({ module: M }, "čerpání pravomoci", e); return null; });
  if (!used) return { ok: false, reason: "Tuhle pravomoc má jen předseda disciplinární rady." };
  if (used.used_fines >= CHAIR_FINE_COUNT) {
    return { ok: false, reason: `Letos jsi tuhle pravomoc vyčerpal (${CHAIR_FINE_COUNT}×). Dál už jen přes zasedání.` };
  }

  // Vyhrocený vztah = konflikt zájmů. Existující systém vztahů manažerů to ví.
  const heat = await db.prepare(
    `SELECT heat FROM manager_relations
      WHERE (team_a_id = ? AND team_b_id = ?) OR (team_a_id = ? AND team_b_id = ?)`
  ).bind(chairTeamId, targetTeamId, targetTeamId, chairTeamId).first<{ heat: number }>()
    .catch((e) => { logger.warn({ module: M }, "vztah předsedy k cíli", e); return null; });
  if ((heat?.heat ?? 0) >= CHAIR_HEAT_LIMIT) {
    return { ok: false, reason: "S tímhle klubem máš příliš vyhrocený vztah. Návrh musí projít zasedáním." };
  }

  return { ok: true };
}

export { SIMPLE_MAJORITY };
