/**
 * Případy na stole funkcionářů: společná pravidla pro všechny funkce ve vedení soutěže.
 *
 * Případ vznikne sám ze hry nebo žádostí klubu. Rozhoduje o něm ten, kdo vede daný odbor, neobsazenou
 * funkci zastupuje prezident. O vlastním klubu a o klubu, se kterým má vyhrocený vztah, nerozhoduje
 * nikdo z nich sám. Na rozhodnutí jsou tři dny, potom platí výsledek, který druh případu určí předem.
 *
 * Co se stane po povolení a jak se to klubu napíše, dodá druh případu (`case-rules.ts`). Tabulka druhů
 * se předává jako argument: služby, které případy zakládají, berou tenhle modul a kruh by se nedal načíst.
 */

import { createNotification } from "../community/notifications";
import { gameExpiry } from "../lib/game-time";
import { logger } from "../lib/logger";
import { areClubsLinked } from "./club-links";
import { hasHeatedRelation } from "./conflict";
import { GESCE_ROLE, ROLE_LABEL, type Gesce } from "./defaults";
import { winnerLabel } from "./officials";

const M = "competition-cases";

/** Kolik dní po založení se smí rozhodnout. Uzavírá to ranní běh dne následujícího. */
export const CASE_DAYS = 3;
/** Zamítnutí se klubu musí vysvětlit. */
export const CASE_REASON_MIN = 10;
export const CASE_REASON_MAX = 200;
/** Jak dlouhý vzkaz smí klub k případu připsat. */
export const CASE_COMMENT_MAX = 200;
/** Kolik rozhodnutých případů se vypisuje. */
const DECIDED_SHOWN = 20;
const SEASON_OVER = "Sezóna skončila, žádost už neplatí.";

export type CaseKind = "u21_older_players";

type Department = Exclude<Gesce, "zadna">;

/** Který odbor o druhu rozhoduje. */
const CASE_DEPARTMENT: Record<CaseKind, Department> = { u21_older_players: "u21" };

/** Podmínka do WHERE každého zápisu, který povolení provede: případ (id z parametru) ještě čeká. */
export const CASE_OPEN_SQL = "EXISTS (SELECT 1 FROM competition_cases WHERE id = ? AND status = 'open')";

/** `closed` = nebylo už o čem rozhodovat. */
export type CaseStatus = "open" | "granted" | "rejected" | "closed";

export interface CompetitionCase {
  id: string;
  leagueId: string;
  seasonNumber: number;
  kind: CaseKind;
  department: Department;
  teamId: string;
  payload: Record<string, unknown>;
  clubComment: string | null;
  status: CaseStatus;
  openedGameDate: string;
  /** Poslední den, kdy se smí rozhodnout (YYYY-MM-DD). */
  decideBy: string;
  decidedGameDate: string | null;
  /** null = nerozhodl nikdo a platí výsledek po lhůtě. */
  decidedByTeamId: string | null;
  asPresident: boolean;
  reason: string | null;
}

/** Co povolení udělá. `ok: false` = už není co povolit, `note` je důvod pro klub. */
export type GrantPlan =
  | { ok: true; statements: D1PreparedStatement[]; details?: Record<string, unknown> }
  | { ok: false; note: string };

export interface CaseRule {
  /** Co platí, když do lhůty nikdo nerozhodne. */
  onTimeout: "granted" | "rejected";
  /**
   * Připraví, co klub žádal, sám nic nezapisuje. Zápisy proběhnou v jedné dávce s uzavřením případu a každý
   * musí mít podmínku `CASE_OPEN_SQL`. `details` se připíšou k podkladům případu.
   */
  grant: (db: D1Database, c: CompetitionCase, gameDate: string) => Promise<GrantPlan>;
  /** Oznámení klubu o výsledku. */
  notice: (c: CompetitionCase) => { title: string; body: string; url: string };
  /** Věta do Zpravodaje: co z rozhodnutí plyne. Kdo rozhodl a proč, se připíše samo. */
  line: (c: CompetitionCase, clubName: string) => string;
  /** Co z podkladů smí po rozhodnutí vidět všichni. */
  publicDetails: (details: Record<string, unknown>) => Record<string, unknown>;
}

export type CaseRules = Partial<Record<CaseKind, CaseRule>>;

interface CaseRow {
  id: string; league_id: string; season_number: number; kind: CaseKind; department: Department; team_id: string;
  payload: string; club_comment: string | null; status: CaseStatus; opened_game_date: string; decide_by: string;
  decided_game_date: string | null; decided_by_team_id: string | null; as_president: number; reason: string | null; reminded_gd: string | null;
}

