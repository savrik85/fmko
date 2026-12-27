/**
 * Validace návrhů a výpočet kvóra.
 *
 * Kvórum se počítá z AKTIVNÍCH klubů, ne ze všech lidských. V poloprázdné lize
 * (Praha: 8 lidí, reálně aktivní zhruba polovina) by kvórum z celku nebylo nikdy
 * dosažitelné, každý návrh by padl na neusnášeníschopnost a samospráva by tiše umřela.
 */

import { licenceLabel } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import {
  ACTIVITY_WINDOW_MEETINGS, BUDGET_KINDS, DEFAULT_RULES, MIN_QUORUM_VOTES,
  PROPOSAL_DEPOSIT, PROPOSAL_KINDS, SIMPLE_MAJORITY,
  type CompetitionRules, type Gesce, type ProposalSpec,
} from "./defaults";
import { checkBudget } from "./projection";
import { countAllClubs, districtLeagueIds, listVoters, sqlPlaceholders } from "./rules";

const M = "competition-proposals";

export interface VoterStats {
  /** Všechny kluby s hlasovacím právem. */
  voters: string[];
  /** Z nich ti, kdo hlasovali aspoň v jedné ze tří posledních schůzí. */
  active: string[];
  /** Kolik hlasů musí padnout, aby byla schůze usnášeníschopná. */
  quorumNeeded: number;
}

/**
 * Kdo se počítá do kvóra.
 * Dokud soutěž nemá za sebou tři schůze, jsou aktivní všichni — jinak by první
 * hlasování nikdy neprošlo.
 */
export async function voterStats(
  db: D1Database, leagueId: string, quorumRatio = 0.5,
): Promise<VoterStats> {
  const voters = await listVoters(db, leagueId);
  if (voters.length === 0) return { voters, active: [], quorumNeeded: MIN_QUORUM_VOTES };

  const meetings = await db.prepare(
    `SELECT game_date FROM competition_meetings WHERE league_id = ?
      ORDER BY game_date DESC LIMIT ?`
  ).bind(leagueId, ACTIVITY_WINDOW_MEETINGS).all<{ game_date: string }>()
    .catch((e) => { logger.warn({ module: M }, `historie schůzí ${leagueId}`, e); return { results: [] }; });

  let active = voters;
  if (meetings.results.length >= ACTIVITY_WINDOW_MEETINGS) {
    const dates = meetings.results.map((r) => r.game_date);
    const placeholders = dates.map(() => "?").join(",");
    const rows = await db.prepare(
      `SELECT DISTINCT b.team_id FROM competition_ballots b
         JOIN competition_proposals p ON p.id = b.proposal_id
        WHERE p.league_id = ? AND p.closed_game_date IN (${placeholders})`
    ).bind(leagueId, ...dates).all<{ team_id: string }>()
      .catch((e) => { logger.warn({ module: M }, `aktivní kluby ${leagueId}`, e); return null; });

    if (rows) {
      const voted = new Set(rows.results.map((r) => r.team_id));
      // Klub, který vstoupil až po nejstarší sledované schůzi, nemohl hlasovat — bereme ho jako aktivní.
      const oldest = dates[dates.length - 1];
      const ids = await districtLeagueIds(db, leagueId);
      const fresh = await db.prepare(
        `SELECT id FROM teams WHERE league_id IN (${sqlPlaceholders(ids)}) AND created_at > ?`
      ).bind(...ids, oldest).all<{ id: string }>()
        .catch((e) => {
          logger.warn({ module: M }, `nové kluby grémia ${leagueId}`, e);
          return { results: [] as Array<{ id: string }> };
        });
      for (const f of fresh.results) voted.add(f.id);

      const filtered = voters.filter((v) => voted.has(v));
      if (filtered.length > 0) active = filtered;
    }
  }

  const quorumNeeded = Math.max(MIN_QUORUM_VOTES, Math.ceil(quorumRatio * active.length));
  return { voters, active, quorumNeeded };
}

export interface ValidationOk {
  ok: true;
  spec: ProposalSpec;
  gesce: Gesce;
  majority: number;
  value: number;
  effectiveFromSeason: number | null;
  deposit: number;
  /** Popis dopadu na rozpočet, když jde o sazebníkový návrh. */
  budgetNote: string | null;
}
export interface ValidationErr { ok: false; error: string }
export type Validation = ValidationOk | ValidationErr;

