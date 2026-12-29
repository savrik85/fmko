/**
 * Grémium soutěže — pokladna, návrhy, hlasování, volby a zápisy ze zasedání.
 *
 * Hlasování je během otevřené schůze SKRYTÉ: klient se dozví jen kolik klubů už
 * hlasovalo, ne poměr ani jména. Po uzavření se zápis odkryje jmenovitě. Kdyby byl
 * poměr vidět průběžně, poslední hlasující rozhoduje s plnou informací a ostatní
 * jen dorovnávají vítěze.
 */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { WAITING_TEAMS_SQL } from "../league/waiting-league";
import { logger } from "../lib/logger";
import { requireAdmin, requireTeamOwnership } from "../auth/middleware";
import { getSession, getTokenFromRequest } from "../auth/session";
import { CASE_RULES } from "../competition/case-rules";
import { CASE_REASON_MAX, CASE_REASON_MIN, casesForNews, countCasesFor, decideCase, listCases } from "../competition/cases";
import {
  DEFAULT_RULES, MIN_HUMAN_CLUBS, PROPOSAL_DEPOSIT, PROPOSAL_KINDS,
  ROLE_LABEL, ROLE_LABEL_AKUZATIV, ROLE_SCOPE,
  type CompetitionRules, type OfficialRole,
} from "../competition/defaults";
import { readBalance, recordCompetitionEntry, seasonSummary } from "../competition/ledger";
import {
  GRANT_LABEL, GRANT_MAX, GRANT_MIN, OWN_GRANT_KINDS, OWN_GRANT_MAX, OWN_GRANT_NOTE_MIN, OWN_GRANT_TITLE, isSelfGrant, ownGrantRequestBlocked,
  SURPLUS_MAX_PCT, type GrantKind,
} from "../competition/grants";
import {
  actsFor, canRunFor, firstDirectorVote, openElections, presidentOf, resignOfficial, rolesFor, suspendOfficial,
} from "../competition/officials";
import {
  BOARD_MESSAGE_MAX, listForRole, listMessages, markRead, postMessage, seatOf, unreadCount,
} from "../competition/board";
import {
  CHAIR_FINE_LIMIT, FINE_MAX, FINE_MIN, OFFENCES,
  canChairFine, canFine, collectEvidence, evidenceLimitsFor, issueSanction, pitchEvidenceLabel,
} from "../competition/discipline";
import {
  MIN_ACTIVE_REFEREES, canBanReferee, refereeStandings,
} from "../competition/referee-bans";
import {
  MAX_PAUSES_PER_SEASON, MAX_SWAPS_PER_ROUND, MIN_USABLE_FOR_ROUND, PAUSE_WEEKS,
  PAUSES_USED_UP, activePauses, applyRefereePause, canPauseReferee, delegationOf, freeForRound,
  nextRoundDraw, pauseBlock, pausedIds, swapReferee, swapsInRound, upcomingRound,
} from "../competition/referee-roster";
import {
  MAX_U21_TERMS_PER_SEASON, U21_RETURN_GRADE, U21_RETURN_MATCHES, activeU21Terms, moveToU21, u21Block, u21TermsUsed, u21Window,
} from "../competition/referee-u21";
import {
  COURSE_DAYS, COURSE_PRICE, COURSES, MAX_RUNNING_COURSES, TRUST_REFUSES, courseChange, orderCourse, spentOnCourses, type CourseKind,
} from "../referees/courses";
import { ensureLicences, grantLicence, nextLicence } from "../referees/licences";
import { commissionerUser, trustOf } from "../referees/trust";
import {
  nextSeasonRules, proposalTitle, validateProposal, voterStats,
} from "../competition/proposals";
import {
  checkBudget, enableCost, freeBalance, outstandingCommitments, placementReward,
  subsidyFor, teamImpact,
} from "../competition/projection";
import {
  countAllClubs, countHumanClubs, districtLeagueIds, districtLeagues, governingLeagueId,
  loadGovernance, loadLeagueMeta, loadOwnGovernance, playedMatches, resolveRules,
  sqlPlaceholders, treasuryLeagueForTeam, treasuryOpen, type LeagueMeta,
} from "../competition/rules";
import type { RefereeRow } from "../referees/referee-generator";
import { payableRules, u21StakesOn } from "../season/u21-stakes";

const M = "competition";
const competitionRouter = new Hono<{ Bindings: Bindings }>();

competitionRouter.use("/teams/:teamId/competition/*", requireTeamOwnership);
competitionRouter.use("/admin/competition/*", requireAdmin);

/**
 * Jméno trenéra klubu. ZÁMĚRNĚ poddotaz, ne JOIN: v datech existují týmy se dvěma
 * řádky v `managers` a JOIN by takový klub v každém seznamu zdvojil.
 */
const MANAGER_NAME = (alias: string) =>
  `(SELECT mm.name FROM managers mm WHERE mm.team_id = ${alias} ORDER BY mm.created_at LIMIT 1)`;
const MANAGER_AVATAR = (alias: string) =>
  `(SELECT mm.avatar FROM managers mm WHERE mm.team_id = ${alias} ORDER BY mm.created_at LIMIT 1)`;
/** Vede klub AI trenér (1/0)? Stejný řádek jako `MANAGER_NAME`; web za jméno přidá štítek „(AI)“. */
const MANAGER_IS_AI = (alias: string) =>
  `(SELECT CASE WHEN mm.user_id = 'ai' THEN 1 ELSE 0 END FROM managers mm WHERE mm.team_id = ${alias} ORDER BY mm.created_at LIMIT 1)`;

/**
 * Patří tenhle klub přihlášenému uživateli?
 *
 * `requireTeamOwnership` vědomě propouští GET, protože drtivá většina čtení
 * v aplikaci je veřejná. Kabinet vedení ale veřejný není — bez téhle kontroly
 * by si ho přečetl kdokoli, komu stačí opsat cizí teamId z URL. Ověřeno.
 */
async function ownsTeam(c: { env: Bindings; req: Request }, teamId: string): Promise<boolean> {
  const token = getTokenFromRequest(c as never);
  if (!token) return false;
  const session = await getSession(c.env.SESSION_KV, token)
    .catch((e) => { logger.warn({ module: M }, "načtení session", e); return null; });
  if (!session) return false;
  const own = await c.env.DB.prepare("SELECT id FROM teams WHERE id = ? AND user_id = ?")
    .bind(teamId, session.userId).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: M }, "ověření vlastnictví klubu", e); return null; });
  return !!own;
}

/** Tým přihlášeného uživatele, nebo null. Token je u čtecích endpointů nepovinný. */
async function currentTeam(c: { env: Bindings; req: Request }): Promise<string | null> {
  const token = getTokenFromRequest(c as never);
  if (!token) return null;
  const session = await getSession(c.env.SESSION_KV, token)
    .catch((e) => { logger.warn({ module: M }, "načtení session", e); return null; });
  if (!session) return null;
  const team = await c.env.DB.prepare("SELECT id FROM teams WHERE user_id = ?")
    .bind(session.userId).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: M }, "tým uživatele", e); return null; });
  return team?.id ?? null;
}

/** Kolik hlasů zatím padlo — bez poměru, dokud je schůze otevřená. */
async function ballotCounts(db: D1Database, ids: string[]): Promise<Record<string, number>> {
  if (ids.length === 0) return {};
  const rows = await db.prepare(
    `SELECT proposal_id, COUNT(*) AS n FROM competition_ballots
      WHERE proposal_id IN (${ids.map(() => "?").join(",")}) GROUP BY proposal_id`
  ).bind(...ids).all<{ proposal_id: string; n: number }>()
    .catch((e) => { logger.warn({ module: M }, "počty hlasů", e); return { results: [] }; });
  const out: Record<string, number> = {};
  for (const r of rows.results) out[r.proposal_id] = r.n;
  return out;
}

/** Liga, ve které klub hraje. FE zná jen teamId, ne leagueId. */
async function ownLeagueOfTeam(db: D1Database, teamId: string): Promise<string | null> {
  const row = await db.prepare("SELECT league_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "liga týmu", e); return null; });
  return row?.league_id ?? null;
}

/**
 * Grémium, pod které klub patří: řídící soutěž jeho okresu. Přebor a III. třída
 * mají jedno grémium (competition/rules.ts), takže všechno kolem vedení, voleb,
 * návrhů a sankcí se klíčuje tímhle id. Pokladna je naopak per vlastní soutěž
 * klubu (ownLeagueOfTeam).
 */
async function leagueOfTeam(db: D1Database, teamId: string): Promise<string | null> {
  const own = await ownLeagueOfTeam(db, teamId);
  return own ? governingLeagueId(db, own) : null;
}

/** Soutěž, ve které klub hraje, kvůli mezím důkazů (začátek sezóny je per soutěž). */
async function evidenceLimitsForTeam(
  db: D1Database, teamId: string, fallbackLeagueId: string, seasonNumber: number,
) {
  return evidenceLimitsFor(db, (await ownLeagueOfTeam(db, teamId)) ?? fallbackLeagueId, seasonNumber);
}

interface TreasuryState {
  leagueId: string;
  name: string;
  level: string;
  teams: number;
  played: number;
  balance: number;
  free: number;
}

/**
 * Otevřené pokladny soutěží pod grémiem, řídící první. Sazebník je okresní, ale
 * každá pokladna ho nese sama, takže rozpočtový strop musí vyjít každé zvlášť.
 */
async function treasuryStates(db: D1Database, governing: LeagueMeta, rules: CompetitionRules): Promise<TreasuryState[]> {
  const payable = payableRules(rules, await u21StakesOn(db, governing.season_number));
  const out: TreasuryState[] = [];
  for (const l of await districtLeagues(db, governing.id)) {
    if (l.id !== governing.id && !(await treasuryOpen(db, l.id))) continue;
    const level = l.level || governing.level;
    const [teams, played, balance] = await Promise.all([
      countAllClubs(db, l.id), playedMatches(db, l.id), readBalance(db, l.id),
    ]);
    out.push({
      leagueId: l.id, name: l.name, level, teams, played, balance,
      free: freeBalance(balance, payable, teams, level, played),
    });
  }
  return out;
}

// ── Stav soutěže ────────────────────────────────────────────────────────────
// Alias podle týmu — frontend nemá leagueId po ruce.
competitionRouter.get("/teams/:teamId/competition", async (c) => {
  const own = await ownLeagueOfTeam(c.env.DB, c.req.param("teamId"));
  if (!own) return c.json({ error: "Tým není v soutěži" }, 404);
  return competitionState(c as never, await governingLeagueId(c.env.DB, own), own);
});

competitionRouter.get("/competition/:leagueId", async (c) => {
  const own = c.req.param("leagueId");
  return competitionState(c as never, await governingLeagueId(c.env.DB, own), own);
});

/**
 * Stav grémia okresu a pokladny jedné soutěže. `leagueId` je řídící soutěž
 * (vedení, sazebník, hlasování), `ownLeagueId` soutěž, jejíž pokladnu hráč vidí:
 * jeho vlastní, nebo ta z URL.
 */
async function competitionState(
  c: { env: Bindings; json: (b: unknown, s?: number) => Response }, leagueId: string, ownLeagueId: string,
) {
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  const ownMeta = ownLeagueId === leagueId ? meta : (await loadLeagueMeta(c.env.DB, ownLeagueId)) ?? meta;

  const gov = await loadOwnGovernance(c.env.DB, leagueId);
  const rules = await resolveRules(c.env.DB, leagueId, meta.season_number);
  const [humans, teams, balance, district, ownOpen] = await Promise.all([
    countHumanClubs(c.env.DB, leagueId),
    countAllClubs(c.env.DB, ownMeta.id),
    readBalance(c.env.DB, ownMeta.id),
    districtLeagues(c.env.DB, leagueId),
    treasuryOpen(c.env.DB, ownMeta.id),
  ]);

  const officials = await c.env.DB.prepare(
    `SELECT o.role, o.team_id, o.status, o.used_suspend, t.name AS team_name,
            ${MANAGER_NAME("o.team_id")} AS manager_name,
            ${MANAGER_IS_AI("o.team_id")} AS manager_is_ai
       FROM competition_officials o
       JOIN teams t ON t.id = o.team_id
      WHERE o.league_id = ? AND o.season_number = ? AND o.status IN ('active','suspended')`
  ).bind(leagueId, meta.season_number).all<{
    role: string; team_id: string; status: string; used_suspend: number;
    team_name: string; manager_name: string | null; manager_is_ai: number | null;
  }>()
    .catch((e) => { logger.warn({ module: M }, "funkcionáři", e); return { results: [] }; });

  const roles = rolesFor(humans);
  const directorVote = gov?.enabled && roles.includes("u21") ? await firstDirectorVote(c.env.DB, leagueId, meta.season_number) : null;

  const stats = await voterStats(c.env.DB, leagueId);
  const districtTotal = district.length > 1
    ? (await Promise.all(district.map((l) => countAllClubs(c.env.DB, l.id)))).reduce((s, n) => s + n, 0)
    : teams;
  // Pokladna, závazky i dotace jsou soutěže, jejíž pokladnu hráč vidí.
  const [played, u21Stakes] = await Promise.all([
    playedMatches(c.env.DB, ownMeta.id), u21StakesOn(c.env.DB, meta.season_number),
  ]);
  const payable = payableRules(rules, u21Stakes);
  const outstanding = outstandingCommitments(payable, teams, ownMeta.level, played);
  const free = freeBalance(balance, payable, teams, ownMeta.level, played);
  // Projekce i strop musí počítat se sazebníkem, který bude PŘÍŠTÍ sezónu platit,
  // ne s dnešním — jinak by o už odhlasovaných změnách nevěděly.
  const pristiRules = await nextSeasonRules(c.env.DB, leagueId, rules, meta.season_number + 1);
  const projection = checkBudget({
    rules: pristiRules, teams, level: ownMeta.level, balance: free, paysTraining: ownMeta.id === leagueId,
  });

  return c.json({
    // Grémium: řídící soutěž okresu. Přes její id jdou návrhy, volby, sankce,
    // rozhodčí, zasedání i sponzor.
    league: {
      id: meta.id, name: meta.name, district: meta.district,
      level: meta.level, seasonNumber: meta.season_number,
      sponsoredName: gov?.sponsor_name ? `${gov.sponsor_name} liga` : null,
      originalName: gov?.original_name ?? null,
    },
    // Soutěž, jejíž pokladnu stav ukazuje (balance, freeBalance, subsidy, …).
    // Pokladna je per soutěž, ledger se proto čte přes tohle id.
    ownLeague: {
      id: ownMeta.id, name: ownMeta.name, level: ownMeta.level, treasuryOpen: ownOpen,
    },
    // Všechny soutěže, které grémium vede (řídící první).
    districtLeagues: district.map((l) => ({
      id: l.id, name: l.name || (l.id === meta.id ? meta.name : l.id), level: l.level,
    })),
    enabled: !!gov?.enabled,
    threshold: MIN_HUMAN_CLUBS,
    humanClubs: humans,
    totalClubs: teams,
    districtTotalClubs: districtTotal,
    balance,
    freeBalance: free,
    outstanding,
    playedMatches: played,
    subsidy: subsidyFor(teams, ownMeta.level),
    rules,
    // Platí se letos za umístění a minuty mladých v U21? Sazby se ukazují i tak, od příští sezóny platí.
    u21Stakes,
    // Co bude platit příští sezónu, až se přijaté návrhy promítnou.
    nextRules: pristiRules,
    defaults: DEFAULT_RULES,
    projection: {
      cost: projection.cost, income: projection.income,
      projected: projection.projected, ok: projection.ok,
    },
    voters: stats.voters.length,
    activeVoters: stats.active.length,
    quorumNeeded: stats.quorumNeeded,
    officials: officials.results.map((o) => ({
      role: o.role,
      roleLabel: ROLE_LABEL[o.role as OfficialRole] ?? o.role,
      teamId: o.team_id, teamName: o.team_name, managerName: o.manager_name,
      coachIsAi: o.manager_is_ai === 1, status: o.status,
    })),
    // Kolikrát už prezident pravomoc pozastavil. Strop na to není, ale číslo je
    // vidět — ať kluby poznají prezidenta, který si vyřizuje účty.
    presidentUsedSuspend:
      officials.results.find((o) => o.role === "predseda")?.used_suspend ?? 0,
    // Které odbory v soutěži téhle velikosti vůbec existují.
    roles: roles.map((role) => {
      const holder = officials.results.find((o) => o.role === role);
      const scope = ROLE_SCOPE[role];
      return {
        role, label: ROLE_LABEL[role], labelAkuzativ: ROLE_LABEL_AKUZATIV[role],
        agenda: scope.agenda, powers: scope.powers,
        // Kdy se na funkci poprvé volí, dokud se letos ještě nevolilo.
        firstVote: role === "u21" ? directorVote : null,
        holder: holder
          ? {
              teamId: holder.team_id, teamName: holder.team_name,
              managerName: holder.manager_name, coachIsAi: holder.manager_is_ai === 1, status: holder.status,
            }
          : null,
      };
    }),
    presidentTeamId: (await presidentOf(c.env.DB, leagueId, meta.season_number))?.teamId ?? null,
    proposalKinds: Object.entries(PROPOSAL_KINDS).map(([kind, s]) => ({
      kind, label: s.label, gesce: s.gesce, majority: s.majority,
      min: s.min ?? null, max: s.max ?? null,
      nextSeason: s.nextSeason,
      current: s.rulesField ? rules[s.rulesField] : null,
      // Jednotka řídí, jak formulář hodnotu zobrazí i zeptá se na ni.
      unit: s.unit, note: s.note ?? null, counted: s.counted ?? null,
    })),
    deposit: PROPOSAL_DEPOSIT,
  });
}

// ── Pokladna ────────────────────────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/ledger", async (c) => {
  const leagueId = c.req.param("leagueId");
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const entries = await c.env.DB.prepare(
    `SELECT l.id, l.type, l.amount, l.balance_after, l.description, l.team_id, l.game_date, l.created_at,
            t.name AS team_name
       FROM competition_ledger l LEFT JOIN teams t ON t.id = l.team_id
      WHERE l.league_id = ? ORDER BY l.created_at DESC LIMIT 100`
  ).bind(leagueId).all()
    .catch((e) => { logger.warn({ module: M }, "výpis pokladny", e); return { results: [] }; });

  return c.json({
    balance: await readBalance(c.env.DB, leagueId),
    seasonNumber: meta.season_number,
    summary: await seasonSummary(c.env.DB, leagueId, meta.season_number),
    entries: entries.results,
  });
});