function fromRow(row: CaseRow): CompetitionCase {
  return {
    id: row.id, leagueId: row.league_id, seasonNumber: row.season_number, kind: row.kind, department: row.department, teamId: row.team_id,
    payload: JSON.parse(row.payload) as Record<string, unknown>, clubComment: row.club_comment, status: row.status,
    openedGameDate: row.opened_game_date, decideBy: row.decide_by, decidedGameDate: row.decided_game_date,
    decidedByTeamId: row.decided_by_team_id, asPresident: row.as_president === 1, reason: row.reason,
  };
}

function ruleOf(rules: CaseRules, kind: CaseKind): CaseRule {
  const rule = rules[kind];
  if (!rule) throw new Error(`neznámý druh případu ${kind}`);
  return rule;
}

async function loadCase(db: D1Database, id: string): Promise<CompetitionCase | null> {
  const row = await db.prepare("SELECT * FROM competition_cases WHERE id = ?").bind(id).first<CaseRow>();
  return row ? fromRow(row) : null;
}

/** Založí případ. Vrací null, když pro stejný zdroj už jeden běží nebo je povolený. */
export async function openCase(db: D1Database, input: {
  leagueId: string; seasonNumber: number; kind: CaseKind; sourceKey: string; teamId: string;
  payload: Record<string, unknown>; clubComment?: string; gameDate: string;
}): Promise<{ id: string; decideBy: string } | null> {
  const id = crypto.randomUUID();
  const decideBy = gameExpiry(input.gameDate, CASE_DAYS).slice(0, 10);
  const res = await db.prepare(
    `INSERT INTO competition_cases
       (id, league_id, season_number, kind, department, source_key, team_id, payload, club_comment, opened_game_date, decide_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`
  ).bind(
    id, input.leagueId, input.seasonNumber, input.kind, CASE_DEPARTMENT[input.kind], input.sourceKey, input.teamId,
    JSON.stringify(input.payload), input.clubComment?.trim().slice(0, CASE_COMMENT_MAX) || null, input.gameDate, decideBy,
  ).run();
  return res.meta.changes > 0 ? { id, decideBy } : null;
}

/** Poslední případ daného druhu, který klub v sezóně měl. */
export async function latestCase(
  db: D1Database, q: { kind: CaseKind; teamId: string; seasonNumber: number },
): Promise<CompetitionCase | null> {
  const row = await db.prepare(
    "SELECT * FROM competition_cases WHERE team_id = ? AND kind = ? AND season_number = ? ORDER BY rowid DESC LIMIT 1"
  ).bind(q.teamId, q.kind, q.seasonNumber).first<CaseRow>();
  return row ? fromRow(row) : null;
}

/**
 * Kdo o případu rozhoduje: vedoucí odboru, a když ho odbor nemá nebo je ve střetu zájmů, prezident.
 * null = rozhodnout nesmí nikdo a platí výsledek po lhůtě. Pozastaveného vedoucího nikdo nezastupuje,
 * stejně jako u ostatních pravomocí (`actsFor`).
 */
export async function caseDecider(
  db: D1Database, c: Pick<CompetitionCase, "leagueId" | "seasonNumber" | "department" | "teamId">,
): Promise<{ teamId: string; asPresident: boolean } | null> {
  const role = GESCE_ROLE[c.department];
  const officials = (await db.prepare(
    `SELECT role, team_id, status FROM competition_officials
      WHERE league_id = ? AND season_number = ? AND role IN (?, 'predseda') AND status IN ('active','suspended')`
  ).bind(c.leagueId, c.seasonNumber, role).all<{ role: string; team_id: string; status: string }>()).results;
  // Druhý klub stejného majitele je pořád jeho klub.
  const impartial = async (teamId: string) => teamId !== c.teamId
    && !(await areClubsLinked(db, teamId, c.teamId)) && !(await hasHeatedRelation(db, teamId, c.teamId));

  const head = officials.find((o) => o.role === role);
  if (head?.status === "suspended") return null;
  if (head && await impartial(head.team_id)) return { teamId: head.team_id, asPresident: false };
  const president = officials.find((o) => o.role === "predseda" && o.status === "active");
  return president && await impartial(president.team_id) ? { teamId: president.team_id, asPresident: true } : null;
}