const czk = (n: number) => `${Math.round(n).toLocaleString("cs")} Kč`;

/**
 * Ověří jeden návrh proti katalogu, rozsahům a rozpočtovému stropu.
 *
 * Rozsahy se kontrolují na serveru nezávisle na UI — formulář je jen nápověda.
 */
export async function validateProposal(opts: {
  db: D1Database;
  leagueId: string;
  level: string;
  seasonNumber: number;
  /** Sazebník, který platí teď — proti němu se pozná, že návrh nic nemění. */
  currentRules: CompetitionRules;
  /**
   * Základ pro rozpočtový strop: sazebník příští sezóny včetně už přijatých
   * návrhů. Když chybí, spadne se na `currentRules` — tak to dělá jediný
   * volající bez samosprávy.
   */
  budgetBase?: CompetitionRules;
  balance: number;
  kind: string;
  value: number;
  /**
   * Pokladny, které ten sazebník ponesou. Grémium okresu odhlasuje jeden sazebník
   * pro přebor i III. třídu, ale každá z nich ho platí ze své pokladny, takže
   * strop musí vyjít každé zvlášť. Když chybí, kontroluje se jen `leagueId`
   * s `balance` a `level`.
   */
  treasuries?: Array<{ name: string; level: string; teams: number; balance: number; governing?: boolean }>;
}): Promise<Validation> {
  const spec = PROPOSAL_KINDS[opts.kind];
  if (!spec) return { ok: false, error: "Neznámý typ návrhu." };

  if (!Number.isFinite(opts.value)) return { ok: false, error: "Chybí hodnota návrhu." };
  const min = spec.min ?? Number.NEGATIVE_INFINITY;
  const max = spec.max ?? Number.POSITIVE_INFINITY;
  if (opts.value < min || opts.value > max) {
    return { ok: false, error: `Hodnota musí být mezi ${min.toLocaleString("cs")} a ${max.toLocaleString("cs")}.` };
  }

  if (spec.rulesField && opts.currentRules[spec.rulesField] === opts.value) {
    return { ok: false, error: "Návrh nic nemění, tahle hodnota už platí." };
  }

  // Školení se platí hned z letošních peněz, projekce příští sezóny by nestačila.
  if (opts.kind === "referee_training_budget" && opts.value > opts.balance) {
    return { ok: false, error: `Návrh nelze podat, v pokladně soutěže je volných jen ${czk(Math.max(0, opts.balance))}.` };
  }

  let budgetNote: string | null = null;
  if (BUDGET_KINDS.has(opts.kind) && spec.rulesField) {
    const zaklad = opts.budgetBase ?? opts.currentRules;
    const proposed: CompetitionRules = { ...zaklad, [spec.rulesField]: opts.value };
    const budgets = opts.treasuries?.length
      ? opts.treasuries
      : [{ name: "", level: opts.level, teams: await countAllClubs(opts.db, opts.leagueId), balance: opts.balance, governing: true }];

    let delta = 0;
    for (const p of budgets) {
      const check = checkBudget({ rules: proposed, teams: p.teams, level: p.level, balance: p.balance, paysTraining: p.governing });
      if (!check.ok) {
        // U návrhu na startovné by věta „zvedněte startovné" zněla jako výsměch —
        // navrhovatel ho zvedá právě teď, jen málo.
        const rada = opts.kind === "entry_fee"
          ? `Aby to vyšlo, muselo by být aspoň ${czk(check.requiredEntryFee)}.`
          : `Zvedněte startovné na ${czk(check.requiredEntryFee)}, nebo sežeňte sponzora.`;
        // Se dvěma pokladnami musí být jasné, které z nich by chybělo.
        const which = budgets.length > 1 && p.name ? ` (${p.name})` : "";
        return { ok: false, error: `Návrh nelze podat, pokladně${which} by chybělo ${czk(check.deficit)}. ${rada}` };
      }
      const current = checkBudget({ rules: zaklad, teams: p.teams, level: p.level, balance: p.balance, paysTraining: p.governing });
      delta += check.projected - current.projected;
    }
    budgetNote = delta === 0
      ? "Na rozpočet soutěže to nemá vliv."
      : `Dopad na rozpočet soutěže: ${delta > 0 ? "+" : "−"}${czk(Math.abs(delta))} za sezónu.`;
  }

  return {
    ok: true,
    spec,
    gesce: spec.gesce,
    majority: spec.majority ?? SIMPLE_MAJORITY,
    value: opts.value,
    effectiveFromSeason: spec.nextSeason ? opts.seasonNumber + 1 : null,
    deposit: PROPOSAL_DEPOSIT,
    budgetNote,
  };
}