// ── Návrhy ──────────────────────────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/proposals", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const myTeam = await currentTeam(c as never);

  const rows = await c.env.DB.prepare(
    `SELECT p.*, t.name AS proposer_name
       FROM competition_proposals p LEFT JOIN teams t ON t.id = p.proposed_by_team_id
      WHERE p.league_id = ? ORDER BY
        CASE WHEN p.status = 'open' THEN 0 ELSE 1 END, p.created_at DESC LIMIT 60`
  ).bind(leagueId).all<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: M }, "seznam návrhů", e); return { results: [] }; });

  const openIds = rows.results.filter((r) => r.status === "open").map((r) => r.id as string);
  const counts = await ballotCounts(c.env.DB, openIds);

  // Vlastní hlas vidí klub i u otevřené schůze — jen cizí zůstávají skryté.
  const myBallots: Record<string, string> = {};
  if (myTeam) {
    const mine = await c.env.DB.prepare(
      `SELECT b.proposal_id, b.answer FROM competition_ballots b
         JOIN competition_proposals p ON p.id = b.proposal_id
        WHERE p.league_id = ? AND b.team_id = ?`
    ).bind(leagueId, myTeam).all<{ proposal_id: string; answer: string }>()
      .catch((e) => { logger.warn({ module: M }, "moje hlasy", e); return { results: [] }; });
    for (const b of mine.results) myBallots[b.proposal_id] = b.answer;
  }

  const closedIds = rows.results.filter((r) => r.status !== "open").map((r) => r.id as string);
  const votersByProposal: Record<string, Array<{ teamId: string; teamName: string; answer: string }>> = {};
  if (closedIds.length > 0) {
    const vr = await c.env.DB.prepare(
      `SELECT b.proposal_id, b.team_id, b.answer, t.name AS team_name
         FROM competition_ballots b JOIN teams t ON t.id = b.team_id
        WHERE b.proposal_id IN (${closedIds.map(() => "?").join(",")})
        ORDER BY b.voted_at ASC`
    ).bind(...closedIds).all<{ proposal_id: string; team_id: string; answer: string; team_name: string }>()
      .catch((e) => { logger.warn({ module: M }, "hlasující", e); return { results: [] }; });
    for (const r of vr.results) {
      (votersByProposal[r.proposal_id] ??= []).push({ teamId: r.team_id, teamName: r.team_name, answer: r.answer });
    }
  }

  return c.json({
    proposals: rows.results.map((p) => {
      const id = p.id as string;
      const open = p.status === "open";
      return {
        id,
        kind: p.kind, title: p.title, body: p.body, gesce: p.gesce,
        status: p.status, majority: p.majority,
        payload: safeJson(p.payload as string),
        proposedByTeamId: p.proposed_by_team_id, proposerName: p.proposer_name,
        // Návrh proti klubu (vyloučení, pokuta): o něm klub nehlasuje a odznak „čeká na
        // tvůj hlas“ ho nepočítá, stejně jako `toVote` v počtu pro menu.
        targetTeamId: (p.target_team_id as string | null) ?? null,
        defence: (p.defence as string | null) ?? null,
        // Jen u pokut: návrh na sponzora má v tomhle sloupci kódy podmínek, ne větu.
        evidence: p.kind === "sanction" ? ((p.evidence as string | null) ?? null) : null,
        createdAt: p.created_at,
        openedGameDate: p.opened_game_date,
        closedGameDate: p.closed_game_date,
        effectiveFromSeason: p.effective_from_season,
        resultNote: p.result_note,
        myAnswer: myBallots[id] ?? null,
        // Otevřená schůze: jen počet odevzdaných hlasů. Poměr a jména až po uzavření.
        castCount: open ? (counts[id] ?? 0) : (p.votes_pro as number) + (p.votes_proti as number) + (p.votes_zdrzel as number),
        tally: open ? null : { pro: p.votes_pro, proti: p.votes_proti, zdrzel: p.votes_zdrzel },
        voters: open ? null : (votersByProposal[id] ?? []),
      };
    }),
  });
});

function safeJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try { return JSON.parse(raw) as Record<string, unknown>; }
  catch (e) { logger.warn({ module: M }, "parsování payloadu návrhu", e); return {}; }
}

// ── Zápisy ze schůzí ────────────────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/meetings", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const rows = await c.env.DB.prepare(
    `SELECT id, game_date, season_number, proposals_closed, proposals_passed,
            attendance, balance_after, summary
       FROM competition_meetings WHERE league_id = ?
      ORDER BY game_date DESC LIMIT 20`
  ).bind(leagueId).all<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: M }, "zápisy ze schůzí", e); return { results: [] }; });

  return c.json({
    meetings: rows.results.map((m) => ({
      id: m.id, gameDate: m.game_date, seasonNumber: m.season_number,
      closed: m.proposals_closed, passed: m.proposals_passed,
      balanceAfter: m.balance_after,
      attendance: safeJson(m.attendance as string),
      items: JSON.parse((m.summary as string) || "[]") as unknown[],
    })),
  });
});

/**
 * Vývěska grémia — rozhodnutí za sebou, ne po zasedáních.
 *
 * Zápisy jsou protokol: kdo chce vědět, jak dopadl konkrétní čtvrtek, najde ho tam.
 * Tohle je opak — plochý sled toho, co grémium rozhodlo, aby se dal pověsit na
 * stránku Liga, kam hráč chodí tak jako tak. Bez toho se rozhodnutí schovávala
 * tři prokliky hluboko a soutěž si měnila sazebník, aniž si toho kdokoli všiml.
 */
competitionRouter.get("/competition/:leagueId/decisions", async (c) => {
  const limit = Math.min(Number(c.req.query("limit")) || 12, 50);
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));

  const rows = await c.env.DB.prepare(
    `SELECT game_date, season_number, summary
       FROM competition_meetings
      WHERE league_id = ? AND summary IS NOT NULL
      ORDER BY game_date DESC LIMIT 12`
  ).bind(leagueId).all<{ game_date: string; season_number: number; summary: string }>()
    .catch((e) => { logger.warn({ module: M }, "vývěska grémia", e); return { results: [] }; });

  /** `clubIds` má jen řádek, do kterého se slilo víc pokut. */
  const decisions: Array<Record<string, unknown> & { clubIds?: string[] }> = [];
  for (const m of rows.results) {
    let items: Array<Record<string, unknown>> = [];
    try { items = JSON.parse(m.summary || "[]") as Array<Record<string, unknown>>; }
    catch (e) { logger.warn({ module: M }, `zápis ze zasedání ${m.game_date} nejde přečíst`, e); continue; }

    for (const it of items) {
      // Pokuty se slévají do jednoho řádku za zasedání. Ve čtrnáctiklubové
      // soutěži jich po jedné kontrole hřišť padne klidně šest a na vývěsce
      // by vytlačily všechno, o čem se opravdu hlasovalo.
      if (it.kind === "compliance") continue;
      decisions.push({
        gameDate: m.game_date,
        seasonNumber: m.season_number,
        kind: it.kind ?? null,
        title: it.title,
        status: it.status,
        resultNote: it.resultNote ?? null,
        pro: typeof it.pro === "number" ? it.pro : null,
        proti: typeof it.proti === "number" ? it.proti : null,
        zdrzel: typeof it.zdrzel === "number" ? it.zdrzel : null,
        effectiveFromSeason: it.effectiveFromSeason ?? null,
      });
    }

    const fines = items.filter((i) => i.kind === "compliance" && i.status === "passed");
    if (fines.length > 0) {
      decisions.push({
        gameDate: m.game_date,
        seasonNumber: m.season_number,
        kind: "compliance",
        status: "passed",
        ...(fines.length === 1
          ? { title: fines[0].title, resultNote: fines[0].resultNote ?? null }
          : {
            title: `${fines.length} ${fines.length <= 4 ? "pokuty" : "pokut"} za porušení pravidel soutěže`, resultNote: null,
            clubIds: [...new Set(fines.map((f) => String(f.teamId)))],
          }),
        pro: null, proti: null, zdrzel: null, effectiveFromSeason: null,
      });
    }

    if (decisions.length >= limit) break;
  }

  // Kluby podle id. Název bodu je věta pro zápis („Hřiště pod hranicí soutěže Sokol Lhota“), jméno se z ní vzít nedá.
  const shown = decisions.slice(0, limit);
  const finedIds = [...new Set(shown.flatMap((d) => d.clubIds ?? []))];
  const fined = finedIds.length === 0 ? [] : (await c.env.DB.prepare(
    "SELECT id, name FROM teams WHERE id IN (SELECT value FROM json_each(?))"
  ).bind(JSON.stringify(finedIds)).all<{ id: string; name: string }>()
    .catch((e) => { logger.warn({ module: M, leagueId }, "jména pokutovaných klubů", e); return { results: [] }; })).results;
  const clubById = new Map(fined.map((club) => [club.id, club]));

  return c.json({
    decisions: shown.map(({ clubIds, ...d }) => clubIds ? { ...d, clubs: clubIds.flatMap((id) => clubById.get(id) ?? []) } : d),
  });
});

/**
 * Odklepnutí vývěsky — od téhle chvíle klub o zasedáních ví.
 *
 * Ukládá se herní datum posledního zasedání, ne čas čtení: rollover vrací herní
 * hodiny zpět a absolutní razítko by po přechodu sezóny označilo za nové i to,
 * co klub dávno viděl.
 */
competitionRouter.post("/teams/:teamId/competition/decisions/seen", async (c) => {
  const teamId = c.req.param("teamId");
  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ ok: true });

  const last = await c.env.DB.prepare(
    "SELECT MAX(game_date) AS d FROM competition_meetings WHERE league_id = ?"
  ).bind(leagueId).first<{ d: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "poslední zasedání", e); return null; });
  if (!last?.d) return c.json({ ok: true });

  await c.env.DB.prepare(
    `INSERT INTO competition_meeting_reads (league_id, team_id, last_seen_gd)
     VALUES (?,?,?)
     ON CONFLICT(league_id, team_id) DO UPDATE SET last_seen_gd = excluded.last_seen_gd`
  ).bind(leagueId, teamId, last.d).run()
    .catch((e) => logger.warn({ module: M }, `odklepnutí vývěsky pro ${teamId}`, e));

  return c.json({ ok: true, seenUpTo: last.d });
});

/**
 * Kolik bodů čeká na hlas tvého klubu. Drží odznak v menu, takže musí být levné —
 * dva COUNTy, žádné načítání celé agendy.
 */
competitionRouter.get("/teams/:teamId/competition/pending", async (c) => {
  const teamId = c.req.param("teamId");
  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ open: 0, toVote: 0, cases: 0 });

  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ open: 0, toVote: 0, cases: 0 });

  const row = await c.env.DB.prepare(
    `SELECT COUNT(*) AS open,
            SUM(CASE WHEN (p.target_team_id IS NULL OR p.target_team_id != ?)
                      AND NOT EXISTS (
                        SELECT 1 FROM competition_ballots b
                         WHERE b.proposal_id = p.id AND b.team_id = ?
                      ) THEN 1 ELSE 0 END) AS to_vote
       FROM competition_proposals p
      WHERE p.league_id = ? AND p.status = 'open'`
  ).bind(teamId, teamId, leagueId).first<{ open: number; to_vote: number | null }>()
    .catch((e) => { logger.warn({ module: M }, "počet čekajících bodů", e); return null; });

  const elections = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM competition_elections e
      WHERE e.league_id = ? AND e.status = 'open'
        AND NOT EXISTS (SELECT 1 FROM competition_election_ballots b
                         WHERE b.election_id = e.id AND b.team_id = ?)
        -- Bez kandidáta se volit nedá, odznak by visel až do zasedání.
        AND EXISTS (SELECT 1 FROM competition_candidacies k
                     WHERE k.election_id = e.id AND k.withdrawn = 0)`
  ).bind(leagueId, teamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "počet čekajících voleb", e); return null; });

  // Rozhodnutí, která klub ještě neviděl. Odznak uměl počítat jen to, o čem se
  // teprve hlasuje — výsledek zasedání se pak nikde nepřipomněl a soutěž si
  // měnila sazebník, aniž si toho kdokoli všiml.
  const unseen = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM competition_meetings m
      WHERE m.league_id = ?
        AND m.game_date > COALESCE(
          (SELECT last_seen_gd FROM competition_meeting_reads
            WHERE league_id = ? AND team_id = ?), '')`
  ).bind(leagueId, leagueId, teamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M }, "nepřečtená zasedání", e); return null; });

  return c.json({
    open: row?.open ?? 0,
    toVote: (row?.to_vote ?? 0) + (elections?.n ?? 0),
    unseenMeetings: unseen?.n ?? 0,
    cases: await countCasesFor(c.env.DB, leagueId, teamId)
      .catch((e) => { logger.warn({ module: M, teamId }, "počet případů na stole", e); return 0; }),
  });
});

// ── Případy na stole funkcionářů ────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/cases", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  // Klub z adresy platí jen svému majiteli, jinak by si cizí případ přečetl kdokoli.
  const teamId = c.req.query("teamId") ?? "";
  const viewerTeamId = teamId && await ownsTeam(c as never, teamId) ? teamId : null;
  return c.json(await listCases(c.env.DB, { leagueId, seasonNumber: meta.season_number, department: c.req.query("department") ?? "", viewerTeamId }, CASE_RULES));
});

competitionRouter.post("/teams/:teamId/competition/cases/:caseId/decision", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ decision?: string; reason?: string }>()
    .catch((e) => { logger.warn({ module: M }, "neplatné tělo rozhodnutí případu", e); return null; });
  const decision = body?.decision;
  if (decision !== "grant" && decision !== "reject") return c.json({ error: "Chybí rozhodnutí" }, 400);
  // Na jeden řádek: Zpravodaj dělí článek po řádcích a důvod by se v něm rozpadl.
  const reason = String(body?.reason ?? "").replace(/\s+/g, " ").trim().slice(0, CASE_REASON_MAX);
  if (decision === "reject" && reason.length < CASE_REASON_MIN) {
    return c.json({ error: `Napiš důvod (aspoň ${CASE_REASON_MIN} znaků). Uvidí ho celá soutěž.` }, 400);
  }
  const res = await decideCase(c.env.DB, {
    caseId: c.req.param("caseId"), teamId, decision, reason, gameDate: await currentGameDate(c.env.DB, teamId),
  }, CASE_RULES);
  return res.ok ? c.json({ ok: true }) : c.json({ error: res.error }, res.status);
});