interface Verdict {
  /** `closed` = nestane se nic, `reason` říká klubu proč. */
  outcome: "granted" | "rejected" | "closed";
  /** null = nerozhodl nikdo, platí výsledek po lhůtě. */
  decider: { teamId: string; asPresident: boolean } | null;
  reason: string | null;
  gameDate: string;
}

/**
 * Uzavře případ a v téže dávce provede následek povolení. Utnutý běh nebo výpadek databáze tak nechá
 * případ na stole celý, a dva souběžné běhy ho neprovedou dvakrát: druhá dávka už otevřený případ nenajde.
 */
async function settle(db: D1Database, c: CompetitionCase, verdict: Verdict, rules: CaseRules): Promise<boolean> {
  const rule = ruleOf(rules, c.kind);
  const plan = verdict.outcome === "granted" ? await rule.grant(db, c, verdict.gameDate) : null;
  const impossible = plan?.ok === false ? plan : null;
  const results = await db.batch([
    ...(plan?.ok ? plan.statements : []),
    db.prepare(
      `UPDATE competition_cases SET status = ?, decided_game_date = ?, decided_by_team_id = ?, as_president = ?, decision = ?, reason = ?, payload = ?
        WHERE id = ? AND status = 'open'`
    ).bind(
      impossible ? "closed" : verdict.outcome, verdict.gameDate, verdict.decider?.teamId ?? null, verdict.decider?.asPresident ? 1 : 0,
      verdict.decider ? (verdict.outcome === "granted" ? "grant" : "reject") : null, impossible ? impossible.note : verdict.reason,
      JSON.stringify({ ...c.payload, ...(plan?.ok ? plan.details : undefined) }), c.id,
    ),
  ]);
  if (results.at(-1)!.meta.changes === 0) return false;

  // Rozhodnutí už platí, nedoručené oznámení ho nesmí vzít zpátky.
  try {
    const done = await loadCase(db, c.id);
    if (done) {
      const notice = rule.notice(done);
      await createNotification(db, done.teamId, "event", notice.title, notice.body, notice.url);
    }
  } catch (e) {
    logger.warn({ module: M, teamId: c.teamId }, `oznámení o případu ${c.id}`, e);
  }
  return true;
}

export type DecisionResult = { ok: true } | { ok: false; status: 403 | 404 | 409; error: string };

export async function decideCase(
  db: D1Database, input: { caseId: string; teamId: string; decision: "grant" | "reject"; reason: string; gameDate: string }, rules: CaseRules,
): Promise<DecisionResult> {
  const alreadyDecided: DecisionResult = { ok: false, status: 409, error: "O tomhle případu už je rozhodnuto." };
  const c = await loadCase(db, input.caseId);
  if (!c) return { ok: false, status: 404, error: "Případ nenalezen." };
  if (c.status !== "open") return alreadyDecided;
  const decider = await caseDecider(db, c);
  if (decider?.teamId !== input.teamId) return { ok: false, status: 403, error: "O tomhle případu rozhodnout nemůžeš." };
  const settled = await settle(db, c, {
    outcome: input.decision === "grant" ? "granted" : "rejected", decider, reason: input.reason || null, gameDate: input.gameDate,
  }, rules);
  return settled ? { ok: true } : alreadyDecided;
}

/**
 * Ranní běh: případy, kterým včera skončila lhůta, dostanou výsledek určený předem. Spadlý případ zůstane
 * na stole a zkusí se zítra. Případ z minulé sezóny se uzavře bez následku, i když lhůta ještě běží:
 * herní datum se s novou sezónou vrací zpátky a doběhla by až za několik týdnů.
 */
export async function expireCases(db: D1Database, gameDate: string, rules: CaseRules): Promise<number> {
  const due = await db.prepare(
    `SELECT * FROM (
       SELECT c.*, c.season_number < COALESCE((SELECT s.number FROM leagues l JOIN seasons s ON s.id = l.season_id WHERE l.id = c.league_id), 0) AS season_over
         FROM competition_cases c WHERE c.status = 'open')
      WHERE decide_by < ? OR season_over = 1
      ORDER BY opened_game_date, id`
  ).bind(gameDate.slice(0, 10)).all<CaseRow & { season_over: number }>();
  let closed = 0;
  for (const row of due.results) {
    try {
      const c = fromRow(row);
      const verdict: Verdict = row.season_over
        ? { outcome: "closed", decider: null, reason: SEASON_OVER, gameDate }
        : { outcome: ruleOf(rules, c.kind).onTimeout, decider: null, reason: null, gameDate };
      if (await settle(db, c, verdict, rules)) closed++;
    } catch (e) {
      logger.error({ module: M }, `uzavření případu ${row.id} po lhůtě`, e);
    }
  }
  return closed;
}

