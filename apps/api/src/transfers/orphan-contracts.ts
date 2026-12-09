/**
 * Smlouvy, které zůstaly na dočasném týmu po převzetí AI klubu (E2E 2026-12-09, F5).
 *
 * Založení klubu s převzetím dávalo počáteční smlouvy kádru dočasnému týmu a ten pak smazalo
 * (opraveno v routes/teams.ts). Smlouvy zůstaly aktivní u klubu, který neexistuje. Kariéra hráče
 * je kvůli JOIN na teams neviděla a dovyrobila si druhou s datem prvního otevření karty.
 *
 * Oprava dává data do stavu, jaký by byl bez chyby:
 * - klub dočasného týmu určí zpráva o příchodu trenéra (manager_arrival) z doby založení a musí
 *   ji potvrdit kádr (kde hráči jsou a kde mají dovyrobené smlouvy); bez jistoty se skupina nechá být,
 * - hráč, který ve hře už není: smlouva dočasného týmu se smaže,
 * - dovyrobená smlouva u klubu: zůstane smlouva od založení, odchod se převezme z dovyrobené,
 * - hráč klubu (i v U21 a na hostování): smlouva se přepojí na klub a běží dál,
 * - hráč, který z klubu odešel: smlouva se přepojí a skončí dnem, kdy začala jeho další smlouva.
 *
 * Bez `apply` jen náhled. Zápis jde po dávkách s pojistkami, opakované spuštění nic nemění.
 */

/** Zpráva o příchodu trenéra vzniká pár vteřin po smlouvách kádru. */
const NEWS_BEFORE_MS = 60_000;
const NEWS_AFTER_MS = 10 * 60_000;
/** D1 bere nejvýš 100 parametrů na dotaz. */
const ID_CHUNK = 90;
/** Akce jedné dávky (sloučení má dva příkazy, které musí projít spolu). */
const ACTIONS_PER_BATCH = 40;

export interface OrphanGroup {
  tempTeamId: string;
  foundedAt: string;
  clubId: string;
  clubName: string | null;
  contracts: number;
  actions: OrphanContractRepairReport["actions"];
}

export interface UnresolvedOrphanGroup {
  tempTeamId: string;
  foundedAt: string;
  contracts: number;
  reason: string;
}

export interface SkippedOrphanContract {
  contractId: string;
  playerId: string;
  reason: string;
}

export interface OrphanContractRepairReport {
  apply: boolean;
  orphanContracts: number;
  groups: OrphanGroup[];
  unresolvedGroups: UnresolvedOrphanGroup[];
  skippedContracts: SkippedOrphanContract[];
  actions: { repoint: number; merge: number; close: number; delete: number };
  /** Příkazy, které oprava provedla (apply) nebo by provedla (náhled). */
  statements: number;
}

interface ContractRow {
  id: string;
  player_id: string;
  team_id: string;
  joined_at: string;
  created_at: string;
  join_type: string;
  is_active: number;
  left_at: string | null;
  leave_type: string | null;
}

interface TeamRow { id: string; parent_team_id: string | null; name: string | null }
interface PlayerRow { id: string; team_id: string | null; loan_from_team_id: string | null }
interface NewsRow { team_id: string; created_at: string }

type ActionKind = keyof OrphanContractRepairReport["actions"];
interface PlannedAction { kind: ActionKind; statements: D1PreparedStatement[] }

/** `datetime('now')` ukládá UTC bez zóny, ostatní data jsou ISO se Z. */
function toMs(value: string): number {
  return Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
}

/** Přestup a výměna končí přestupem, jinak hráč z klubu odešel jako volný. */
function leaveTypeFor(nextJoinType: string): string {
  return nextJoinType === "transfer" || nextJoinType === "swap" ? "transfer" : "released";
}

async function selectByIds<T>(db: D1Database, sql: (placeholders: string) => string, ids: string[]): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    const res = await db.prepare(sql(chunk.map(() => "?").join(", "))).bind(...chunk).all<T>();
    rows.push(...res.results);
  }
  return rows;
}