// ── Kalkulačka dopadu na klub ───────────────────────────────────────────────
competitionRouter.get("/teams/:teamId/competition/impact", async (c) => {
  const teamId = c.req.param("teamId");
  const kind = c.req.query("kind") ?? "";
  const value = Number(c.req.query("value"));

  const team = await c.env.DB.prepare("SELECT league_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "liga týmu", e); return null; });
  if (!team?.league_id) return c.json({ error: "Tým není v soutěži" }, 404);

  const meta = await loadLeagueMeta(c.env.DB, team.league_id);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const spec = PROPOSAL_KINDS[kind];
  if (!spec?.rulesField || !Number.isFinite(value)) {
    return c.json({ error: "Neznámý typ návrhu nebo chybí hodnota" }, 400);
  }

  const rules = await resolveRules(c.env.DB, team.league_id, meta.season_number);
  const proposed: CompetitionRules = { ...rules, [spec.rulesField]: value };
  const teams = await countAllClubs(c.env.DB, team.league_id);

  const { calculateStandings } = await import("../stats/standings");
  const standings = await calculateStandings(c.env.DB, team.league_id);
  const me = standings.find((s) => s.teamId === teamId);

  // Extrapolace na celou sezónu podle dosavadní formy. Bez odehraných zápasů
  // se použije průměrný klub, ať kalkulačka něco ukáže i v prvním kole.
  const totalMatches = Math.max(1, (teams - 1) * 2);
  const played = me?.played ?? 0;
  const scale = played > 0 ? totalMatches / played : 1;
  const expectedWins = Math.round((me?.wins ?? totalMatches * 0.35) * (played > 0 ? scale : 1));
  const expectedDraws = Math.round((me?.draws ?? totalMatches * 0.25) * (played > 0 ? scale : 1));
  const expectedPos = me?.pos ?? Math.ceil(teams / 2);

  // U21 stejně: než začne hrát, počítá se s průměrným klubem.
  const { u21Outlook } = await import("../season/u21-rewards");
  const u21 = await u21Outlook(c.env.DB, teamId);

  const base = {
    teams, level: meta.level, expectedPos, expectedWins, expectedDraws,
    u21Level: u21?.level ?? meta.level, u21Pos: u21?.position ?? Math.ceil(teams / 2), youngMinutesShare: u21?.youngMinutesShare ?? 1 / teams,
  };
  const before = teamImpact({ ...base, rules });
  const after = teamImpact({ ...base, rules: proposed });

  return c.json({
    expectedPos, expectedWins, expectedDraws, played, u21Played: u21?.played ?? 0,
    before, after,
    delta: {
      matchBonus: after.matchBonus - before.matchBonus,
      placeReward: after.placeReward - before.placeReward,
      u21Reward: after.u21Reward - before.u21Reward,
      entryFee: after.entryFee - before.entryFee,
      net: after.net - before.net,
    },
    placeRewardTable: Array.from({ length: teams }, (_, i) => ({
      pos: i + 1,
      before: placementReward(rules, i + 1, meta.level),
      after: placementReward(proposed, i + 1, meta.level),
    })),
  });
});

// ── Podání návrhu ───────────────────────────────────────────────────────────
competitionRouter.post("/teams/:teamId/competition/proposals", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ kind?: string; value?: number; body?: string }>()
    .catch((e) => { logger.warn({ module: M }, "parsování těla návrhu", e); return null; });
  if (!body?.kind) return c.json({ error: "Chybí typ návrhu" }, 400);

  const team = await c.env.DB.prepare("SELECT league_id, budget FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null; budget: number }>()
    .catch((e) => { logger.warn({ module: M }, "tým", e); return null; });
  if (!team?.league_id) return c.json({ error: "Tým není v soutěži" }, 404);

  // Návrh patří grémiu okresu, i když ho podává klub z III. třídy.
  const leagueId = await governingLeagueId(c.env.DB, team.league_id);
  const gov = await loadOwnGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  // Hlasovat i navrhovat smí jen klub s hlasovacím právem (lidský A-tým).
  const voters = await voterStats(c.env.DB, leagueId);
  if (!voters.voters.includes(teamId)) {
    return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
  }

  const gesceNavrhu = PROPOSAL_KINDS[body.kind ?? ""]?.gesce ?? "zadna";
  const uzMam = await otevrenyNavrhVGesci(c.env.DB, leagueId, teamId, gesceNavrhu, meta.season_number);
  if (uzMam) {
    return c.json({
      error: `V tomhle odboru už na programu návrh máš: „${uzMam}". Počkej, až se projedná, nebo ho stáhni.`,
    }, 409);
  }

  const rules = await resolveRules(c.env.DB, leagueId, meta.season_number);
  // Do stropu vstupuje jen VOLNÝ zůstatek — letošní odměny za umístění se z pokladny
  // teprve zaplatí, takže se z nich nesmí financovat trvalé zvýšení sazeb. Sazebník
  // je okresní, takže strop musí vyjít každé otevřené pokladně okresu zvlášť.
  const treasuries = await treasuryStates(c.env.DB, meta, rules);
  const governingTreasury = treasuries.find((t) => t.leagueId === leagueId);
  // Základ stropu je sazebník příští sezóny, ne ten dnešní: co už kluby
  // odhlasovaly, rozpočet zatěžuje, i když to zatím neplatí.
  const baseRules = await nextSeasonRules(c.env.DB, leagueId, rules, meta.season_number + 1);
  const v = await validateProposal({
    db: c.env.DB, leagueId, level: meta.level, seasonNumber: meta.season_number,
    currentRules: rules, budgetBase: baseRules,
    balance: governingTreasury?.free ?? 0, kind: body.kind, value: Number(body.value),
    treasuries: treasuries.map((t) => ({ name: t.name, level: t.level, teams: t.teams, balance: t.free, governing: t.leagueId === leagueId })),
  });
  if (!v.ok) return c.json({ error: v.error }, 400);

  if (team.budget < PROPOSAL_DEPOSIT) {
    return c.json({ error: `Na kauci ${PROPOSAL_DEPOSIT} Kč nemáš v rozpočtu.` }, 400);
  }

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const id = crypto.randomUUID();
  const spec = v.spec;
  const current = spec.rulesField ? rules[spec.rulesField] : 0;

  await c.env.DB.prepare(
    `INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id,
       majority, quorum, opened_game_date, deposit, effective_from_season)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    id, leagueId, meta.season_number, body.kind, v.gesce,
    proposalTitle(body.kind, v.value, current),
    (body.body ?? "").slice(0, 500),
    JSON.stringify({ value: v.value, from: current, budgetNote: v.budgetNote }),
    teamId, v.majority, 0.5, gameDate, PROPOSAL_DEPOSIT, v.effectiveFromSeason,
  ).run();

  // Kauce se strhne hned a vrátí se, až návrh projde.
  const { recordTransaction } = await import("../season/finance-processor");
  await recordTransaction(
    c.env.DB, teamId, "competition_deposit", -PROPOSAL_DEPOSIT,
    "Kauce za návrh na schůzi vedení soutěže", gameDate, `dep-${id}`,
  ).catch((e) => logger.warn({ module: M }, "stržení kauce", e));

  // Kauce jde do pokladny soutěže navrhovatele; vrací ji ta samá (meeting.ts).
  await recordCompetitionEntry(c.env.DB, {
    leagueId: await treasuryLeagueForTeam(c.env.DB, teamId, leagueId), seasonNumber: meta.season_number, type: "deposit",
    amount: PROPOSAL_DEPOSIT, description: "Kauce za podaný návrh",
    teamId, gameDate, referenceId: `dep-${id}`,
  });

  return c.json({ ok: true, id, budgetNote: v.budgetNote, effectiveFromSeason: v.effectiveFromSeason });
});

/**
 * Má klub v tomhle odboru rozjednaný návrh?
 *
 * Limit je per odbor, ne per klub: program zasedání zůstane čitelný, ale klub
 * může řešit rozpočet a disciplinárku najednou, místo aby týden čekal.
 *
 * Systémové návrhy se nepočítají — odvolání předsedy zakládá pozastavení
 * pravomoci a je vedené na prezidenta, který si ho nevybral.
 *
 * Klub s činnou funkcí v grémiu limit nemá: soutěž vede, takže mezi dvěma
 * zasedáními podá návrhů, kolik potřebuje.
 */
async function otevrenyNavrhVGesci(
  db: D1Database, leagueId: string, teamId: string, gesce: string, seasonNumber: number,
): Promise<string | null> {
  if (await holdsActiveOffice(db, leagueId, teamId, seasonNumber)) return null;
  const row = await db.prepare(
    `SELECT title FROM competition_proposals
      WHERE league_id = ? AND proposed_by_team_id = ? AND status = 'open'
        AND gesce = ? AND kind != 'recall'
      LIMIT 1`
  ).bind(leagueId, teamId, gesce).first<{ title: string }>()
    .catch((e) => { logger.warn({ module: M }, "můj návrh v gesci", e); return null; });
  return row?.title ?? null;
}

/** Zastává klub v grémiu soutěže činnou funkci (ne pozastavenou)? */
async function holdsActiveOffice(
  db: D1Database, leagueId: string, teamId: string, seasonNumber: number,
): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS held FROM competition_officials
      WHERE league_id = ? AND team_id = ? AND season_number = ? AND status = 'active'
      LIMIT 1`
  ).bind(leagueId, teamId, seasonNumber).first<{ held: number }>()
    .catch((e) => { logger.warn({ module: M }, "funkce klubu v grémiu", e); return null; });
  return !!row;
}

/** Herní datum týmu; fallback na globální hodiny, ať nikdy nevrátíme reálné „dnes". */
async function currentGameDate(db: D1Database, teamId: string): Promise<string> {
  const row = await db.prepare("SELECT game_date FROM teams WHERE id = ?")
    .bind(teamId).first<{ game_date: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "herní datum týmu", e); return null; });
  return row?.game_date ?? latestGameDate(db);
}

/** Herní datum bez vazby na klub, pro veřejné panely. */
async function latestGameDate(db: D1Database): Promise<string> {
  const any = await db.prepare("SELECT MAX(game_date) AS d FROM teams WHERE game_date IS NOT NULL")
    .first<{ d: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "nejnovější herní datum", e); return null; });
  return any?.d ?? new Date().toISOString();
}

// ── Hlasování ───────────────────────────────────────────────────────────────
competitionRouter.post("/teams/:teamId/competition/proposals/:id/ballot", async (c) => {
  const teamId = c.req.param("teamId");
  const proposalId = c.req.param("id");
  const body = await c.req.json<{ answer?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo odpovědi na návrh", e); return null; });
  const answer = body?.answer;
  if (!answer || !["pro", "proti", "zdrzel"].includes(answer)) {
    return c.json({ error: "Neplatná odpověď" }, 400);
  }

  const p = await c.env.DB.prepare(
    "SELECT league_id, status, target_team_id FROM competition_proposals WHERE id = ?"
  ).bind(proposalId).first<{ league_id: string; status: string; target_team_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "návrh", e); return null; });
  if (!p) return c.json({ error: "Návrh nenalezen" }, 404);
  if (p.status !== "open") return c.json({ error: "O tomhle návrhu se už hlasovalo." }, 409);

  // Klub, o kterém se rozhoduje, nehlasuje — má místo toho právo na obhajobu.
  if (p.target_team_id === teamId) {
    return c.json({ error: "O návrhu, který se týká tvého klubu, nehlasuješ. Můžeš napsat obhajobu." }, 403);
  }

  const voters = await voterStats(c.env.DB, p.league_id);
  if (!voters.voters.includes(teamId)) {
    return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
  }

  await c.env.DB.prepare(
    `INSERT INTO competition_ballots (id, proposal_id, team_id, answer) VALUES (?,?,?,?)
     ON CONFLICT(proposal_id, team_id) DO UPDATE SET answer = excluded.answer,
       voted_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')`
  ).bind(crypto.randomUUID(), proposalId, teamId, answer).run();

  return c.json({ ok: true, answer });
});

// ── Stažení vlastního návrhu ────────────────────────────────────────────────
competitionRouter.delete("/teams/:teamId/competition/proposals/:id", async (c) => {
  const teamId = c.req.param("teamId");
  const proposalId = c.req.param("id");

  const res = await c.env.DB.prepare(
    `UPDATE competition_proposals SET status = 'withdrawn',
        closed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'), result_note = 'Navrhovatel návrh stáhl.'
      WHERE id = ? AND proposed_by_team_id = ? AND status = 'open'`
  ).bind(proposalId, teamId).run()
    .catch((e) => { logger.warn({ module: M }, "stažení návrhu", e); return null; });

  if (!res || (res.meta?.changes ?? 0) === 0) {
    return c.json({ error: "Návrh nejde stáhnout, buď není tvůj, nebo už se o něm hlasovalo." }, 409);
  }
  // Kauce propadá: stažení po rozjeté diskusi nesmí být zadarmo.
  return c.json({ ok: true });
});