/**
 * Hodnota návrhu v řeči, kterou hráč čte. Řídí se výhradně jednotkou ze
 * specifikace, ne názvem typu — jinak by každý nový návrh potřeboval vlastní
 * větev a vypínač by se zase ptal číslem.
 */
export function formatRuleValue(kind: string, v: number): string {
  const spec = PROPOSAL_KINDS[kind];
  switch (spec?.unit) {
    case "switch": return v ? "zavést" : "zrušit";
    case "pct": return `${v} %`;
    case "ratio": return v.toFixed(2);
    case "licence": return v === 0 ? "nehlídá se" : licenceLabel(v);
    case "count": {
      if (v === 0) return "bez omezení";
      const [one, few, many] = spec.counted ?? ["", "", ""];
      const slovo = v === 1 ? one : v <= 4 ? few : many;
      return slovo ? `${v} ${slovo}` : String(v);
    }
    default: return `${Math.round(v).toLocaleString("cs")} Kč`;
  }
}

/** Čitelný titulek návrhu — do zápisu i do seznamu. */
export function proposalTitle(kind: string, value: number, current: number): string {
  const spec = PROPOSAL_KINDS[kind];
  if (!spec) return "Návrh";
  const fmt = (v: number) => formatRuleValue(kind, v);
  if (spec.unit === "switch") return `${spec.label} ${fmt(value)}`;
  return `${spec.label}: ${fmt(current)} → ${fmt(value)}`;
}

/** Sazebník po aplikaci schválených návrhů — používá rollover. */
/**
 * Sazebník, který bude platit PŘÍŠTÍ sezónu: dnešní plus všechno, co už kluby
 * odhlasovaly s účinností od ní.
 *
 * Bez tohohle se strop rozpočtu i projekce počítaly ze zastaralého základu:
 * klub si odhlasoval dražší odměnu za výhru, projekce o ní nevěděla a další
 * návrh se posuzoval, jako by se nic nestalo. Několik jednotlivě průchozích
 * návrhů tak dohromady přejelo rozpočet. Rollover používá stejnou funkci,
 * takže strop počítá přesně s tím, co pak opravdu nastane.
 */
export async function nextSeasonRules(
  db: D1Database, leagueId: string, base: CompetitionRules, forSeason: number,
): Promise<CompetitionRules> {
  const passed = await db.prepare(
    `SELECT kind, payload FROM competition_proposals
      WHERE league_id = ? AND status = 'passed' AND effective_from_season = ?
      ORDER BY closed_at ASC, created_at ASC`
  ).bind(leagueId, forSeason).all<{ kind: string; payload: string }>()
    .catch((e) => { logger.warn({ module: M }, `schválené návrhy ${leagueId}`, e); return { results: [] }; });

  const changes: Array<{ kind: string; value: number }> = [];
  for (const row of passed.results) {
    try {
      const payload = JSON.parse(row.payload) as { value?: number };
      if (typeof payload.value === "number") changes.push({ kind: row.kind, value: payload.value });
    } catch (e) {
      logger.warn({ module: M }, `payload návrhu ${row.kind} v lize ${leagueId} nejde přečíst`, e);
    }
  }
  return applyPassedToRules(base, changes);
}

export function applyPassedToRules(
  base: CompetitionRules, passed: Array<{ kind: string; value: number }>,
): CompetitionRules {
  const out = { ...base };
  for (const p of passed) {
    const spec = PROPOSAL_KINDS[p.kind];
    if (!spec?.rulesField) continue;
    const min = spec.min ?? Number.NEGATIVE_INFINITY;
    const max = spec.max ?? Number.POSITIVE_INFINITY;
    if (!Number.isFinite(p.value) || p.value < min || p.value > max) {
      logger.warn({ module: M }, `schválený návrh ${p.kind} má hodnotu mimo rozsah (${p.value}), ignoruji`);
      continue;
    }
    out[spec.rulesField] = p.value;
  }
  return out;
}

export const BASE_RULES = { ...DEFAULT_RULES } as CompetitionRules;