/** Kdo má na stole kolik otevřených případů a ve kterých odborech. Vadný případ ostatní nezdrží. */
async function desks(db: D1Database, rows: CaseRow[]): Promise<Map<string, CaseRow[]>> {
  const out = new Map<string, CaseRow[]>();
  for (const row of rows) {
    try {
      const decider = await caseDecider(db, fromRow(row));
      if (decider) out.set(decider.teamId, [...(out.get(decider.teamId) ?? []), row]);
    } catch (e) {
      logger.warn({ module: M }, `kdo rozhoduje o případu ${row.id}`, e);
    }
  }
  return out;
}

/** Kolik otevřených případů čeká právě na tenhle klub. Klub bez funkce ve vedení nemá co rozhodovat. */
export async function countCasesFor(db: D1Database, leagueId: string, teamId: string): Promise<number> {
  const open = await db.prepare(
    `SELECT * FROM competition_cases c
      WHERE c.league_id = ? AND c.status = 'open' AND EXISTS (
        SELECT 1 FROM competition_officials o
         WHERE o.league_id = c.league_id AND o.season_number = c.season_number AND o.team_id = ? AND o.status = 'active')`
  ).bind(leagueId, teamId).all<CaseRow>();
  return (await desks(db, open.results)).get(teamId)?.length ?? 0;
}

const caseCount = (n: number) => `${n} ${n === 1 ? "případ" : n < 5 ? "případy" : "případů"}`;

/** Ranní připomínka tomu, kdo rozhoduje: nejvýš jedna denně, ať je případů kolik chce. Bez pushe. */
export async function remindDeciders(db: D1Database, gameDate: string): Promise<number> {
  const day = gameDate.slice(0, 10);
  const open = await db.prepare("SELECT * FROM competition_cases WHERE status = 'open' ORDER BY decide_by, id").all<CaseRow>();
  let sent = 0;
  for (const [teamId, rows] of await desks(db, open.results)) {
    if (rows.some((r) => r.reminded_gd === day)) continue;
    // Značka před oznámením: spadlý a zopakovaný běh radši nepošle nic než totéž dvakrát.
    await db.batch(rows.map((r) => db.prepare("UPDATE competition_cases SET reminded_gd = ? WHERE id = ?").bind(day, r.id)));
    const departments = new Set(rows.map((r) => r.department));
    await createNotification(db, teamId, "event", "Grémium soutěže", `Na stole máš ${caseCount(rows.length)}.`,
      departments.size === 1 ? `/soutez?odbor=${rows[0].department}` : "/soutez");
    sent++;
  }
  return sent;
}

export interface CaseView {
  id: string;
  kind: CaseKind;
  status: CaseStatus;
  team: { id: string; name: string };
  openedGameDate: string;
  decideBy: string;
  clubComment: string | null;
  details: Record<string, unknown>;
  /** Rozhoduje o něm klub, který se dívá. */
  canDecide: boolean;
  decidedGameDate: string | null;
  decidedBy: { teamId: string; teamName: string; managerName: string | null } | null;
  asPresident: boolean;
  reason: string | null;
}

/**
 * Případy jednoho odboru. Otevřený vidí jen ten, kdo o něm rozhoduje, a klub, kterého se týká.
 * Rozhodnutý vidí všichni i s důvodem a jménem, ale bez neveřejných podkladů a bez vzkazu klubu:
 * ten klub psal funkcionáři, ne celé soutěži.
 */