// ── Admin ───────────────────────────────────────────────────────────────────
competitionRouter.post("/admin/competition/:leagueId/enable", async (c) => {
  // Zapíná se grémium celého okresu: řádek samosprávy a sazebník u řídící soutěže,
  // pokladna (dotace, startovné) u každé soutěže okresu zvlášť.
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  // Práh počítá lidské kluby celého okresu (přebor + III. třída).
  const humans = await countHumanClubs(c.env.DB, leagueId);
  const force = c.req.query("force") === "1";
  if (humans < MIN_HUMAN_CLUBS && !force) {
    return c.json({
      error: `Soutěž má jen ${humans} lidských klubů, potřeba je ${MIN_HUMAN_CLUBS}. Přepiš přes ?force=1.`,
    }, 400);
  }

  // Zapnutí uprostřed rozehrané sezóny nesmí stát kluby ani korunu. Startovné je
  // pro klub neutrální jen přes celou sezónu — zaplatí 15 000 a stejně tolik
  // ušetří na rozhodčích, které dosud platil sám. Kdo naskočí v půlce, už půlku
  // rozhodčích zaplatil ze svého, takže by na startovném prodělal.
  //
  // Vybere se proto až při nejbližším rolloveru, jako každou jinou sezónu.
  // Zbytek rozehrané sezóny financuje celý svazová dotace: odměny za umístění
  // v plné výši (vyplácejí se bez ohledu na to, kdy samospráva začala) plus
  // prémie a rozhodčí za zápasy, které ještě zbývají odehrát.
  const gameDate = await c.env.DB.prepare(
    "SELECT MAX(game_date) AS d FROM teams WHERE league_id = ?"
  ).bind(leagueId).first<{ d: string | null }>().then((r) => r?.d ?? new Date().toISOString())
    .catch((e) => { logger.warn({ module: M }, "herní datum soutěže", e); return new Date().toISOString(); });

  const { recordTransaction } = await import("../season/finance-processor");
  const perLeague: Array<{ leagueId: string; totalClubs: number; subsidy: number; entryFeesCollected: number }> = [];
  const rates = payableRules(DEFAULT_RULES, await u21StakesOn(c.env.DB, meta.season_number));
  let newSeason = true;

  for (const l of await districtLeagues(c.env.DB, leagueId)) {
    const lm = l.id === leagueId ? meta : await loadLeagueMeta(c.env.DB, l.id);
    if (!lm) continue;
    const teams = await countAllClubs(c.env.DB, l.id);
    const played = await playedMatches(c.env.DB, l.id);
    const { entryFee, subsidy, midSeason } = enableCost(teams, lm.level, played, rates);
    if (midSeason) newSeason = false;

    // U řídící soutěže je to řádek grémia, u III. třídy jen značka otevřené pokladny.
    await c.env.DB.prepare(
      `INSERT INTO competition_governance (league_id, enabled, enabled_from_season, original_name)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(league_id) DO UPDATE SET enabled = 1, enabled_from_season = COALESCE(competition_governance.enabled_from_season, excluded.enabled_from_season)`
    ).bind(l.id, lm.season_number, lm.name).run();

    if (l.id === leagueId) {
      // Sazebník pro rozehranou sezónu založíme výchozí, aby se dalo hned testovat.
      // Za normálního provozu vzniká výhradně při rolloveru. Je jeden za okres.
      const ruleFields = Object.keys(DEFAULT_RULES) as Array<keyof typeof DEFAULT_RULES>;
      const ruleCols = ["id", "league_id", "season_number", ...ruleFields, "subsidy_total"];
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO competition_rules (${ruleCols.join(", ")})
         VALUES (${ruleCols.map(() => "?").join(",")})`
      ).bind(
        crypto.randomUUID(), leagueId, meta.season_number,
        ...ruleFields.map((f) => DEFAULT_RULES[f]),
        subsidy,
      ).run();
    }

    await recordCompetitionEntry(c.env.DB, {
      leagueId: l.id, seasonNumber: lm.season_number, type: "subsidy", amount: subsidy,
      description: `Svazová dotace na ${lm.season_number}. sezónu`,
      gameDate, referenceId: `sub-${l.id}-${lm.season_number}`,
    });

    // Startovné se vybírá stejně jako při rolloveru — bez něj by pokladna vypadala
    // chudší, než ve skutečnosti bude, a rozpočtový strop by zbytečně kousal.
    // Uprostřed sezóny se nevybírá vůbec, přijde na řadu až rollover.
    const clubs = midSeason ? { results: [] as Array<{ id: string }> } : await c.env.DB.prepare(
      "SELECT id FROM teams WHERE league_id = ?"
    ).bind(l.id).all<{ id: string }>()
      .catch((e) => { logger.warn({ module: M }, "kluby soutěže", e); return { results: [] as Array<{ id: string }> }; });

    let collected = 0;
    for (const club of clubs.results) {
      const refId = `fee-${lm.season_number}-${club.id}`;
      const entry = await recordCompetitionEntry(c.env.DB, {
        leagueId: l.id, seasonNumber: lm.season_number, type: "entry_fee",
        amount: entryFee, description: "Startovné do soutěže",
        teamId: club.id, gameDate, referenceId: refId,
      });
      if (!entry.written) continue;   // už zaplaceno v dřívějším běhu
      collected++;
      await recordTransaction(
        c.env.DB, club.id, "competition_fee", -entryFee,
        `Startovné do soutěže (${lm.season_number}. sezóna)`, gameDate, refId,
      ).catch((e) => logger.warn({ module: M }, `startovné klubu ${club.id}`, e));
    }
    perLeague.push({ leagueId: l.id, totalClubs: teams, subsidy, entryFeesCollected: collected });
  }

  // Bez vyhlášených voleb by soutěž zůstala napořád bez vedení.
  const electionsOpened = await openElections(c.env.DB, leagueId, meta.season_number, gameDate, { newSeason });

  return c.json({
    ok: true, governingLeagueId: leagueId, humanClubs: humans,
    totalClubs: perLeague.reduce((s, l) => s + l.totalClubs, 0),
    subsidy: perLeague.reduce((s, l) => s + l.subsidy, 0),
    entryFeesCollected: perLeague.reduce((s, l) => s + l.entryFeesCollected, 0),
    electionsOpened,
    balance: await readBalance(c.env.DB, leagueId),
    leagues: perLeague,
  });
});

// ── Disciplinární rada ──────────────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/discipline", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  // Disciplinárka grémia okresu soudí kluby přeboru i III. třídy.
  const ids = await districtLeagueIds(c.env.DB, leagueId);
  const clubs = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.league_id,
            ${MANAGER_NAME("t.id")} AS manager_name,
            ${MANAGER_AVATAR("t.id")} AS manager_avatar,
            ${MANAGER_IS_AI("t.id")} AS manager_is_ai
       FROM teams t WHERE t.league_id IN (${sqlPlaceholders(ids)}) AND t.id NOT IN (${WAITING_TEAMS_SQL}) ORDER BY t.name`
  ).bind(...ids).all<{
    id: string; name: string; league_id: string; manager_name: string | null;
    manager_avatar: string | null; manager_is_ai: number | null;
  }>()
    .catch((e) => { logger.warn({ module: M }, "kluby soutěže", e); return { results: [] }; });

  // Důkazy se sbírají pro každý klub zvlášť — formulář pak nenabídne skutek,
  // který se nedá doložit. Hranice stavu hřiště je ta, kterou si soutěž odhlasovala,
  // okno „za sezónu" začíná podle soutěže, ve které klub hraje.
  const limitsByLeague = new Map<string, Awaited<ReturnType<typeof evidenceLimitsFor>>>();
  const targets = [];
  for (const club of clubs.results) {
    const clubLeagueId = club.league_id ?? leagueId;
    let limits = limitsByLeague.get(clubLeagueId);
    if (!limits) {
      limits = await evidenceLimitsFor(c.env.DB, clubLeagueId, meta.season_number);
      limitsByLeague.set(clubLeagueId, limits);
    }
    targets.push({
      teamId: club.id, teamName: club.name,
      managerName: club.manager_name,
      coachIsAi: club.manager_is_ai === 1,
      managerAvatar: safeJson(club.manager_avatar),
      evidence: await collectEvidence(c.env.DB, club.id, limits),
    });
  }

  const sanctions = await c.env.DB.prepare(
    `SELECT s.*, t.name AS team_name, ${MANAGER_NAME("s.team_id")} AS manager_name,
            ${MANAGER_IS_AI("s.team_id")} AS manager_is_ai
       FROM competition_sanctions s
       JOIN teams t ON t.id = s.team_id
      WHERE s.league_id = ? AND s.season_number = ?
      ORDER BY s.created_at DESC LIMIT 40`
  ).bind(leagueId, meta.season_number).all<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: M }, "seznam sankcí", e); return { results: [] }; });

  // OFFENCES má u hřiště výchozí třicítku. Hranice se ale hlasuje (okres Prachatice
  // má 80) a karta návrhu musí ukázat tu, podle které se důkaz opravdu sbírá.
  const pitchThreshold = (await evidenceLimitsFor(c.env.DB, leagueId, meta.season_number)).pitchThreshold;
  return c.json({
    offences: Object.values(OFFENCES).map((o) => ({
      kind: o.kind, label: o.label,
      evidenceLabel: o.kind === "pitch" ? pitchEvidenceLabel(pitchThreshold) : o.evidenceLabel,
      majority: o.majority, freeText: !!o.freeText,
    })),
    limits: { min: FINE_MIN, max: FINE_MAX, chairLimit: CHAIR_FINE_LIMIT },
    targets,
    sanctions: sanctions.results.map((s) => ({
      id: s.id, teamId: s.team_id, teamName: s.team_name, managerName: s.manager_name,
      coachIsAi: s.manager_is_ai === 1,
      kind: s.kind, amount: s.amount, reason: s.reason, evidence: s.evidence,
      issuedBy: s.issued_by, status: s.status, gameDate: s.game_date,
    })),
  });
});

/**
 * Stav hřišť soutěže — agenda disciplinárky, ne veřejný přehled.
 *
 * Sedí u týmu, ne u ligy, protože se musí ověřit, KDO se ptá. Stejný vzor jako
 * kniha sázek u komisaře pro integritu.
 */
competitionRouter.get("/teams/:teamId/competition/pitches", async (c) => {
  const teamId = c.req.param("teamId");

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const { muzeNaHriste, pitchOverview } = await import("../competition/compliance");
  if (!(await muzeNaHriste(c.env.DB, leagueId, teamId, meta.season_number))) {
    return c.json({ error: "Na stav hřišť vidí jen předseda disciplinární rady a prezident soutěže." }, 403);
  }

  return c.json(await pitchOverview(c.env.DB, leagueId, meta.season_number));
});