export async function repairOrphanContracts(db: D1Database, opts: { apply: boolean }): Promise<OrphanContractRepairReport> {
  const orphans = (await db.prepare(
    `SELECT id, player_id, team_id, joined_at, created_at, join_type, is_active, left_at, leave_type
     FROM player_contracts WHERE team_id NOT IN (SELECT id FROM teams)`,
  ).all<ContractRow>()).results;

  const report: OrphanContractRepairReport = {
    apply: opts.apply, orphanContracts: orphans.length, groups: [], unresolvedGroups: [], skippedContracts: [],
    actions: { repoint: 0, merge: 0, close: 0, delete: 0 }, statements: 0,
  };
  if (orphans.length === 0) return report;

  const teams = new Map((await db.prepare("SELECT id, parent_team_id, name FROM teams").all<TeamRow>()).results.map((t) => [t.id, t]));
  const clubOf = (teamId: string | null): string | null => {
    const team = teamId ? teams.get(teamId) : undefined;
    return team ? (team.parent_team_id ?? team.id) : null;
  };

  const playerIds = [...new Set(orphans.map((o) => o.player_id))];
  const players = new Map((await selectByIds<PlayerRow>(db,
    (ph) => `SELECT id, team_id, loan_from_team_id FROM players WHERE id IN (${ph})`, playerIds)).map((p) => [p.id, p]));
  const contractsByPlayer = new Map<string, ContractRow[]>();
  for (const c of await selectByIds<ContractRow>(db,
    (ph) => `SELECT id, player_id, team_id, joined_at, created_at, join_type, is_active, left_at, leave_type
             FROM player_contracts WHERE player_id IN (${ph})`, playerIds)) {
    const list = contractsByPlayer.get(c.player_id) ?? [];
    list.push(c);
    contractsByPlayer.set(c.player_id, list);
  }
  const arrivals = (await db.prepare(
    "SELECT team_id, created_at FROM news WHERE type = 'manager_arrival' AND team_id IS NOT NULL",
  ).all<NewsRow>()).results.filter((n) => teams.has(n.team_id));

  /** Další smlouvy hráče od začátku sirotčí smlouvy, v pořadí, jak začaly. */
  const laterContracts = (orphan: ContractRow): ContractRow[] => {
    const start = toMs(orphan.joined_at);
    return (contractsByPlayer.get(orphan.player_id) ?? [])
      .filter((c) => c.id !== orphan.id && toMs(c.joined_at) >= start)
      .sort((a, b) => toMs(a.joined_at) - toMs(b.joined_at) || toMs(a.created_at) - toMs(b.created_at));
  };

  const groups = new Map<string, ContractRow[]>();
  for (const o of orphans) {
    const list = groups.get(o.team_id) ?? [];
    list.push(o);
    groups.set(o.team_id, list);
  }

  const plan: PlannedAction[] = [];
  const ordered = [...groups.entries()]
    .map(([tempTeamId, contracts]) => {
      const first = contracts.reduce((a, b) => (toMs(b.created_at) < toMs(a.created_at) ? b : a));
      return { tempTeamId, contracts: [...contracts].sort((a, b) => a.player_id.localeCompare(b.player_id)), foundedAt: first.created_at };
    })
    .sort((a, b) => toMs(a.foundedAt) - toMs(b.foundedAt));

  for (const { tempTeamId, contracts, foundedAt } of ordered) {
    const t0 = toMs(foundedAt);
    const candidates = [...new Set(arrivals
      .filter((n) => toMs(n.created_at) - t0 >= -NEWS_BEFORE_MS && toMs(n.created_at) - t0 <= NEWS_AFTER_MS)
      .map((n) => n.team_id))];

    // Kádr: kde hráči jsou (u hostování mateřský klub) a kde jim kariéra dovyrobila smlouvu.
    const votes = new Map<string, number>();
    const vote = (clubId: string | null) => { if (clubId) votes.set(clubId, (votes.get(clubId) ?? 0) + 1); };
    for (const o of contracts) {
      const p = players.get(o.player_id);
      if (p) vote(clubOf(p.loan_from_team_id ?? p.team_id));
      vote(clubOf(laterContracts(o).find((c) => c.join_type === "generated")?.team_id ?? null));
    }

    let clubId: string | null = null;
    let reason = "";
    if (candidates.length === 0) {
      reason = "žádná zpráva o příchodu trenéra z doby založení";
    } else if (candidates.length === 1) {
      if (votes.size > 0 && !votes.get(candidates[0])) reason = "zpráva o příchodu trenéra nesedí s kádrem";
      else clubId = candidates[0];
    } else {
      const ranked = candidates.map((id) => ({ id, n: votes.get(id) ?? 0 })).sort((a, b) => b.n - a.n);
      if (ranked[0].n > 0 && ranked[0].n > ranked[1].n) clubId = ranked[0].id;
      else reason = "víc zpráv o příchodu trenéra a kádr nerozhodne";
    }
    if (!clubId) {
      report.unresolvedGroups.push({ tempTeamId, foundedAt, contracts: contracts.length, reason });
      for (const o of contracts) report.skippedContracts.push({ contractId: o.id, playerId: o.player_id, reason });
      continue;
    }
    const group: OrphanGroup = {
      tempTeamId, foundedAt, clubId, clubName: teams.get(clubId)?.name ?? null, contracts: contracts.length,
      actions: { repoint: 0, merge: 0, close: 0, delete: 0 },
    };
    report.groups.push(group);
    const planned = plan.length;

    const club = clubId;
    const family = new Set([...teams.values()].filter((t) => t.id === club || t.parent_team_id === club).map((t) => t.id));
    for (const o of contracts) {
      const p = players.get(o.player_id);
      if (!p) {
        plan.push({ kind: "delete", statements: [
          db.prepare("DELETE FROM player_contracts WHERE id = ? AND team_id = ?").bind(o.id, tempTeamId),
        ] });
        continue;
      }
      const later = laterContracts(o);
      const duplicate = later.find((c) => c.join_type === "generated" && family.has(c.team_id));
      if (duplicate) {
        plan.push({ kind: "merge", statements: [
          db.prepare("UPDATE player_contracts SET team_id = ?, is_active = ?, left_at = ?, leave_type = ? WHERE id = ? AND team_id = ?")
            .bind(club, duplicate.is_active, duplicate.left_at, duplicate.leave_type, o.id, tempTeamId),
          db.prepare(
            `DELETE FROM player_contracts WHERE id = ? AND join_type = 'generated'
               AND EXISTS (SELECT 1 FROM player_contracts WHERE id = ? AND team_id = ?)`,
          ).bind(duplicate.id, o.id, club),
        ] });
        continue;
      }
      const next = later.find((c) => !family.has(c.team_id) && c.join_type !== "loan");
      if (next) {
        plan.push({ kind: "close", statements: [
          db.prepare("UPDATE player_contracts SET team_id = ?, is_active = 0, left_at = ?, leave_type = ? WHERE id = ? AND team_id = ?")
            .bind(club, next.joined_at, leaveTypeFor(next.join_type), o.id, tempTeamId),
        ] });
        continue;
      }
      if (clubOf(p.loan_from_team_id ?? p.team_id) === club) {
        plan.push({ kind: "repoint", statements: [
          db.prepare("UPDATE player_contracts SET team_id = ? WHERE id = ? AND team_id = ?").bind(club, o.id, tempTeamId),
        ] });
        continue;
      }
      report.skippedContracts.push({ contractId: o.id, playerId: o.player_id, reason: "hráč v klubu není a další smlouvu nemá" });
    }
    for (const action of plan.slice(planned)) group.actions[action.kind] += 1;
  }

  for (const action of plan) report.actions[action.kind] += 1;
  report.statements = plan.reduce((n, a) => n + a.statements.length, 0);
  if (opts.apply) {
    for (let i = 0; i < plan.length; i += ACTIONS_PER_BATCH) {
      await db.batch(plan.slice(i, i + ACTIONS_PER_BATCH).flatMap((a) => a.statements));
    }
  }
  return report;
}
