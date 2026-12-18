/**
 * Historie staveb stadionu a vrácení omylem postavené tribuny nebo zázemí.
 *
 * Každá stavba (zařízení i přístavba) zapíše řádek do `stadium_builds`. Stavby z doby před
 * historií se dohledávají z plateb ve financích (typ stadium_upgrade bez reference): tam je
 * jen název a částka, úroveň ne.
 *
 * Vrátit jde úroveň tribuny nebo zázemí (šatny, osvětlení, oplocení…), a to do 48 hodin od
 * stavby, jen dokud je to poslední stavba na tom místě a dokud se od ní nehrál domácí zápas
 * (jinak by šla kapacita nebo vybavení na zápas půjčit zadarmo). Vrátí se úroveň i celá
 * zaplacená částka. Přístavby a dárky vrátit nejde.
 *
 * Správce hry může stavbu vrátit i později a po domácím zápase (hráč napsal včas a odpověď
 * se zpozdila). Návaznosti staveb platí i pro něj, jinak by po vrácení zůstal rozbitý stadion.
 */
import { logger } from "../lib/logger";
import { recordTransaction } from "../season/finance-processor";
import type { ServiceError } from "../services/lineup";
import { FACILITY_LABELS } from "./stadium-generator";
import { EXT_KIND_LABELS, EXT_SLOT_DEFS, requirementOf, type ExtKind, type ExtSlot } from "./extension-catalog";
import { loadExtensions } from "./extensions-db";
import { STAND_SIDES, readStandLevels, standsMaxLevel, type StandSide } from "./stands-model";
import { claimStadiumUpgrade } from "./upgrade-claim";

const M = "stadium-builds";

/** Jak dlouho po stavbě ji hráč může vrátit. */
export const BUILD_UNDO_HOURS = 48;
const HISTORY_LIMIT = 60;

export function buildReference(buildId: string): string {
  return `build-${buildId}`;
}

/** Klíč události „kotel dostal lepší sektor“, ať ji jde při vrácení stavby zase najít. */
export function ultrasStandEventReference(teamId: string, level: number): string {
  return `fan-ultras-${teamId}-l${level}`;
}

interface BuildRow {
  id: string;
  team_id: string;
  facility: string;
  label: string;
  from_level: number | null;
  to_level: number | null;
  cost: number;
  built_at: string;
  reverted_at: string | null;
}

export interface StadiumBuildView {
  id: string;
  facility: string;
  label: string;
  fromLevel: number | null;
  toLevel: number | null;
  cost: number;
  builtAt: string;
  revertedAt: string | null;
  /** Vrácení stavby: `until` = do kdy to jde, `blockedReason` = proč to nejde (null = jde). */
  undo: { available: boolean; until: string; blockedReason: string | null } | null;
}

/**
 * Zapíše stavbu do historie a vrátí její id (nebo null, když zápis selže: stavba už stojí
 * a kvůli historii se nesmí rozbít, jen ji pak nepůjde vrátit).
 */