competitionRouter.post("/teams/:teamId/competition/sanctions", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ targetTeamId?: string; offence?: string; amount?: number; note?: string }>()
    .catch((e) => { logger.warn({ module: M }, "neplatné tělo návrhu na pokutu", e); return null; });
  if (!body?.targetTeamId || !body.offence) return c.json({ error: "Chybí klub nebo skutek" }, 400);

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  const voters = await voterStats(c.env.DB, leagueId);
  if (!voters.voters.includes(teamId)) {
    return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
  }
  if (body.targetTeamId === teamId) {
    return c.json({ error: "Návrh na pokutu pro vlastní klub podat nejde." }, 400);
  }

  const offence = OFFENCES[body.offence];
  if (!offence) return c.json({ error: "Neznámý skutek" }, 400);

  const amount = Math.round(Number(body.amount));
  if (!Number.isFinite(amount) || amount < FINE_MIN || amount > FINE_MAX) {
    return c.json({ error: `Pokuta musí být mezi ${FINE_MIN.toLocaleString("cs")} a ${FINE_MAX.toLocaleString("cs")} Kč.` }, 400);
  }

  const allowed = await canFine(c.env.DB, leagueId, body.targetTeamId, meta.season_number, body.offence);
  if (!allowed.ok) return c.json({ error: allowed.reason }, 409);

  // Bez důkazu se dá podat jen volná položka — a ta má tvrdší podmínky.
  let evidence: string | null = null;
  if (!offence.freeText) {
    const found = (await collectEvidence(c.env.DB, body.targetTeamId, await evidenceLimitsForTeam(c.env.DB, body.targetTeamId, leagueId, meta.season_number))).find((e) => e.kind === body.offence);
    if (!found) return c.json({ error: "Tenhle skutek se u toho klubu nedá doložit." }, 400);
    evidence = found.detail;
  } else if (!body.note || body.note.trim().length < 10) {
    return c.json({ error: "U nesportovního chování musíš napsat, co se stalo (aspoň 10 znaků)." }, 400);
  }

  const target = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?")
    .bind(body.targetTeamId).first<{ name: string }>().catch((e) => { logger.warn({ module: M }, "název klubu k pokutě", e); return null; });
  const gameDate = await currentGameDate(c.env.DB, teamId);
  const id = crypto.randomUUID();
  const reason = offence.freeText ? (body.note ?? "").slice(0, 200) : offence.label;

  await c.env.DB.prepare(
    `INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id,
       target_team_id, evidence, majority, quorum, opened_game_date, deposit)
     VALUES (?,?,?,'sanction','disciplinarni',?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    id, leagueId, meta.season_number,
    `Pokuta ${amount.toLocaleString("cs")} Kč: ${target?.name ?? "klub"} (${offence.label})`,
    reason,
    JSON.stringify({ offence: body.offence, amount, evidence, reason }),
    teamId, body.targetTeamId, evidence, offence.majority, 0.5, gameDate, PROPOSAL_DEPOSIT,
  ).run();

  const { recordTransaction } = await import("../season/finance-processor");
  await recordTransaction(
    c.env.DB, teamId, "competition_deposit", -PROPOSAL_DEPOSIT,
    "Kauce za návrh na pokutu", gameDate, `dep-${id}`,
  ).catch((e) => logger.warn({ module: M }, "stržení kauce", e));
  await recordCompetitionEntry(c.env.DB, {
    leagueId: await treasuryLeagueForTeam(c.env.DB, teamId, leagueId), seasonNumber: meta.season_number, type: "deposit",
    amount: PROPOSAL_DEPOSIT, description: "Kauce za návrh na pokutu",
    teamId, gameDate, referenceId: `dep-${id}`,
  });

  return c.json({ ok: true, id, evidence });
});

/** Obhajoba dotčeného klubu — visí nad hlasovacími tlačítky a jde do zápisu. */
competitionRouter.post("/teams/:teamId/competition/proposals/:id/defence", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ text?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo obhajoby", e); return null; });
  const text = (body?.text ?? "").trim().slice(0, 150);
  if (!text) return c.json({ error: "Obhajoba nesmí být prázdná." }, 400);

  const res = await c.env.DB.prepare(
    "UPDATE competition_proposals SET defence = ? WHERE id = ? AND target_team_id = ? AND status = 'open'"
  ).bind(text, c.req.param("id"), teamId).run()
    .catch((e) => { logger.warn({ module: M }, "zápis obhajoby", e); return null; });
  if (!res || (res.meta?.changes ?? 0) === 0) {
    return c.json({ error: "Obhajobu můžeš napsat jen k otevřenému návrhu, který se týká tvého klubu." }, 409);
  }
  return c.json({ ok: true, text });
});

/** Odvolání proti uložené pokutě — otevře nový bod na programu. */
competitionRouter.post("/teams/:teamId/competition/sanctions/:id/appeal", async (c) => {
  const teamId = c.req.param("teamId");
  const sanctionId = c.req.param("id");

  const s = await c.env.DB.prepare(
    "SELECT * FROM competition_sanctions WHERE id = ? AND team_id = ?"
  ).bind(sanctionId, teamId).first<{
    id: string; league_id: string; season_number: number; amount: number; reason: string; status: string;
  }>().catch((e) => { logger.warn({ module: M }, "sankce k odvolání", e); return null; });
  if (!s) return c.json({ error: "Taková pokuta u tvého klubu není." }, 404);
  if (s.status !== "issued") return c.json({ error: "Proti téhle pokutě se už odvolat nedá." }, 409);

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const id = crypto.randomUUID();
  // Odvolání projedná grémium okresu. Starší pokuta III. třídy z doby, kdy měla
  // vlastní grémium, visí pod jejím id, schůze ale zasedá jen u přeboru.
  const appealLeagueId = await governingLeagueId(c.env.DB, s.league_id);

  const { appealProposalText } = await import("../competition/discipline");
  const text = appealProposalText(s.amount, s.reason);
  await c.env.DB.prepare(
    `INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id,
       majority, quorum, opened_game_date, deposit)
     VALUES (?,?,?,'appeal','disciplinarni',?,?,?,?,?,?,?,0)`
  ).bind(
    id, appealLeagueId, s.season_number,
    text.title, text.body, JSON.stringify({ sanctionId: s.id }), teamId, 0.5, 0.5, gameDate,
  ).run();

  await c.env.DB.prepare("UPDATE competition_sanctions SET status = 'appealed', appeal_proposal_id = ? WHERE id = ?")
    .bind(id, sanctionId).run()
    .catch((e) => logger.warn({ module: M }, "označení sankce jako odvolané", e));

  // Odvolání je zadarmo — trestat obranu kaucí by bylo proti smyslu.
  return c.json({ ok: true, id });
});

/** Pokuta uložená předsedou disciplinární rady bez hlasování. */
competitionRouter.post("/teams/:teamId/competition/sanctions/direct", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ targetTeamId?: string; offence?: string; amount?: number; note?: string }>()
    .catch((e) => { logger.warn({ module: M }, "neplatné tělo návrhu na pokutu", e); return null; });
  if (!body?.targetTeamId || !body.offence) return c.json({ error: "Chybí klub nebo skutek" }, 400);

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const govDirect = await loadGovernance(c.env.DB, leagueId);
  if (!govDirect?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  // Prezident zastupuje neobsazenou disciplinární radu — nadřízenost v praxi.
  const act = await actsFor(c.env.DB, leagueId, teamId, "disciplinarni", meta.season_number);
  if (!act.ok) return c.json({ error: act.reason }, 403);

  const amount = Math.round(Number(body.amount));
  const chair = await canChairFine(c.env.DB, leagueId, teamId, body.targetTeamId, meta.season_number, amount, act.asPresident);
  if (!chair.ok) return c.json({ error: chair.reason }, 403);

  const allowed = await canFine(c.env.DB, leagueId, body.targetTeamId, meta.season_number, body.offence);
  if (!allowed.ok) return c.json({ error: allowed.reason }, 409);

  const offence = OFFENCES[body.offence];
  if (!offence) return c.json({ error: "Neznámý skutek" }, 400);

  let evidence: string | null = null;
  if (!offence.freeText) {
    const found = (await collectEvidence(c.env.DB, body.targetTeamId, await evidenceLimitsForTeam(c.env.DB, body.targetTeamId, leagueId, meta.season_number))).find((e) => e.kind === body.offence);
    if (!found) return c.json({ error: "Tenhle skutek se u toho klubu nedá doložit." }, 400);
    evidence = found.detail;
  }

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const id = await issueSanction(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, teamId: body.targetTeamId, amount,
    kind: body.offence, reason: offence.freeText ? (body.note ?? offence.label).slice(0, 200) : offence.label,
    evidence, issuedBy: "chair", issuedByTeamId: teamId, proposalId: null, gameDate,
  });
  if (!id) return c.json({ error: "Pokutu se nepodařilo uložit." }, 500);

  await c.env.DB.prepare(
    `UPDATE competition_officials SET used_fines = used_fines + 1
      WHERE league_id = ? AND role = ? AND team_id = ? AND season_number = ? AND status = 'active'`
  ).bind(leagueId, act.asPresident ? "predseda" : "disciplinarni", teamId, meta.season_number).run()
    .catch((e) => logger.warn({ module: M }, "čerpání pravomoci předsedy", e));

  return c.json({ ok: true, id });
});

// ── Komise rozhodčích ───────────────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/referees", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  // Pool se jinak zakládá až při delegaci. Bez tohohle by panel po rozšíření
  // listiny na 24 sudích ukazoval starých patnáct proti novému minimu osmnácti
  // a komisař by měl vyškrtávání zablokované, dokud neproběhne denní tick.
  const { ensureReferees } = await import("../referees/referee-generator");
  const roster = await ensureReferees(c.env.DB, meta.district)
    .catch((e) => { logger.warn({ module: M }, "doplnění okresní listiny", e); return []; });
  const missingLicence = roster.some((r) => !r.licence);
  const licensed = roster.length > 0 && (!missingLicence || await ensureLicences(c.env.DB, meta.district));
  const training = await refereeTraining(c as never, {
    leagueId, seasonNumber: meta.season_number, licensed,
    roster: licensed && missingLicence ? await ensureReferees(c.env.DB, meta.district) : roster,
  });

  const standings = await refereeStandings(c.env.DB, leagueId, meta.season_number, meta.district);
  const check = await canBanReferee(c.env.DB, leagueId, meta.season_number, meta.district);

  // Obsazení i stopky se váží ke KONKRÉTNÍMU kolu — tomu nejbližšímu, které už
  // má delegaci a ještě se nehrálo. Mimo sezónu žádné takové není a komisař
  // nemá do čeho mluvit.
  // Nejbližší obsazené kolo kterékoli soutěže grémia (přebor i III. třída).
  const round = await upcomingRound(c.env.DB, leagueId);
  // Stopka běží i mezi koly, kdy ještě není obsazeno. Bez toho by z listiny o svátcích zmizela.
  const next = round ? null : await nextRoundDraw(c.env.DB, leagueId, await latestGameDate(c.env.DB));
  const pauseWeek = round?.gameWeek ?? next?.gameWeek;
  const pauses = pauseWeek ? await activePauses(c.env.DB, leagueId, meta.season_number, pauseWeek) : [];
  const [delegation, volni, swaps, paused] = round
    ? await Promise.all([
      delegationOf(c.env.DB, round.calendarId, round.leagueId, meta.season_number),
      freeForRound(c.env.DB, leagueId, meta.season_number, meta.district, round),
      swapsInRound(c.env.DB, round.calendarId),
      pausedIds(c.env.DB, leagueId, meta.season_number, round.gameWeek),
    ])
    : [[], new Set<string>(), 0, new Set<string>()];

  const blocked = pauseBlock({
    hasRound: !!round, next, used: await pausesUsed(c.env.DB, leagueId, meta.season_number, training.act),
    check: round ? await canPauseReferee(c.env.DB, leagueId, meta.season_number, meta.district, round.gameWeek) : { ok: false },
  });

  const pauseOf = new Map(pauses.map((p) => [p.refereeId, p]));

  const [terms, window, termsUsed] = await Promise.all([
    activeU21Terms(c.env.DB, leagueId, meta.season_number),
    u21Window(c.env.DB, leagueId, meta.season_number),
    training.act ? u21TermsUsed(c.env.DB, leagueId, meta.season_number, training.act.teamId) : 0,
  ]);
  const termOf = new Map(terms.map(({ refereeId, ...term }) => [refereeId, term]));

  return c.json({
    minList: MIN_ACTIVE_REFEREES,
    canBan: check.ok, banReason: check.reason ?? null, usable: check.usable ?? standings.length,
    referees: standings.map((r) => ({
      ...r,
      paused: paused.has(r.refereeId),
      pausedUntil: pauseOf.get(r.refereeId)?.untilWeek ?? null,
      pausedFor: pauseOf.get(r.refereeId)?.reason ?? null,
      u21: termOf.get(r.refereeId) ?? null,
      ...training.byReferee.get(r.refereeId),
    })),
    training: training.summary,
    round: round && {
      calendarId: round.calendarId, gameWeek: round.gameWeek,
      matches: round.matches, scheduledAt: round.scheduledAt,
      leagueId: round.leagueId,
    },
    delegation,
    // Náhradníci: kdo v ten den nikde nepíská a není vyškrtnutý ani se stopkou.
    freeReferees: standings
      .filter((r) => volni.has(r.refereeId))
      .map((r) => ({
        refereeId: r.refereeId, name: r.name, archetype: r.archetype, avgGrade: r.avgGrade,
        licence: training.byReferee.get(r.refereeId)?.licence ?? null,
      })),
    swapsUsed: swaps,
    maxSwaps: MAX_SWAPS_PER_ROUND,
    pauseWeeks: PAUSE_WEEKS,
    maxPauses: MAX_PAUSES_PER_SEASON,
    minForRound: MIN_USABLE_FOR_ROUND,
    canPause: !blocked, pauseReason: blocked?.reason ?? null, pauseFrom: blocked?.from ?? null,
    u21: {
      blocked: await u21Block(c.env.DB, { leagueId, seasonNumber: meta.season_number, district: meta.district, used: termsUsed, window }),
      window, remaining: MAX_U21_TERMS_PER_SEASON - termsUsed, matches: U21_RETURN_MATCHES, grade: U21_RETURN_GRADE,
    },
  });
});

/** Kdo jedná za komisi rozhodčích: komisař, nebo prezident, který neobsazenou funkci zastupuje. */
interface CommissionerSeat { teamId: string; asPresident: boolean }

/** Kolik stopek už letos rozdal ten, kdo se na panel dívá. Pro ostatní kluby nula. */
async function pausesUsed(db: D1Database, leagueId: string, seasonNumber: number, seat: CommissionerSeat | null): Promise<number> {
  if (!seat) return 0;
  const row = await db.prepare(
    `SELECT used_ref_pause FROM competition_officials
      WHERE league_id = ? AND role = ? AND team_id = ? AND season_number = ? AND status = 'active'`
  ).bind(leagueId, seat.asPresident ? "predseda" : "rozhodcich", seat.teamId, seasonNumber).first<{ used_ref_pause: number }>()
    .catch((e) => { logger.warn({ module: M }, "rozdané stopky komisaře", e); return null; });
  return row?.used_ref_pause ?? 0;
}

interface CourseRow { referee_id: string; kind: CourseKind; status: string; change_by: number; ends_game_date: string }

/**
 * Školení a licence k listině. Důvěru a z ní spočítaný přínos kurzu dostane jen
 * ten, kdo v téhle gesci právě smí jednat, a to po ověření přihlášení: `teamId`
 * v adrese si může napsat kdokoli.
 */
async function refereeTraining(c: { env: Bindings; req: Request & { query: (k: string) => string | undefined } }, o: {
  leagueId: string; seasonNumber: number; licensed: boolean; roster: RefereeRow[];
}) {
  const db = c.env.DB;
  const teamId = c.req.query("teamId");
  const office = teamId && await ownsTeam(c as never, teamId)
    ? await actsFor(db, o.leagueId, teamId, "rozhodcich", o.seasonNumber) : null;
  const act: CommissionerSeat | null = teamId && office?.ok ? { teamId, asPresident: office.asPresident } : null;
  const userId = act ? await commissionerUser(db, act.teamId) : null;

  const [rules, spent, courses, trust] = await Promise.all([
    resolveRules(db, o.leagueId, o.seasonNumber),
    spentOnCourses(db, o.leagueId, o.seasonNumber),
    db.prepare(
      `SELECT referee_id, kind, status, change_by, ends_game_date FROM referee_courses
        WHERE league_id = ? AND (season_number = ? OR status = 'running')`
    ).bind(o.leagueId, o.seasonNumber).all<CourseRow>(),
    userId ? trustOf(db, userId) : null,
  ]);
  const courseOf = new Map(courses.results.map((r) => [r.referee_id, r]));

  const byReferee = new Map(o.roster.map((r) => {
    const course = courseOf.get(r.id);
    const opinion = trust?.get(r.id) ?? { trust: 0, reason: "" };
    return [r.id, {
      experience: r.experience, licence: r.licence ?? null, nextLicence: nextLicence(r),
      course: course ? {
        kind: course.kind, label: COURSES[course.kind]?.label ?? course.kind, status: course.status,
        change: course.change_by, endsAt: course.ends_game_date,
      } : null,
      ...(trust ? {
        trust: { value: opinion.trust, reason: opinion.reason, refuses: opinion.trust < TRUST_REFUSES },
        gains: Object.fromEntries((Object.keys(COURSES) as CourseKind[]).map((k) => [k, courseChange(k, r, opinion.trust)])),
      } : {}),
    }];
  }));

  return {
    byReferee, act,
    summary: {
      licensed: o.licensed, budget: rules.referee_training_budget, spent, price: COURSE_PRICE, days: COURSE_DAYS,
      maxRunning: MAX_RUNNING_COURSES, running: courses.results.filter((r) => r.status === "running").length,
      kinds: (Object.keys(COURSES) as CourseKind[]).map((kind) => ({ kind, label: COURSES[kind].label, gain: COURSES[kind].gain })),
    },
  };
}

type CommissionerAct =
  | { ok: true; leagueId: string; meta: LeagueMeta; userId: string }
  | { ok: false; status: 403 | 404; error: string };

/** Kdo a za kterou soutěž jedná jako komisař rozhodčích. Zastupující prezident smí totéž. */
async function commissionerAct(db: D1Database, teamId: string): Promise<CommissionerAct> {
  const leagueId = await leagueOfTeam(db, teamId);
  if (!leagueId) return { ok: false, status: 404, error: "Tým není v soutěži" };
  const meta = await loadLeagueMeta(db, leagueId);
  if (!meta) return { ok: false, status: 404, error: "Soutěž nenalezena" };
  if (!(await loadGovernance(db, leagueId))?.enabled) return { ok: false, status: 403, error: "Tahle soutěž zatím samosprávu nemá." };
  const act = await actsFor(db, leagueId, teamId, "rozhodcich", meta.season_number);
  if (!act.ok) return { ok: false, status: 403, error: act.reason ?? "Tuhle pravomoc má jen komisař rozhodčích." };
  const userId = await commissionerUser(db, teamId);
  if (!userId) return { ok: false, status: 403, error: "Tuhle pravomoc má jen komisař rozhodčích." };
  return { ok: true, leagueId, meta, userId };
}

competitionRouter.post("/teams/:teamId/competition/referee-courses", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ refereeId?: string; kind?: string }>()
    .catch((e) => { logger.warn({ module: M }, "neplatné tělo školení", e); return null; });
  if (!body?.refereeId || !body.kind) return c.json({ error: "Chybí rozhodčí nebo kurz" }, 400);

  const act = await commissionerAct(c.env.DB, teamId);
  if (!act.ok) return c.json({ error: act.error }, act.status);
  const rules = await resolveRules(c.env.DB, act.leagueId, act.meta.season_number);
  const treasury = (await treasuryStates(c.env.DB, act.meta, rules)).find((t) => t.leagueId === act.leagueId);

  const res = await orderCourse(c.env.DB, {
    leagueId: act.leagueId, district: act.meta.district, seasonNumber: act.meta.season_number,
    refereeId: body.refereeId, kind: body.kind as CourseKind, userId: act.userId, teamId,
    gameDate: await currentGameDate(c.env.DB, teamId),
    budget: rules.referee_training_budget, freeBalance: treasury?.free ?? 0,
  });
  return res.ok ? c.json({ ok: true, change: res.change, endsAt: res.endsAt }) : c.json({ error: res.reason }, 409);
});

/** Přeřazení na U21: přísnější než stopka, ale sudí si může návrat vypískat dřív. */
competitionRouter.post("/teams/:teamId/competition/referee-u21", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ refereeId?: string; note?: string }>()
    .catch((e) => { logger.warn({ module: M }, "neplatné tělo přeřazení na U21", e); return null; });
  if (!body?.refereeId) return c.json({ error: "Chybí rozhodčí" }, 400);
  const note = String(body.note ?? "").trim().slice(0, 200);
  if (note.length < 10) return c.json({ error: "Napiš důvod (aspoň 10 znaků). Uvidí ho celá soutěž." }, 400);

  const act = await commissionerAct(c.env.DB, teamId);
  if (!act.ok) return c.json({ error: act.error }, act.status);
  const res = await moveToU21(c.env.DB, {
    leagueId: act.leagueId, seasonNumber: act.meta.season_number, district: act.meta.district,
    refereeId: body.refereeId, reason: note, teamId, userId: act.userId, gameDate: await currentGameDate(c.env.DB, teamId),
  });
  return res.ok ? c.json(res) : c.json({ error: res.reason }, 409);
});

competitionRouter.post("/teams/:teamId/competition/referee-licences", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ refereeId?: string }>()
    .catch((e) => { logger.warn({ module: M }, "neplatné tělo licence", e); return null; });
  if (!body?.refereeId) return c.json({ error: "Chybí rozhodčí" }, 400);

  const act = await commissionerAct(c.env.DB, teamId);
  if (!act.ok) return c.json({ error: act.error }, act.status);
  const res = await grantLicence(c.env.DB, { refereeId: body.refereeId, district: act.meta.district, userId: act.userId });
  return res.ok ? c.json(res) : c.json({ error: res.reason }, 409);
});

/**
 * Výměna sudího na konkrétním zápase.
 *
 * Vlastní zápas se NEZAKAZUJE — komisař je manažer klubu a tohle je pravomoc se
 * zjevným střetem zájmů. Drží ji strop výměn na kolo a to, že je každá výměna
 * vidět i s tím, koho odvolala.
 */
competitionRouter.post("/teams/:teamId/competition/referee-swap", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ matchId?: string; refereeId?: string; note?: string }>()
    .catch((e) => { logger.warn({ module: M }, "neplatné tělo stížnosti na sudího", e); return null; });
  if (!body?.matchId || !body.refereeId) return c.json({ error: "Chybí zápas nebo rozhodčí" }, 400);
  const note = (body.note ?? "").trim();
  if (note.length < 10) {
    return c.json({ error: "Napiš důvod (aspoň 10 znaků). Uvidí ho celá soutěž." }, 400);
  }

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  const act = await actsFor(c.env.DB, leagueId, teamId, "rozhodcich", meta.season_number);
  if (!act.ok) return c.json({ error: act.reason }, 403);

  const round = await upcomingRound(c.env.DB, leagueId);
  if (!round) return c.json({ error: "Žádné obsazené kolo teď nečeká na výkop." }, 409);

  const zapas = (await delegationOf(c.env.DB, round.calendarId, round.leagueId, meta.season_number))
    .find((m) => m.matchId === body.matchId);
  if (!zapas) return c.json({ error: "Takový zápas v nejbližším kole není." }, 404);

  if (zapas.refereeId === body.refereeId) {
    return c.json({ error: "Tenhle sudí ten zápas už má." }, 409);
  }

  // Strop se počítá z už zapsaných výměn. Opravit vlastní výměnu proto jde
  // i po vyčerpání stropu — přepíše se řádek, nepřibude.
  if (!zapas.swapped && (await swapsInRound(c.env.DB, round.calendarId)) >= MAX_SWAPS_PER_ROUND) {
    return c.json({
      error: `V jednom kole smíš vyměnit nejvýš ${MAX_SWAPS_PER_ROUND} rozhodčí. Víc už by nebyl zásah, ale vlastní los.`,
    }, 409);
  }

  const volni = await freeForRound(c.env.DB, leagueId, meta.season_number, meta.district, round);
  if (!volni.has(body.refereeId)) {
    return c.json({
      error: "Tenhle sudí nastoupit nemůže. Píská ten den jinde, je vyškrtnutý, má stopku, je přeřazený na U21, nebo na tuhle soutěž nemá licenci.",
    }, 409);
  }

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const res = await swapReferee(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, round,
    matchId: zapas.matchId, fromRefereeId: zapas.refereeId, toRefereeId: body.refereeId,
    reason: note, teamId,
    ownMatch: zapas.homeTeamId === teamId || zapas.awayTeamId === teamId,
    gameDate,
  });
  if (!res.ok) return c.json({ error: res.reason }, 409);

  return c.json({ ok: true, gameWeek: round.gameWeek });
});

/**
 * Stopka na tři kola. Mírnější nástroj než vyškrtnutí — sudí se vrátí sám.
 */
competitionRouter.post("/teams/:teamId/competition/referee-pauses", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ refereeId?: string; note?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo stopky sudímu", e); return null; });
  if (!body?.refereeId) return c.json({ error: "Chybí rozhodčí" }, 400);
  const note = (body.note ?? "").trim();
  if (note.length < 10) {
    return c.json({ error: "Napiš důvod (aspoň 10 znaků). Uvidí ho celá soutěž." }, 400);
  }

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  const act = await actsFor(c.env.DB, leagueId, teamId, "rozhodcich", meta.season_number);
  if (!act.ok) return c.json({ error: act.reason }, 403);

  const role = act.asPresident ? "predseda" : "rozhodcich";
  const slot = await c.env.DB.prepare(
    `SELECT used_ref_pause FROM competition_officials
      WHERE league_id = ? AND role = ? AND team_id = ? AND season_number = ? AND status = 'active'`
  ).bind(leagueId, role, teamId, meta.season_number).first<{ used_ref_pause: number }>()
    .catch((e) => { logger.warn({ module: M }, "čerpání stopek komisaře", e); return null; });
  if (!slot) return c.json({ error: "Tuhle pravomoc má jen komisař rozhodčích." }, 403);

  if (slot.used_ref_pause >= MAX_PAUSES_PER_SEASON) {
    return c.json({ error: PAUSES_USED_UP }, 409);
  }

  const round = await upcomingRound(c.env.DB, leagueId);
  if (!round) {
    return c.json({ error: "Žádné kolo teď nečeká na výkop, stopka by neměla od čeho běžet." }, 409);
  }

  // Nejbližší kolo je už rozdelegované, takže stopka na něj nedosáhne — začíná
  // od dalšího. Kdo vadí právě v tomhle kole, se řeší výměnou, ne stopkou.
  const fromWeek = round.gameWeek + 1;

  const check = await canPauseReferee(
    c.env.DB, leagueId, meta.season_number, meta.district, fromWeek, body.refereeId,
  );
  if (!check.ok) return c.json({ error: check.reason }, 409);

  const standings = await refereeStandings(c.env.DB, leagueId, meta.season_number, meta.district);
  const ref = standings.find((r) => r.refereeId === body.refereeId);
  if (!ref) return c.json({ error: "Takový rozhodčí na listině není." }, 404);
  if (ref.banned) return c.json({ error: "Tenhle sudí je vyškrtnutý, stopka by byla k ničemu." }, 409);

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const done = await applyRefereePause(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, refereeId: ref.refereeId,
    fromWeek, reason: note, issuedByTeamId: teamId, gameDate,
  });
  if (!done) return c.json({ error: "Stopku se nepodařilo zapsat." }, 500);

  await c.env.DB.prepare(
    `UPDATE competition_officials SET used_ref_pause = used_ref_pause + 1
      WHERE league_id = ? AND role = ? AND team_id = ? AND season_number = ? AND status = 'active'`
  ).bind(leagueId, role, teamId, meta.season_number).run()
    .catch((e) => logger.warn({ module: M }, "čerpání stopek komisaře", e));

  return c.json({
    ok: true, fromWeek, untilWeek: fromWeek + PAUSE_WEEKS - 1,
    remaining: MAX_PAUSES_PER_SEASON - slot.used_ref_pause - 1,
  });
});

competitionRouter.post("/teams/:teamId/competition/referee-bans", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ refereeId?: string; note?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo vyškrtnutí sudího", e); return null; });
  if (!body?.refereeId) return c.json({ error: "Chybí rozhodčí" }, 400);

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  const voters = await voterStats(c.env.DB, leagueId);
  if (!voters.voters.includes(teamId)) {
    return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
  }

  const check = await canBanReferee(c.env.DB, leagueId, meta.season_number, meta.district);
  if (!check.ok) return c.json({ error: check.reason }, 409);

  const already = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM competition_proposals WHERE league_id = ? AND kind = 'referee_ban' AND status = 'open'"
  ).bind(leagueId).first<{ n: number }>().catch((e) => { logger.warn({ module: M }, "počet otevřených návrhů na vyškrtnutí sudího", e); return null; });
  if ((already?.n ?? 0) > 0) {
    return c.json({ error: "Jeden návrh na vyškrtnutí už na programu je." }, 409);
  }

  const standings = await refereeStandings(c.env.DB, leagueId, meta.season_number, meta.district);
  const ref = standings.find((r) => r.refereeId === body.refereeId);
  if (!ref) return c.json({ error: "Takový rozhodčí na listině není." }, 404);

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const id = crypto.randomUUID();
  const note = (body.note ?? "").slice(0, 200);

  await c.env.DB.prepare(
    `INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id,
       majority, quorum, opened_game_date, deposit, evidence)
     VALUES (?,?,?,'referee_ban','rozhodcich',?,?,?,?,?,?,?,?,?)`
  ).bind(
    id, leagueId, meta.season_number,
    `Vyškrtnutí rozhodčího ${ref.name} z listiny`,
    note, JSON.stringify({ refereeId: ref.refereeId, refereeName: ref.name, reason: note }),
    teamId, 2 / 3, 0.5, gameDate, PROPOSAL_DEPOSIT,
    ref.avgGrade !== null ? `Průměrná známka ${ref.avgGrade.toFixed(2)} z ${ref.matches} zápasů.` : null,
  ).run();

  const { recordTransaction } = await import("../season/finance-processor");
  await recordTransaction(
    c.env.DB, teamId, "competition_deposit", -PROPOSAL_DEPOSIT,
    "Kauce za návrh na vyškrtnutí rozhodčího", gameDate, `dep-${id}`,
  ).catch((e) => logger.warn({ module: M }, "stržení kauce", e));
  await recordCompetitionEntry(c.env.DB, {
    leagueId: await treasuryLeagueForTeam(c.env.DB, teamId, leagueId), seasonNumber: meta.season_number, type: "deposit",
    amount: PROPOSAL_DEPOSIT, description: "Kauce za návrh na vyškrtnutí rozhodčího",
    teamId, gameDate, referenceId: `dep-${id}`,
  });

  return c.json({ ok: true, id });
});

/**
 * Komisař rozhodčích škrtne sudího sám, bez hlasování.
 *
 * Sezónní strop tu vědomě NENÍ — stejně jako u vyškrtnutí hlasováním. Brzdou je
 * minimální velikost listiny a to, že komisaře stojí důvěru sudích.
 */
competitionRouter.post("/teams/:teamId/competition/referee-bans/direct", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ refereeId?: string; note?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo přímého vyškrtnutí sudího", e); return null; });
  if (!body?.refereeId) return c.json({ error: "Chybí rozhodčí" }, 400);
  const note = (body.note ?? "").trim();
  if (note.length < 10) {
    return c.json({ error: "Napiš důvod (aspoň 10 znaků). Uvidí ho celá soutěž." }, 400);
  }

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  // Neobsazenou komisi zastupuje prezident — čerpá ale vlastní počítadlo.
  const act = await actsFor(c.env.DB, leagueId, teamId, "rozhodcich", meta.season_number);
  if (!act.ok) return c.json({ error: act.reason }, 403);

  const slot = await c.env.DB.prepare(
    `SELECT used_ban FROM competition_officials
      WHERE league_id = ? AND role = ? AND team_id = ? AND season_number = ? AND status = 'active'`
  ).bind(leagueId, act.asPresident ? "predseda" : "rozhodcich", teamId, meta.season_number)
    .first<{ used_ban: number }>()
    .catch((e) => { logger.warn({ module: M }, "čerpání pravomoci komisaře", e); return null; });
  if (!slot) return c.json({ error: "Tuhle pravomoc má jen komisař rozhodčích." }, 403);

  const check = await canBanReferee(c.env.DB, leagueId, meta.season_number, meta.district);
  if (!check.ok) return c.json({ error: check.reason }, 409);

  const standings = await refereeStandings(c.env.DB, leagueId, meta.season_number, meta.district);
  const ref = standings.find((r) => r.refereeId === body.refereeId);
  if (!ref) return c.json({ error: "Takový rozhodčí na listině není." }, 404);

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const { applyRefereeBan } = await import("../competition/referee-bans");
  const done = await applyRefereeBan(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, refereeId: ref.refereeId,
    reason: note, source: "komise", proposalId: null, bannedByTeamId: teamId, gameDate,
  });
  if (!done) return c.json({ error: "Tenhle rozhodčí už letos vyškrtnutý je." }, 409);

  await c.env.DB.prepare(
    `UPDATE competition_officials SET used_ban = used_ban + 1
      WHERE league_id = ? AND role = ? AND team_id = ? AND season_number = ? AND status = 'active'`
  ).bind(leagueId, act.asPresident ? "predseda" : "rozhodcich", teamId, meta.season_number).run()
    .catch((e) => logger.warn({ module: M }, "čerpání pravomoci komisaře", e));

  return c.json({ ok: true });
});

// ── Dotace, ceny a půjčky ───────────────────────────────────────────────────
/**
 * Návrh na dotaci z pokladny.
 *
 * Strop je tvrdý: rozdat jde jen z VOLNÝCH peněz, tedy z toho, co zbyde po
 * dohrání rozehrané sezóny. Odměny za umístění se vyplácejí až po posledním
 * kole, takže část zůstatku je fakticky utracená — bez téhle kontroly by si
 * kluby rozdělily peníze, které pak budou chybět jim samotným.
 */
competitionRouter.post("/teams/:teamId/competition/grants", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{
    kind?: string; amount?: number; targetTeamId?: string; note?: string; forOwnClub?: boolean;
  }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo návrhu z pokladny", e); return null; });

  const kind = String(body?.kind ?? "") as GrantKind;
  const amount = Math.round(Number(body?.amount));
  if (!GRANT_LABEL[kind]) return c.json({ error: "Neznámý druh dotace." }, 400);
  // Žádost o dotaci pro vlastní klub: peníze jdou žadateli, o žádosti hlasuje zasedání
  // jako o každém návrhu. Bez důvodu ji nikdo nepodpoří, proto je povinný.
  const forOwnClub = body?.forOwnClub === true;
  if (body) body.targetTeamId = forOwnClub ? teamId : body.targetTeamId;
  if (forOwnClub && !OWN_GRANT_KINDS.includes(kind)) {
    return c.json({ error: "Pro vlastní klub jde žádat o dotaci na vybavení, na opravu hřiště nebo na cestovné." }, 400);
  }
  if (forOwnClub && (body?.note ?? "").trim().length < OWN_GRANT_NOTE_MIN) {
    return c.json({ error: "Napiš, na co přesně peníze potřebuješ. Bez důvodu žádost nikdo nepodpoří." }, 400);
  }
  const maxAmount = forOwnClub ? OWN_GRANT_MAX : GRANT_MAX;
  if (!Number.isFinite(amount) || amount < GRANT_MIN || amount > maxAmount) {
    return c.json({
      error: `Částka musí být mezi ${GRANT_MIN.toLocaleString("cs")} a ${maxAmount.toLocaleString("cs")} Kč.`,
    }, 400);
  }

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);

  const voters = await voterStats(c.env.DB, leagueId);
  if (!voters.voters.includes(teamId)) {
    return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
  }

  const uzMam = await otevrenyNavrhVGesci(c.env.DB, leagueId, teamId, "hospodarska", meta.season_number);
  if (uzMam) {
    return c.json({
      error: `U generálního sekretáře už na programu návrh máš: „${uzMam}". Počkej, až se projedná, nebo ho stáhni.`,
    }, 409);
  }

  // Půjčka jen klubu v mínusu, cílené dotace potřebují cíl.
  const cileno = kind === "loan" || kind === "travel" || kind === "award";
  if (cileno && !body?.targetTeamId) return c.json({ error: "Chybí klub, kterému to má jít." }, 400);
  if (body?.targetTeamId && !voters.voters.includes(body.targetTeamId)) {
    const districtIds = await districtLeagueIds(c.env.DB, leagueId);
    const inDistrict = await c.env.DB.prepare(
      `SELECT 1 FROM teams WHERE id = ? AND league_id IN (${sqlPlaceholders(districtIds)})`
    ).bind(body.targetTeamId, ...districtIds).first()
      .catch((e) => { logger.warn({ module: M }, "klub v soutěži", e); return null; });
    if (!inDistrict) return c.json({ error: "Takový klub v soutěži není." }, 404);
  }

  // Dotaci odhlasuje grémium okresu, vyplácí ji ale pokladna soutěže, ve které
  // klub hraje (grants.ts). Strop proto musí vyjít každé pokladně, která bude platit.
  const rules = await resolveRules(c.env.DB, leagueId, meta.season_number);
  // Pravidlo grémia „žádost o dotaci jen jednou za sezónu“ (competition/grants.ts).
  if (isSelfGrant(teamId, { forOwnClub, kind, targetTeamId: body?.targetTeamId })) {
    const blocked = await ownGrantRequestBlocked(c.env.DB, { teamId, seasonNumber: meta.season_number, rules });
    if (blocked) return c.json({ error: blocked }, 409);
  }
  const treasuries = await treasuryStates(c.env.DB, meta, rules);
  const needs = new Map<string, number>();
  if (kind === "award" || kind === "surplus") {
    // Ceny a přebytek se vyplácejí na konci sezóny v každé soutěži zvlášť
    // z její vlastní pokladny (season-grants.ts).
    for (const t of treasuries) needs.set(t.leagueId, amount);
  } else {
    const { prijemci } = await import("../competition/grants");
    const payments = await prijemci(c.env.DB, {
      leagueId, kind, amount, targetTeamId: body?.targetTeamId ?? null,
      pitchThreshold: rules.min_pitch_condition > 0 ? rules.min_pitch_condition : 30,
    });
    for (const p of payments) {
      const payer = await treasuryLeagueForTeam(c.env.DB, p.teamId, leagueId, true);
      needs.set(payer, (needs.get(payer) ?? 0) + p.amount);
    }
    // Dnes by ji nikdo nedostal (třeba všechna hřiště jsou v pořádku): strop se
    // hlídá aspoň u pokladny grémia, jako dřív.
    if (needs.size === 0) needs.set(leagueId, amount);
  }
  for (const [payer, need] of needs) {
    const t = treasuries.find((x) => x.leagueId === payer);
    const free = t?.free ?? 0;
    if (need > free) {
      const which = treasuries.length > 1 && t?.name ? ` v pokladně ${t.name}` : "";
      return c.json({
        error: `Na tohle soutěž nemá. Volných peněz je${which} ${Math.max(0, free).toLocaleString("cs")} Kč, `
          + "zbytek pokladny padne na odměny rozehrané sezóny.",
      }, 400);
    }
  }
  if (kind === "loan" && body?.targetTeamId) {
    const t = await c.env.DB.prepare("SELECT budget, name FROM teams WHERE id = ?")
      .bind(body.targetTeamId).first<{ budget: number; name: string }>().catch((e) => { logger.warn({ module: M }, "rozpočet a název klubu pro půjčku", e); return null; });
    if (!t) return c.json({ error: "Takový klub v soutěži není." }, 404);
    if (t.budget >= 0) {
      return c.json({ error: `${t.name} v mínusu není. Půjčka je pro kluby v nouzi.` }, 400);
    }
  }

  const cil = body?.targetTeamId
    ? await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?")
        .bind(body.targetTeamId).first<{ name: string }>().catch((e) => { logger.warn({ module: M }, "název cílového klubu", e); return null; })
    : null;

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const id = crypto.randomUUID();
  const proposalTitle = forOwnClub
    ? `${OWN_GRANT_TITLE[kind]}: ${amount.toLocaleString("cs")} Kč pro ${cil?.name ?? "klub"}`
    : `${GRANT_LABEL[kind]}: ${amount.toLocaleString("cs")} Kč`
      + (cil ? ` ${cil.name}` : kind === "pitch" ? " klubům pod hranicí" : " rovným dílem");

  await c.env.DB.prepare(
    `INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id,
       target_team_id, majority, quorum, opened_game_date, deposit, effective_from_season)
     VALUES (?,?,?,'grant','hospodarska',?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    id, leagueId, meta.season_number, proposalTitle, (body?.note ?? "").slice(0, 500),
    JSON.stringify({ grantKind: kind, amount, targetTeamId: body?.targetTeamId ?? null, ...(forOwnClub ? { request: true } : {}) }),
    teamId, body?.targetTeamId ?? null, 0.5, 0.5, gameDate, PROPOSAL_DEPOSIT,
    kind === "award" || kind === "surplus" ? meta.season_number : null,
  ).run();

  const { recordTransaction } = await import("../season/finance-processor");
  await recordTransaction(
    c.env.DB, teamId, "competition_deposit", -PROPOSAL_DEPOSIT,
    "Kauce za návrh na dotaci", gameDate, `dep-${id}`,
  ).catch((e) => logger.warn({ module: M }, "stržení kauce", e));
  await recordCompetitionEntry(c.env.DB, {
    leagueId: await treasuryLeagueForTeam(c.env.DB, teamId, leagueId), seasonNumber: meta.season_number, type: "deposit",
    amount: PROPOSAL_DEPOSIT, description: "Kauce za podaný návrh",
    teamId, gameDate, referenceId: `dep-${id}`,
  });

  return c.json({ ok: true, id });
});

/** Co všechno jde z pokladny rozdat a kolik na to je. */
competitionRouter.get("/teams/:teamId/competition/grants", async (c) => {
  const teamId = c.req.param("teamId");
  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const rules = await resolveRules(c.env.DB, leagueId, meta.season_number);
  // Volné peníze pokladny vlastní soutěže klubu: z ní se jejím klubům vyplácí.
  // Zavřená pokladna III. třídy neplatí nic, za ni platí pokladna grémia.
  const ownLeagueId = await treasuryLeagueForTeam(c.env.DB, teamId, leagueId, true);
  const ownMeta = ownLeagueId === leagueId ? meta : (await loadLeagueMeta(c.env.DB, ownLeagueId)) ?? meta;
  const teamsInLeague = await countAllClubs(c.env.DB, ownLeagueId);
  const played = await playedMatches(c.env.DB, ownLeagueId);
  const free = freeBalance(
    await readBalance(c.env.DB, ownLeagueId), payableRules(rules, await u21StakesOn(c.env.DB, meta.season_number)),
    teamsInLeague, ownMeta.level, played,
  );

  // Dotace grémia okresu jde klubům přeboru i III. třídy.
  const districtIds = await districtLeagueIds(c.env.DB, leagueId);
  const kluby = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.budget,
            (SELECT s.pitch_condition FROM stadiums s WHERE s.team_id = t.id) AS pitch,
            ${MANAGER_NAME("t.id")} AS manager_name,
            ${MANAGER_IS_AI("t.id")} AS manager_is_ai
       FROM teams t
      WHERE t.league_id IN (${sqlPlaceholders(districtIds)}) AND t.team_type = 'senior' AND t.parent_team_id IS NULL
      ORDER BY t.name`
  ).bind(...districtIds).all<{
    id: string; name: string; budget: number; pitch: number | null; manager_name: string | null;
    manager_is_ai: number | null;
  }>().catch((e) => { logger.warn({ module: M }, "kluby pro dotaci", e); return { results: [] }; });

  const prah = rules.min_pitch_condition > 0 ? rules.min_pitch_condition : 30;
  return c.json({
    freeBalance: Math.max(0, free),
    min: GRANT_MIN, max: GRANT_MAX, surplusMaxPct: SURPLUS_MAX_PCT,
    ownMax: OWN_GRANT_MAX, ownNoteMin: OWN_GRANT_NOTE_MIN, ownKinds: OWN_GRANT_KINDS,
    // Grémium odsouhlasilo „jen jednou za sezónu“ a klub už letos žádal: formulář žádost nenabídne.
    ownBlocked: await ownGrantRequestBlocked(c.env.DB, { teamId, seasonNumber: meta.season_number, rules }),
    kinds: (Object.keys(GRANT_LABEL) as GrantKind[]).map((k) => ({
      kind: k, label: GRANT_LABEL[k],
      targeted: k === "loan" || k === "travel" || k === "award",
      seasonEnd: k === "award" || k === "surplus",
    })),
    teams: kluby.results.map((t) => ({
      teamId: t.id, teamName: t.name, managerName: t.manager_name,
      coachIsAi: t.manager_is_ai === 1,
      vMinusu: t.budget < 0,
      hristePodHranici: t.pitch !== null && t.pitch < prah,
    })),
    pitchThreshold: prah,
  });
});