export async function listCases(
  db: D1Database, q: { leagueId: string; seasonNumber: number; department: string; viewerTeamId: string | null }, rules: CaseRules,
): Promise<{ open: CaseView[]; decided: CaseView[] }> {
  const rows = await db.prepare(
    `SELECT c.*, t.name AS team_name, d.name AS decided_team_name,
            (SELECT m.name FROM managers m WHERE m.team_id = c.decided_by_team_id ORDER BY m.created_at LIMIT 1) AS decided_manager
       FROM competition_cases c
       JOIN teams t ON t.id = c.team_id
       LEFT JOIN teams d ON d.id = c.decided_by_team_id
      WHERE c.league_id = ? AND c.season_number = ? AND c.department = ?
      ORDER BY COALESCE(c.decided_game_date, c.decide_by) DESC, c.rowid DESC`
  ).bind(q.leagueId, q.seasonNumber, q.department)
    .all<CaseRow & { team_name: string; decided_team_name: string | null; decided_manager: string | null }>();

  const view = (row: (typeof rows.results)[number], canDecide: boolean, details: Record<string, unknown>): CaseView => {
    const c = fromRow(row);
    return {
      id: c.id, kind: c.kind, status: c.status, team: { id: c.teamId, name: row.team_name }, openedGameDate: c.openedGameDate,
      decideBy: c.decideBy, details,
      clubComment: c.status === "open" || (q.viewerTeamId && [c.teamId, c.decidedByTeamId].includes(q.viewerTeamId)) ? c.clubComment : null,
      canDecide, decidedGameDate: c.decidedGameDate,
      decidedBy: c.decidedByTeamId ? { teamId: c.decidedByTeamId, teamName: row.decided_team_name ?? "", managerName: row.decided_manager } : null,
      asPresident: c.asPresident, reason: c.reason,
    };
  };

  const open: CaseView[] = [];
  const decided: CaseView[] = [];
  for (const row of rows.results) {
    const details = JSON.parse(row.payload) as Record<string, unknown>;
    if (row.status !== "open") {
      if (decided.length < DECIDED_SHOWN) decided.push(view(row, false, rules[row.kind]?.publicDetails(details) ?? {}));
    } else if (q.viewerTeamId) {
      const canDecide = (await caseDecider(db, fromRow(row)))?.teamId === q.viewerTeamId;
      if (canDecide || row.team_id === q.viewerTeamId) open.push(view(row, canDecide, details));
    }
  }
  return { open, decided };
}

export interface CaseNews {
  id: string;
  text: string;
  /** Už vyšlo v zápisu z daného dne. */
  published: boolean;
}

/**
 * Rozhodnutí pro zápis ve Zpravodaji z daného dne: ta, která ještě nevyšla, a ta, která už v něm jsou.
 * Hlídá to značka u případu, ne datum: kdo rozhodne ve středu po ranním zasedání, má stejný herní den
 * jako zasedání a podle data by nevyšel hned ani za týden.
 */
export async function casesForNews(
  db: D1Database, q: { leagueId: string; seasonNumber: number; gameDate: string }, rules: CaseRules,
): Promise<CaseNews[]> {
  const rows = await db.prepare(
    `SELECT c.*, t.name AS team_name, d.name AS decided_team_name,
            (SELECT m.name FROM managers m WHERE m.team_id = c.decided_by_team_id ORDER BY m.created_at LIMIT 1) AS decided_manager
       FROM competition_cases c
       JOIN teams t ON t.id = c.team_id
       LEFT JOIN teams d ON d.id = c.decided_by_team_id
      WHERE c.league_id = ? AND c.season_number = ? AND c.status IN ('granted','rejected')
        AND substr(c.decided_game_date, 1, 10) <= ? AND (c.published_gd IS NULL OR c.published_gd = ?)
      ORDER BY c.decided_game_date, c.rowid`
  ).bind(q.leagueId, q.seasonNumber, q.gameDate.slice(0, 10), q.gameDate.slice(0, 10))
    .all<CaseRow & { decision: string | null; published_gd: string | null; team_name: string; decided_team_name: string | null; decided_manager: string | null }>();

  return rows.results.map((row) => {
    const c = fromRow(row);
    const role = ROLE_LABEL[c.asPresident ? "predseda" : GESCE_ROLE[c.department]];
    const verdict = row.decision
      ? `Rozhodl ${role.charAt(0).toLowerCase()}${role.slice(1)} ${winnerLabel(row.decided_manager, row.decided_team_name)}.`
      : `Nikdo se nevyjádřil, takže žádost ${c.status === "granted" ? "platí" : "neplatí"}.`;
    const reason = c.reason && ` Důvod: ${c.reason}${/[.!?…]$/.test(c.reason) ? "" : "."}`;
    return { id: c.id, text: `${ruleOf(rules, c.kind).line(c, row.team_name)} ${verdict}${reason ?? ""}`, published: row.published_gd !== null };
  });
}

export async function markCasesPublished(db: D1Database, news: CaseNews[], gameDate: string): Promise<void> {
  if (!news.length) return;
  await db.batch(news.map((n) => db.prepare("UPDATE competition_cases SET published_gd = ? WHERE id = ?").bind(gameDate.slice(0, 10), n.id)));
}