export async function recordStadiumBuild(db: D1Database, build: {
  teamId: string; facility: string; label: string; fromLevel: number | null; toLevel: number | null; cost: number;
}): Promise<string | null> {
  const id = crypto.randomUUID();
  try {
    await db.prepare(
      "INSERT INTO stadium_builds (id, team_id, facility, label, from_level, to_level, cost) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, build.teamId, build.facility, build.label, build.fromLevel, build.toLevel, build.cost).run();
    return id;
  } catch (e) {
    logger.error({ module: M, teamId: build.teamId }, `stavba ${build.facility} se nezapsala do historie`, e);
    return null;
  }
}

function isStandSide(facility: string): facility is StandSide {
  return (STAND_SIDES as readonly string[]).includes(facility);
}

/**
 * Stavba, která se vůbec dá vrátit: úroveň tribuny nebo zázemí zaplacená z pokladny.
 * Přístavby (`extension:*`) mají vlastní tabulku, dárek nic nestál. Název zařízení jde do SQL,
 * proto whitelist; `stands` je odvozené maximum stran, samo se nestaví.
 */
function isRevertible(build: BuildRow): boolean {
  return build.facility in FACILITY_LABELS && build.facility !== "stands" && build.cost > 0;
}

function undoDeadline(builtAt: string): Date {
  return new Date(Date.parse(builtAt) + BUILD_UNDO_HOURS * 3600_000);
}

/** Všechno, podle čeho se pozná, jestli stavba jde vrátit. Načítá se jednou pro celý klub. */
interface UndoContext {
  stadium: Record<string, unknown>;
  builds: BuildRow[];
  /** Poslední odehraný domácí zápas (liga i pohár), ISO. Null = žádný. */
  lastHomeMatchAt: string | null;
  damagedFacilities: ReadonlySet<string>;
  extensions: Awaited<ReturnType<typeof loadExtensions>>;
  /** Splněné sliby sponzorům „postavíme X na úroveň Y“. */
  keptPromises: Array<{ facility: string; level: number }>;
}

async function loadUndoContext(db: D1Database, teamId: string, stadium: Record<string, unknown>): Promise<UndoContext> {
  const [builds, match, gate, damage, extensions, promises] = await Promise.all([
    db.prepare("SELECT * FROM stadium_builds WHERE team_id = ?").bind(teamId).all<BuildRow>(),
    db.prepare(
      "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', MAX(julianday(simulated_at))) AS at FROM matches WHERE home_team_id = ? AND status = 'simulated'",
    ).bind(teamId).first<{ at: string | null }>(),
    // Pohár má vlastní tabulku zápasů. Vstupné z každého domácího zápasu (liga i pohár) ale
    // zapisuje stejná funkce (processMatchDayFinances), takže ho spolehlivě pozná platba.
    db.prepare(
      "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', MAX(julianday(created_at))) AS at FROM transactions WHERE team_id = ? AND type = 'match_income'",
    ).bind(teamId).first<{ at: string | null }>(),
    db.prepare("SELECT facility FROM stadium_damage WHERE team_id = ? AND repaired_at IS NULL").bind(teamId).all<{ facility: string }>(),
    loadExtensions(db, teamId),
    db.prepare(
      `SELECT json_extract(params, '$.facility') AS facility, json_extract(params, '$.level') AS level
         FROM sponsor_promises WHERE team_id = ? AND kind = 'stadium_upgrade' AND status = 'fulfilled'`,
    ).bind(teamId).all<{ facility: string; level: number }>(),
  ]);
  const homeMatches = [match?.at, gate?.at].filter((at): at is string => !!at).sort();
  return {
    stadium,
    builds: builds.results,
    lastHomeMatchAt: homeMatches.at(-1) ?? null,
    damagedFacilities: new Set(damage.results.map((d) => d.facility)),
    extensions,
    keptPromises: promises.results,
  };
}

/**
 * Proč stavbu nejde vrátit kvůli stadionu samotnému: už tam stojí něco dalšího, nebo na ní
 * něco závisí. Platí pro hráče i pro správce hry. `null` = nic nebrání.
 */
function structuralBlocker(build: BuildRow, ctx: UndoContext): string | null {
  const { facility, from_level: fromLevel, to_level: toLevel } = build;
  if (fromLevel === null || toLevel === null) return "U téhle stavby není známá úroveň.";
  const levelOf = (key: string) => (ctx.stadium[key] as number | null) ?? 0;

  const later = ctx.builds.some((b) => b.facility === facility && !b.reverted_at && b.built_at > build.built_at);
  if (later) return "Po téhle stavbě už tu proběhla další. Vrátit jde jen ta poslední.";
  if (ctx.damagedFacilities.has(facility)) return "Stavba je poškozená. Nejdřív ji oprav.";
  if (levelOf(facility) !== toLevel) return "Úroveň je teď jiná, než jakou tahle stavba postavila.";

  if (isStandSide(facility)) {
    const levels = { ...readStandLevels(ctx.stadium), [facility]: fromLevel };
    for (const ext of ctx.extensions) {
      const def = EXT_SLOT_DEFS[ext.slot as ExtSlot];
      if (!def || !def.sides.includes(facility)) continue;
      const requirement = requirementOf(ext.kind as ExtKind);
      const sideLevels = def.sides.map((s) => levels[s] ?? 0);
      const stillFits = requirement.mode === "all"
        ? sideLevels.every((v) => v >= requirement.min)
        : sideLevels.some((v) => v >= requirement.min);
      if (!stillFits) {
        return `Na tribuně stojí přístavba (${EXT_KIND_LABELS[ext.kind as ExtKind] ?? ext.kind}), která tuhle úroveň potřebuje.`;
      }
    }
    if (standsMaxLevel(levels) === 0) {
      if (levelOf("roof") > 0) return "Bez tribuny by nebylo co zastřešit. Zastřešení tu už stojí.";
      if (levelOf("vip_box") > 0) return "VIP lóže potřebuje aspoň jednu tribunu.";
    }
  }
  if (facility === "fence" && fromLevel < 1 && levelOf("security") > 0) {
    return "Oplocení potřebuje pořadatelská služba, kterou klub už má.";
  }
  if (facility === "refreshments" && fromLevel < 1 && ctx.stadium.concession_mode === "self") {
    return "Bufet máš ve vlastním provozu a ten občerstvení potřebuje. Nejdřív ho přepni na externího provozovatele.";
  }
  return null;
}

/** Proč stavbu nemůže vrátit hráč, i když by jí stadion nebránil: už mu k něčemu byla. */
function usedBlocker(build: BuildRow, ctx: UndoContext): string | null {
  // Stavba, se kterou se doma hrálo, už vydělala nebo pomohla: vrátit ji pak by byla půjčka zadarmo.
  if (ctx.lastHomeMatchAt && Date.parse(ctx.lastHomeMatchAt) > Date.parse(build.built_at)) {
    return "Od téhle stavby se už hrál domácí zápas. Vrátit jde jen do něj.";
  }
  const fromLevel = build.from_level ?? 0;
  if (ctx.keptPromises.some((p) => p.facility === build.facility && p.level > fromLevel)) {
    return "Tuhle stavbu máš slíbenou sponzorovi a ten už slib uznal.";
  }
  // Zázemí působí i mezi zápasy (sprchy každý den): stavět a vracet ho dokola by bylo zadarmo.
  if (!isStandSide(build.facility)
    && ctx.builds.some((b) => b.facility === build.facility && b.to_level === build.to_level && b.reverted_at)) {
    return "Tuhle úroveň už klub jednou vracel, podruhé to nejde.";
  }
  return null;
}

/** Název stavby ze staré platby. Nejstarší platby nesly klíč sloupce (`lighting`) místo názvu. */
function legacyLabel(description: string): string {
  const name = description.replace(/^Vylepšení stadionu:\s*/, "");
  return FACILITY_LABELS[name] ?? name;
}

/**
 * Historie staveb klubu, nejnovější první: záznamy z historie a starší platby z financí.
 * `byAdmin` = pohled správce hry: vrácení nabízí bez časového limitu a i po domácím zápase.
 */
export async function loadStadiumBuilds(
  db: D1Database, teamId: string, opts: { now?: Date; byAdmin?: boolean } = {},
): Promise<StadiumBuildView[]> {
  const now = opts.now ?? new Date();
  const rows = await db.prepare(
    "SELECT * FROM stadium_builds WHERE team_id = ? ORDER BY built_at DESC LIMIT ?",
  ).bind(teamId, HISTORY_LIMIT).all<BuildRow>()
    .catch((e) => { logger.warn({ module: M }, "načtení historie staveb", e); return { results: [] as BuildRow[] }; });

  const undoable = (row: BuildRow) => isRevertible(row) && !row.reverted_at
    && (opts.byAdmin || undoDeadline(row.built_at).getTime() > now.getTime());
  let ctx: UndoContext | null = null;
  if (rows.results.some(undoable)) {
    try {
      const stadium = await db.prepare("SELECT * FROM stadiums WHERE team_id = ?").bind(teamId).first<Record<string, unknown>>();
      if (stadium) ctx = await loadUndoContext(db, teamId, stadium);
    } catch (e) {
      logger.warn({ module: M, teamId }, "kontrola vrácení staveb", e);
    }
  }

  const views: StadiumBuildView[] = rows.results.map((row) => {
    let undo: StadiumBuildView["undo"] = null;
    if (undoable(row)) {
      const blockedReason = ctx
        ? structuralBlocker(row, ctx) ?? (opts.byAdmin ? null : usedBlocker(row, ctx))
        : "Teď to nejde ověřit, zkus to za chvíli.";
      undo = { available: blockedReason === null, until: undoDeadline(row.built_at).toISOString(), blockedReason };
    }
    return {
      id: row.id, facility: row.facility, label: row.label, fromLevel: row.from_level, toLevel: row.to_level,
      cost: row.cost, builtAt: row.built_at, revertedAt: row.reverted_at, undo,
    };
  });

  // Stavby z doby před historií: platba nese jen název a částku (reference nemá).
  const legacy = await db.prepare(
    `SELECT id, amount, description, created_at FROM transactions
      WHERE team_id = ? AND type = 'stadium_upgrade' AND reference_id IS NULL AND amount < 0
      ORDER BY created_at DESC LIMIT ?`,
  ).bind(teamId, HISTORY_LIMIT).all<{ id: string; amount: number; description: string; created_at: string }>()
    .catch((e) => { logger.warn({ module: M }, "starší stavby z financí", e); return { results: [] }; });
  for (const t of legacy.results) {
    views.push({
      id: `txn-${t.id}`, facility: "legacy", label: legacyLabel(t.description),
      fromLevel: null, toLevel: null, cost: -t.amount,
      builtAt: t.created_at.includes("T") ? t.created_at : `${t.created_at.replace(" ", "T")}Z`,
      revertedAt: null, undo: null,
    });
  }
  return views.sort((a, b) => b.builtAt.localeCompare(a.builtAt)).slice(0, HISTORY_LIMIT);
}

/**
 * Vrátí omylem postavenou úroveň tribuny nebo zázemí: úroveň zpět a celá částka zpátky do pokladny.
 * `byAdmin` přeskočí časový limit, domácí zápas a další hráčská omezení (`usedBlocker`).
 */
export async function revertStadiumBuild(
  db: D1Database, teamId: string, buildId: string, opts: { now?: Date; byAdmin?: boolean } = {},
): Promise<{ ok: true; refund: number; level: number; label: string } | ServiceError> {
  const now = opts.now ?? new Date();
  const build = await db.prepare("SELECT * FROM stadium_builds WHERE id = ? AND team_id = ?")
    .bind(buildId, teamId).first<BuildRow>();
  if (!build) return { ok: false, status: 404, error: "Stavba nenalezena." };
  if (!isRevertible(build)) return { ok: false, status: 400, error: "Tuhle stavbu vrátit nejde." };
  if (build.reverted_at) return { ok: false, status: 409, error: "Tahle stavba už je vrácená." };
  if (!opts.byAdmin && undoDeadline(build.built_at).getTime() <= now.getTime()) {
    return { ok: false, status: 400, error: `Stavbu jde vrátit jen do ${BUILD_UNDO_HOURS} hodin.` };
  }
  const stadium = await db.prepare("SELECT * FROM stadiums WHERE team_id = ?").bind(teamId).first<Record<string, unknown>>();
  if (!stadium) return { ok: false, status: 404, error: "Stadion nenalezen." };
  const ctx = await loadUndoContext(db, teamId, stadium);
  const blocker = structuralBlocker(build, ctx) ?? (opts.byAdmin ? null : usedBlocker(build, ctx));
  if (blocker) return { ok: false, status: 409, error: blocker };

  // Nárok na vrácení: kdo prohraje (dvojklik), nevrátí nic a peníze nedostane.
  const claim = await db.prepare(
    "UPDATE stadium_builds SET reverted_at = ? WHERE id = ? AND reverted_at IS NULL",
  ).bind(now.toISOString(), build.id).run();
  if ((claim.meta?.changes ?? 0) === 0) return { ok: false, status: 409, error: "Tahle stavba už je vrácená." };

  // Úroveň zpět stejným podmíněným zápisem jako stavba (sedne, jen když zařízení drží postavenou úroveň).
  const lowered = await claimStadiumUpgrade(db, teamId, build.facility, build.to_level!, build.from_level!);
  if (!lowered) {
    await db.prepare("UPDATE stadium_builds SET reverted_at = NULL WHERE id = ?").bind(build.id).run()
      .catch((e) => logger.error({ module: M, teamId }, `uvolnění nároku na vrácení stavby ${build.id}`, e));
    return { ok: false, status: 409, error: "Stadion se mezitím změnil, načti stránku znovu." };
  }

  // Vrací se jen to, co se za stavbu opravdu strhlo (platba nese referenci na záznam).
  // Když stržení při stavbě selhalo, není co vracet.
  const paid = await db.prepare(
    "SELECT COALESCE(-SUM(amount), 0) AS total FROM transactions WHERE team_id = ? AND type = 'stadium_upgrade' AND reference_id = ? AND amount < 0",
  ).bind(teamId, buildReference(build.id)).first<{ total: number }>();
  const refund = Math.max(0, Math.min(build.cost, paid?.total ?? 0));
  if (refund > 0) {
    try {
      await recordTransaction(db, teamId, "stadium_refund", refund, `Vrácení stavby: ${build.label}`, now.toISOString(), buildReference(build.id));
    } catch (e) {
      // Úroveň je už dole. Bez peněz by klub přišel o stavbu i o částku a nikdo by to nevěděl.
      logger.error({ module: M, teamId }, `vrácení stavby ${build.id}: úroveň snížena, ale ${refund} Kč se nevrátilo`, e);
      return { ok: false, status: 500, error: "Stavba je vrácená, ale peníze se nepřipsaly. Napiš správci hry." };
    }
  }

  // Radost kotle z nového sektoru, kterou ještě nikdo nevstřebal, zmizí s ním. Po další stavbě se zapíše znovu.
  if (build.facility === "ultras_stand") {
    await db.prepare("DELETE FROM club_events WHERE team_id = ? AND reference_id = ? AND processed_at IS NULL")
      .bind(teamId, ultrasStandEventReference(teamId, build.to_level!)).run()
      .catch((e) => logger.warn({ module: M, teamId }, "zrušení radosti kotle po vrácení sektoru", e));
  }
  if (opts.byAdmin) logger.info({ module: M, teamId }, `správce vrátil stavbu ${build.id} (${build.facility}), ${refund} Kč zpět`);
  return { ok: true, refund, level: build.from_level!, label: build.label };
}