// ── Sponzor ─────────────────────────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/sponsor", async (c) => {
  // Sponzora vybírá grémium okresu a přejmenovává se jen řídící soutěž.
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const gov = await loadGovernance(c.env.DB, leagueId);
  const { listOffers } = await import("../competition/sponsors");
  const offers = await listOffers(c.env.DB, leagueId, meta.season_number);
  const president = await presidentOf(c.env.DB, leagueId, meta.season_number);

  return c.json({
    // Kdo smí nabídku předložit hlasování: prezident soutěže. Neobsazenou funkci
    // nikdo nezastupuje, aby se sponzor nedal protlačit potichu — pak smí každý.
    gatekeeperTeamId: president?.teamId ?? null,
    current: gov?.sponsor_name
      ? {
          name: gov.sponsor_name,
          amount: gov.sponsor_amount,
          satisfaction: gov.sponsor_satisfaction,
          untilSeason: gov.sponsor_until_season,
          originalName: gov.original_name,
        }
      : null,
    offers,
  });
});

/** Předložení nabídky hlasování. Přijetí samo probíhá až na zasedání. */
competitionRouter.post("/teams/:teamId/competition/sponsor-offers/:id/propose", async (c) => {
  const teamId = c.req.param("teamId");
  const offerId = c.req.param("id");

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  const gov = await loadGovernance(c.env.DB, leagueId);
  if (!gov?.enabled) return c.json({ error: "Tahle soutěž zatím samosprávu nemá." }, 403);
  if (gov.sponsor_name) {
    return c.json({ error: `Soutěž už sponzora má ${gov.sponsor_name}.` }, 409);
  }

  const voters = await voterStats(c.env.DB, leagueId);
  if (!voters.voters.includes(teamId)) {
    return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
  }

  const president = await presidentOf(c.env.DB, leagueId, meta.season_number);
  if (president && president.teamId !== teamId) {
    return c.json({ error: "Sponzorské nabídky předkládá hlasování prezident soutěže." }, 403);
  }

  const already = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM competition_proposals WHERE league_id = ? AND kind = 'sponsor' AND status = 'open'"
  ).bind(leagueId).first<{ n: number }>().catch((e) => { logger.warn({ module: M }, "počet otevřených návrhů sponzora", e); return null; });
  if ((already?.n ?? 0) > 0) {
    return c.json({ error: "O jedné nabídce se už hlasuje." }, 409);
  }

  const offer = await c.env.DB.prepare(
    "SELECT name, amount, seasons, tier, conditions FROM competition_sponsor_offers WHERE id = ? AND league_id = ? AND status = 'open'"
  ).bind(offerId, leagueId)
    .first<{ name: string; amount: number; seasons: number; tier: string; conditions: string }>()
    .catch((e) => { logger.warn({ module: M }, "nabídka", e); return null; });
  if (!offer) return c.json({ error: "Taková nabídka není ve hře." }, 404);

  const { sponzorovanyNazev } = await import("../competition/sponsors");
  const gameDate = await currentGameDate(c.env.DB, teamId);
  const id = crypto.randomUUID();

  await c.env.DB.prepare(
    `INSERT INTO competition_proposals
      (id, league_id, season_number, kind, gesce, title, body, payload, proposed_by_team_id,
       majority, quorum, opened_game_date, deposit, evidence)
     VALUES (?,?,?,'sponsor','soutez',?,?,?,?,?,?,?,0,?)`
  ).bind(
    id, leagueId, meta.season_number,
    `Přijetí sponzora ${offer.name}, soutěž se přejmenuje na „${sponzorovanyNazev(offer.name)}"`,
    `${offer.amount.toLocaleString("cs")} Kč za sezónu na ${offer.seasons} `
      + `${offer.seasons === 1 ? "sezónu" : offer.seasons <= 4 ? "sezóny" : "sezón"}.`,
    JSON.stringify({ offerId, name: offer.name, amount: offer.amount, seasons: offer.seasons }),
    teamId, 2 / 3, 0.5, gameDate,
    offer.conditions,
  ).run();

  return c.json({ ok: true, id });
});

// ── Pravomoci prezidenta ────────────────────────────────────────────────────
competitionRouter.post("/teams/:teamId/competition/officials/:role/suspend", async (c) => {
  const teamId = c.req.param("teamId");
  const role = c.req.param("role");
  const body = await c.req.json<{ reason?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo odvolání z funkce", e); return null; });
  const reason = (body?.reason ?? "").trim();
  if (reason.length < 10) {
    return c.json({ error: "Napiš, proč mu pravomoc bereš (aspoň 10 znaků). Uvidí to celé grémium." }, 400);
  }

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const out = await suspendOfficial(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, presidentTeamId: teamId,
    role: role as never, reason, gameDate,
  });
  if (!out.ok) return c.json({ error: out.reason }, 403);
  return c.json({ ok: true, proposalId: out.proposalId });
});

/**
 * Demise. Bez hlasování a hned — jen ten, kdo funkci sám zastává.
 *
 * Kdo rezignuje ve chvíli, kdy už se o jeho odvolání hlasuje, odchází se stejným
 * postihem jako odvolaný; odpověď to říká na rovinu, ať to hráč vidí i potom.
 */
competitionRouter.post("/teams/:teamId/competition/officials/:role/resign", async (c) => {
  const teamId = c.req.param("teamId");
  const role = c.req.param("role") as OfficialRole;

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const gameDate = await currentGameDate(c.env.DB, teamId);
  const out = await resignOfficial(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, teamId, role, gameDate,
  });
  if (!out.ok) return c.json({ error: out.reason }, 403);
  return c.json({ ok: true, jakoOdvolani: !!out.jakoOdvolani });
});

// ── Kabinet — interní vlákno vedení ─────────────────────────────────────────
// Čte i píše JEN ten, kdo v soutěži zastává funkci. Pozastavený předseda přístup
// neztrácí — dokud ho kluby neodvolají, do vedení pořád patří.
competitionRouter.get("/teams/:teamId/competition/board", async (c) => {
  const teamId = c.req.param("teamId");
  // Neveřejné vlákno — čte ho jen majitel klubu, který v grémiu sedí.
  if (!(await ownsTeam(c as never, teamId))) return c.json({ error: "Přístup odepřen" }, 403);
  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  // Nástěnku vidí každý klub soutěže, kabinet jen ten, kdo v grémiu sedí,
  // a vzkazy odboru jen jeho předseda, prezident a odesílatel.
  const seat = await seatOf(c.env.DB, leagueId, teamId, meta.season_number);
  const publicMessages = await listMessages(c.env.DB, leagueId, "verejne");
  const voters = await voterStats(c.env.DB, leagueId);
  const humans = await countHumanClubs(c.env.DB, leagueId);

  const inbox: Record<string, unknown[]> = {};
  for (const role of rolesFor(humans)) {
    inbox[role] = await listForRole(c.env.DB, {
      leagueId, role, viewerTeamId: teamId,
      viewerSeesAll: seat?.role === "predseda" || seat?.role === role,
    });
  }

  const base = {
    publicMessages, inbox,
    canPost: voters.voters.includes(teamId),
    maxLength: BOARD_MESSAGE_MAX,
  };

  if (!seat) return c.json({ ...base, seat: null, messages: [], unread: 0 });

  const messages = await listMessages(c.env.DB, leagueId, "kabinet");
  const unread = await unreadCount(c.env.DB, leagueId, teamId);
  await markRead(c.env.DB, leagueId, teamId);

  return c.json({ ...base, seat, messages, unread });
});

competitionRouter.post("/teams/:teamId/competition/board", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ text?: string; scope?: string; targetRole?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo vzkazu na nástěnku", e); return null; });
  const text = (body?.text ?? "").trim();
  if (!text) return c.json({ error: "Zpráva nesmí být prázdná." }, 400);
  const scope = body?.scope === "verejne" ? "verejne"
    : body?.scope === "odbor" ? "odbor" : "kabinet";
  const targetRole = body?.targetRole as OfficialRole | undefined;

  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const seat = await seatOf(c.env.DB, leagueId, teamId, meta.season_number);
  if (scope === "kabinet" && !seat) {
    return c.json({ error: "Do kabinetu píše jen vedení soutěže." }, 403);
  }
  if (scope === "verejne" || scope === "odbor") {
    // Na nástěnku i odboru píše každý klub s hlasovacím právem — stížnost je jeho
    // zbraň, i když v grémiu nesedí. AI kluby se do soutěže nepletou.
    const voters = await voterStats(c.env.DB, leagueId);
    if (!voters.voters.includes(teamId)) {
      return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
    }
  }
  if (scope === "odbor") {
    const humans = await countHumanClubs(c.env.DB, leagueId);
    if (!targetRole || !rolesFor(humans).includes(targetRole)) {
      return c.json({ error: "Takový odbor v téhle soutěži není." }, 400);
    }
  }

  const who = await c.env.DB.prepare(
    `SELECT t.name AS team_name, ${MANAGER_NAME("t.id")} AS manager_name
       FROM teams t WHERE t.id = ?`
  ).bind(teamId).first<{ team_name: string; manager_name: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "jméno pisatele", e); return null; });

  const id = await postMessage(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, teamId,
    senderName: who?.manager_name ?? "neznámý trenér",
    teamName: who?.team_name ?? "klub", scope, seat,
    targetRole: scope === "odbor" ? targetRole : null,
    body: text,
  });
  if (!id) return c.json({ error: "Zprávu se nepodařilo uložit." }, 500);
  return c.json({ ok: true, id });
});

// ── Volby předsedů ──────────────────────────────────────────────────────────
competitionRouter.get("/competition/:leagueId/elections", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const rows = await c.env.DB.prepare(
    `SELECT e.*, t.name AS winner_name, ${MANAGER_NAME("e.winner_team_id")} AS winner_manager
       FROM competition_elections e
       LEFT JOIN teams t ON t.id = e.winner_team_id
      WHERE e.league_id = ? AND e.season_number = ?
      ORDER BY CASE WHEN e.status = 'open' THEN 0 ELSE 1 END, e.role`
  ).bind(leagueId, meta.season_number).all<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: M }, "seznam voleb", e); return { results: [] }; });

  const ids = rows.results.map((r) => r.id as string);
  // Kandidují TRENÉŘI, ne kluby — klub je jen adresa, na které se dá zastihnout.
  // V datech zůstává klíčem team_id (jeden trenér = jeden klub), zobrazuje se jméno.
  const candidates: Record<string, Array<{ teamId: string; teamName: string; managerName: string | null }>> = {};
  if (ids.length > 0) {
    const cr = await c.env.DB.prepare(
      `SELECT c.election_id, c.team_id, t.name AS team_name,
              ${MANAGER_NAME("c.team_id")} AS manager_name
         FROM competition_candidacies c
         JOIN teams t ON t.id = c.team_id
        WHERE c.election_id IN (${ids.map(() => "?").join(",")}) AND c.withdrawn = 0
        ORDER BY manager_name, t.name`
    ).bind(...ids).all<{ election_id: string; team_id: string; team_name: string; manager_name: string | null }>()
      .catch((e) => { logger.warn({ module: M }, "kandidáti", e); return { results: [] }; });
    for (const r of cr.results) {
      (candidates[r.election_id] ??= []).push({
        teamId: r.team_id, teamName: r.team_name, managerName: r.manager_name,
      });
    }
  }

  // Účast: kolik klubů už hlasovalo. Číslo ano, jména ne — stejně jako u návrhů.
  // U uzavřené volby je v řádku, u otevřené se musí spočítat živě.
  const turnout: Record<string, number> = {};
  if (ids.length > 0) {
    const tr = await c.env.DB.prepare(
      `SELECT election_id, COUNT(*) AS n FROM competition_election_ballots
        WHERE election_id IN (${ids.map(() => "?").join(",")}) GROUP BY election_id`
    ).bind(...ids).all<{ election_id: string; n: number }>()
      .catch((e) => { logger.warn({ module: M }, "účast ve volbě", e); return { results: [] }; });
    for (const r of tr.results) turnout[r.election_id] = r.n;
  }

  // Vlastní hlas vidí jen ten, kdo ho odevzdal. Volba je tajná i po uzavření.
  const myTeam = await currentTeam(c as never);
  const myVote: Record<string, string> = {};
  if (myTeam && ids.length > 0) {
    const mv = await c.env.DB.prepare(
      `SELECT election_id, candidate_team_id FROM competition_election_ballots
        WHERE team_id = ? AND election_id IN (${ids.map(() => "?").join(",")})`
    ).bind(myTeam, ...ids).all<{ election_id: string; candidate_team_id: string }>()
      .catch((e) => { logger.warn({ module: M }, "můj hlas ve volbě", e); return { results: [] }; });
    for (const r of mv.results) myVote[r.election_id] = r.candidate_team_id;
  }

  return c.json({
    elections: rows.results.map((e) => ({
      id: e.id, role: e.role,
      roleLabel: ROLE_LABEL[e.role as OfficialRole] ?? e.role,
      status: e.status,
      winnerTeamId: e.winner_team_id, winnerName: e.winner_name,
      winnerManager: e.winner_manager,
      votesCast: turnout[e.id as string] ?? e.votes_cast,
      resultNote: e.result_note,
      candidates: candidates[e.id as string] ?? [],
      myVote: myVote[e.id as string] ?? null,
    })),
  });
});

competitionRouter.post("/teams/:teamId/competition/elections/:id/candidacy", async (c) => {
  const teamId = c.req.param("teamId");
  const electionId = c.req.param("id");

  const el = await c.env.DB.prepare(
    "SELECT league_id, role, season_number, status FROM competition_elections WHERE id = ?"
  ).bind(electionId).first<{ league_id: string; role: string; season_number: number; status: string }>()
    .catch((e) => { logger.warn({ module: M }, "volba", e); return null; });
  if (!el) return c.json({ error: "Volba nenalezena" }, 404);
  if (el.status !== "open") return c.json({ error: "Volba už je uzavřená." }, 409);
  // Stará volba III. třídy z doby jejího vlastního grémia se už nikdy neuzavře,
  // zasedá jen grémium okresu u přeboru. Propadne s koncem sezóny.
  if ((await governingLeagueId(c.env.DB, el.league_id)) !== el.league_id) {
    return c.json({ error: "Tuhle volbu už vede grémium okresu. Kandidovat můžeš ve volbách okresu." }, 409);
  }

  const check = await canRunFor(c.env.DB, el.league_id, teamId, el.role as OfficialRole, el.season_number);
  if (!check.ok) return c.json({ error: check.reason }, 403);

  await c.env.DB.prepare(
    `INSERT INTO competition_candidacies (id, election_id, team_id) VALUES (?,?,?)
     ON CONFLICT(election_id, team_id) DO UPDATE SET withdrawn = 0`
  ).bind(crypto.randomUUID(), electionId, teamId).run();

  await c.env.DB.prepare(
    "UPDATE competition_elections SET candidates = (SELECT COUNT(*) FROM competition_candidacies WHERE election_id = ? AND withdrawn = 0) WHERE id = ?"
  ).bind(electionId, electionId).run()
    .catch((e) => logger.warn({ module: M }, "počet kandidátů", e));

  return c.json({ ok: true });
});

competitionRouter.delete("/teams/:teamId/competition/elections/:id/candidacy", async (c) => {
  const electionId = c.req.param("id");
  // `AND withdrawn = 0` je podstatné: SQLite počítá řádky, které WHERE trefil,
  // ne ty, kde se hodnota změnila. Bez toho hlásilo druhé stažení „ok".
  const res = await c.env.DB.prepare(
    "UPDATE competition_candidacies SET withdrawn = 1 WHERE election_id = ? AND team_id = ? AND withdrawn = 0"
  ).bind(electionId, c.req.param("teamId")).run()
    .catch((e) => { logger.warn({ module: M }, "stažení kandidatury", e); return null; });
  if (!res || (res.meta?.changes ?? 0) === 0) return c.json({ error: "Kandidaturu nemáš podanou." }, 409);

  await c.env.DB.prepare(
    "UPDATE competition_elections SET candidates = (SELECT COUNT(*) FROM competition_candidacies WHERE election_id = ? AND withdrawn = 0) WHERE id = ?"
  ).bind(electionId, electionId).run()
    .catch((e) => logger.warn({ module: M }, "počet kandidátů po stažení", e));

  return c.json({ ok: true });
});

competitionRouter.post("/teams/:teamId/competition/elections/:id/vote", async (c) => {
  const teamId = c.req.param("teamId");
  const electionId = c.req.param("id");
  const body = await c.req.json<{ candidateTeamId?: string }>().catch((e) => { logger.warn({ module: M }, "neplatné tělo hlasu ve volbě", e); return null; });
  if (!body?.candidateTeamId) return c.json({ error: "Chybí kandidát" }, 400);

  const el = await c.env.DB.prepare(
    "SELECT league_id, status FROM competition_elections WHERE id = ?"
  ).bind(electionId).first<{ league_id: string; status: string }>()
    .catch((e) => { logger.warn({ module: M }, "volba", e); return null; });
  if (!el) return c.json({ error: "Volba nenalezena" }, 404);
  if (el.status !== "open") return c.json({ error: "Volba už je uzavřená." }, 409);
  if ((await governingLeagueId(c.env.DB, el.league_id)) !== el.league_id) {
    return c.json({ error: "Tuhle volbu už vede grémium okresu. Hlasuj ve volbách okresu." }, 409);
  }

  const voters = await voterStats(c.env.DB, el.league_id);
  if (!voters.voters.includes(teamId)) {
    return c.json({ error: "Tvůj klub nemá v téhle soutěži hlasovací právo." }, 403);
  }

  const isCandidate = await c.env.DB.prepare(
    "SELECT 1 FROM competition_candidacies WHERE election_id = ? AND team_id = ? AND withdrawn = 0"
  ).bind(electionId, body.candidateTeamId).first()
    .catch((e) => { logger.warn({ module: M }, "ověření kandidáta", e); return null; });
  if (!isCandidate) return c.json({ error: "Tenhle klub ve volbě nekandiduje." }, 400);

  await c.env.DB.prepare(
    `INSERT INTO competition_election_ballots (id, election_id, team_id, candidate_team_id)
     VALUES (?,?,?,?)
     ON CONFLICT(election_id, team_id) DO UPDATE SET candidate_team_id = excluded.candidate_team_id,
       voted_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')`
  ).bind(crypto.randomUUID(), electionId, teamId, body.candidateTeamId).run();

  return c.json({ ok: true });
});

competitionRouter.get("/teams/:teamId/competition/candidacy-check", async (c) => {
  const teamId = c.req.param("teamId");
  const leagueId = await leagueOfTeam(c.env.DB, teamId);
  if (!leagueId) return c.json({ error: "Tým není v soutěži" }, 404);
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const humans = await countHumanClubs(c.env.DB, leagueId);
  const out: Record<string, { ok: boolean; reason?: string }> = {};
  for (const role of rolesFor(humans)) {
    const r = await canRunFor(c.env.DB, leagueId, teamId, role, meta.season_number);
    out[role] = { ok: r.ok, reason: r.reason };
  }
  return c.json({ roles: out });
});

competitionRouter.post("/admin/competition/:leagueId/elections", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);
  const gameDate = await c.env.DB.prepare("SELECT MAX(game_date) AS d FROM teams WHERE league_id = ?")
    .bind(leagueId).first<{ d: string | null }>().then((r) => r?.d ?? new Date().toISOString())
    .catch(() => new Date().toISOString());
  const opened = await openElections(c.env.DB, leagueId, meta.season_number, gameDate);
  return c.json({ ok: true, opened });
});

/**
 * Ruční svolání schůze. Za provozu ji spouští denní tick ve středu; tenhle
 * endpoint existuje pro ověřování a pro případ, kdy tick schůzi zmešká.
 * Idempotence je stejná jako u ticku — druhé volání týž herní den nic neudělá.
 */
/** Ruční vypsání sponzorských nabídek. Za provozu je vypisuje rollover. */
competitionRouter.post("/admin/competition/:leagueId/sponsor-offers", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const gameDate = await c.env.DB.prepare("SELECT MAX(game_date) AS d FROM teams WHERE league_id = ?")
    .bind(leagueId).first<{ d: string | null }>().then((r) => r?.d)
    .catch((e) => { logger.warn({ module: M }, "herní datum soutěže", e); return null; });

  const { generateOffers } = await import("../competition/sponsors");
  const humans = await countHumanClubs(c.env.DB, leagueId);
  const opened = await generateOffers(c.env.DB, {
    leagueId, district: meta.district, seasonNumber: meta.season_number,
    humanClubs: humans, gameDate: gameDate ?? new Date().toISOString(),
  });
  return c.json({ ok: true, opened });
});

/**
 * Doplacení sponzorského plnění za běžící sezónu. Sponzor schválený před opravou
 * 2026-11-04 za ni nezaplatil, protože se platilo jen při rolloveru. Idempotentní
 * stejným klíčem jako přijetí a rollover, druhé volání nic nepřipíše.
 */
competitionRouter.post("/admin/competition/:leagueId/sponsor-payment", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const gameDate = await c.env.DB.prepare("SELECT MAX(game_date) AS d FROM teams WHERE league_id = ?")
    .bind(leagueId).first<{ d: string | null }>().then((r) => r?.d)
    .catch((e) => { logger.warn({ module: M }, "herní datum soutěže", e); return null; });

  const { paySponsorSeason } = await import("../competition/sponsors");
  const out = await paySponsorSeason(c.env.DB, {
    leagueId, seasonNumber: meta.season_number, gameDate: gameDate ?? new Date().toISOString(),
  });
  const balance = await readBalance(c.env.DB, leagueId);
  return c.json({ ok: true, leagueId, seasonNumber: meta.season_number, ...out, balance });
});

/**
 * Přepíše článek o posledním zasedání podle aktuálního kódu.
 *
 * Zápis se generuje jednou, při zasedání. Když se text zlepší až potom — třeba
 * proto, že zvolení vedení má být událost a ne odrážka — starý článek by jinak
 * zůstal, jaký byl. Tohle ho přegeneruje ze živých dat: vítězové z tabulky
 * voleb, účast a pokladna ze zasedání.
 */
competitionRouter.post("/admin/competition/:leagueId/regenerate-minutes", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const meta = await loadLeagueMeta(c.env.DB, leagueId);
  if (!meta) return c.json({ error: "Soutěž nenalezena" }, 404);

  const meeting = await c.env.DB.prepare(
    `SELECT game_date, attendance, balance_after, summary, news_id
       FROM competition_meetings WHERE league_id = ? ORDER BY game_date DESC LIMIT 1`
  ).bind(leagueId).first<{
    game_date: string; attendance: string; balance_after: number;
    summary: string; news_id: string | null;
  }>().catch((e) => { logger.warn({ module: M }, "poslední zasedání", e); return null; });
  if (!meeting) return c.json({ error: "Tahle soutěž ještě nezasedala." }, 404);
  if (!meeting.news_id) return c.json({ error: "K zasedání není článek." }, 404);

  let items: Array<Record<string, unknown>> = [];
  try { const p = JSON.parse(meeting.summary || "[]"); if (Array.isArray(p)) items = p; }
  catch (e) { logger.warn({ module: M }, "zápis zasedání nejde přečíst", e); }

  const a = safeJson(meeting.attendance);
  const attendance = {
    voters: Number(a.voters) || 0,
    active: Number(a.active) || 0,
    quorum: Number(a.quorum) || 0,
  };

  // Vítěze bereme z tabulky voleb, ne ze staré podoby zápisu — ta jméno nemusí nést.
  const volby = await c.env.DB.prepare(
    `SELECT e.role, t.name AS team_name, ${MANAGER_NAME("e.winner_team_id")} AS manager_name
       FROM competition_elections e
       LEFT JOIN teams t ON t.id = e.winner_team_id
      WHERE e.league_id = ? AND e.season_number = ? AND e.closed_game_date = ?`
  ).bind(leagueId, meta.season_number, meeting.game_date).all<{
    role: string; team_name: string | null; manager_name: string | null;
  }>().catch((e) => { logger.warn({ module: M }, "vítězové voleb", e); return { results: [] }; });

  const { winnerLabel } = await import("../competition/officials");
  const podleRole = new Map(volby.results.map((r) => [
    r.role,
    r.team_name ? winnerLabel(r.manager_name, r.team_name) : null,
  ]));

  const obohacene = items.map((it) => {
    if (it.kind !== "election") return it;
    const role = String(it.role ?? "");
    return { ...it, zvolen: podleRole.get(role) ?? null, roleLabel: ROLE_LABEL[role as OfficialRole] ?? role };
  });

  const hlasovalo = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT b.team_id) AS n FROM competition_ballots b
       JOIN competition_proposals p ON p.id = b.proposal_id
      WHERE p.league_id = ? AND p.closed_game_date = ?`
  ).bind(leagueId, meeting.game_date).first<{ n: number }>().catch((e) => { logger.warn({ module: M }, "počet bodů zasedání", e); return null; });

  const { sestavZapis, mluvci, nactiProtiHlasy } = await import("../competition/minutes");
  const { redaktorProRubriku } = await import("../news/journalists");
  const redaktor = await redaktorProRubriku(c.env.DB, leagueId, "governance_minutes", meeting.game_date)
    .catch((e) => { logger.warn({ module: M }, "redaktor zápisu ze zasedání", e); return null; });

  const { headline, body } = sestavZapis(redaktor, {
    leagueId, leagueName: meta.name, seasonNumber: meta.season_number,
    gameDate: meeting.game_date,
    items: obohacene as never,
    attendance, hlasovalo: hlasovalo?.n ?? 0, balance: meeting.balance_after,
    protiHlasy: await nactiProtiHlasy(c.env.DB, leagueId, meeting.game_date),
    prezident: await mluvci(c.env.DB, leagueId, meta.season_number),
    // Jen co v článku už bylo, novější rozhodnutí patří do příštího zápisu.
    decisions: (await casesForNews(c.env.DB, { leagueId, seasonNumber: meta.season_number, gameDate: meeting.game_date }, CASE_RULES))
      .filter((d) => d.published).map((d) => d.text),
  });

  // `created_at` se posouvá schválně: článek má znovu vyplavat na čelo novin.
  await c.env.DB.prepare(
    `UPDATE news SET headline = ?, body = ?, created_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
      WHERE id = ?`
  ).bind(headline, body, meeting.news_id).run();

  return c.json({ ok: true, headline, body });
});

competitionRouter.post("/admin/competition/:leagueId/meeting", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const gameDate = await c.env.DB.prepare(
    "SELECT MAX(game_date) AS d FROM teams WHERE league_id = ?"
  ).bind(leagueId).first<{ d: string | null }>().then((r) => r?.d)
    .catch((e) => { logger.warn({ module: M }, "herní datum ligy", e); return null; });
  if (!gameDate) return c.json({ error: "Soutěž nemá herní datum" }, 400);

  const { runOneMeeting } = await import("../competition/meeting");
  const out = await runOneMeeting(c.env.DB, leagueId, gameDate);
  if (!out) {
    return c.json({ ok: true, held: false, reason: "Žádný bod na programu, nebo dnes už schůze proběhla." });
  }
  return c.json({ ok: true, held: true, ...out });
});

/**
 * Dopsání zasedání, které se nedokončilo.
 *
 * Návrhy se uzavřely a jejich důsledky platí, ale běh umřel dřív, než uložil
 * program — soutěž tak má rozhodnutí, o kterých se nikde nedočte. Skládá se
 * zpátky z návrhů podle `closed_game_date`, nic nepřehlasovává.
 */
competitionRouter.post("/admin/competition/:leagueId/rebuild-meeting", async (c) => {
  const leagueId = await governingLeagueId(c.env.DB, c.req.param("leagueId"));
  const gameDate = c.req.query("gameDate");
  if (!gameDate) return c.json({ error: "Chybí gameDate" }, 400);
  const notify = c.req.query("notify") === "1";

  const { rebuildMeeting } = await import("../competition/meeting");
  const out = await rebuildMeeting(c.env.DB, leagueId, gameDate, notify);
  if (!out) return c.json({ ok: true, rebuilt: false, reason: "K tomu dni není co dopsat." });
  return c.json({ ok: true, rebuilt: true, notified: notify, ...out });
});

export default competitionRouter;
