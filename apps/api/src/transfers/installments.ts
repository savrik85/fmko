/**
 * Přestup na splátky a procenta z příštího přestupu (spec 2026-10-03).
 *
 * Peníze jdou přes recordTransaction. Typy transakcí NEJSOU v PURCHASE_TYPES, takže se
 * splátka strhne i do minusu a prodávající dostane peníze vždy. Každý pohyb nejdřív
 * optimisticky zabere řádek dohody nebo doložky, takže dva souběžné běhy nikdy nezaplatí
 * dvakrát.
 */

import { sellOnShare, CPU_CLUB_ID, MAX_ACTIVE_INSTALLMENT_DEALS, transferSchedule, type TransferTerms } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { recordTransaction, type TransactionType } from "../season/finance-processor";
import { logger } from "../lib/logger";

interface ActiveDeal {
  id: string;
  seller_team_id: string;
  player_name: string;
  installment_amount: number;
  installments_total: number;
  installments_paid: number;
  remaining: number;
  created_game_date: string | null;
  last_paid_game_date: string | null;
}

/**
 * Pondělní splátky: kupujícímu se strhne jedna splátka každé aktivní dohody. Vrací počet zaplacených.
 * Za jeden herní den nejvýš jedna splátka dohody: když týden zpracovaly dva běhy (incident
 * 2026-09-21 u zápasů), druhý by jinak strhl hned i další splátku. Dohoda uzavřená týž den
 * se platí až příští pondělí, záloha za tenhle týden už odešla.
 */
export async function processTransferInstallments(db: D1Database, buyerClubTeamId: string, gameDate: string): Promise<number> {
  const deals = await db.prepare(
    `SELECT id, seller_team_id, player_name, installment_amount, installments_total, installments_paid, remaining,
            created_game_date, last_paid_game_date
       FROM transfer_installments WHERE buyer_team_id = ? AND status = 'active'`,
  ).bind(buyerClubTeamId).all<ActiveDeal>()
    .catch((e) => { logger.warn({ module: "installments" }, "load active deals", e); return { results: [] as ActiveDeal[] }; });

  let paid = 0;
  for (const d of deals.results) {
    if (d.last_paid_game_date === gameDate || d.created_game_date === gameDate) continue;
    const n = d.installments_paid + 1;
    const isLast = n >= d.installments_total;
    const pay = isLast ? d.remaining : Math.min(d.remaining, d.installment_amount);
    if (pay <= 0) continue;
    const left = d.remaining - pay;

    const claim = await db.prepare(
      `UPDATE transfer_installments SET installments_paid = ?, remaining = ?, status = ?, closed_at = ?, last_paid_game_date = ?
        WHERE id = ? AND installments_paid = ? AND status = 'active' AND COALESCE(last_paid_game_date, '') != ?`,
    ).bind(n, left, left <= 0 ? "paid" : "active", left <= 0 ? new Date().toISOString() : null, gameDate, d.id, d.installments_paid, gameDate).run()
      .catch((e) => { logger.error({ module: "installments" }, `claim installment ${d.id}`, e); return null; });
    if (!claim || (claim.meta?.changes ?? 0) === 0) continue;

    const desc = `Splátka za ${d.player_name} ${n}/${d.installments_total}`;
    const ref = `inst-${d.id}-${n}`;
    await recordTransaction(db, buyerClubTeamId, "transfer_installment", -pay, desc, gameDate, ref);
    // Cizí klub z trhu není ve hře, jeho podíl jen odchází.
    if (d.seller_team_id !== CPU_CLUB_ID) {
      await recordTransaction(db, d.seller_team_id, "transfer_installment_income", pay, desc, gameDate, ref);
    }
    paid++;
  }
  return paid;
}

type PayOffEnv = Pick<Bindings, "DB"> & Partial<Pick<Bindings, "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT">>;
export type PayOffResult = { ok: true; paid: number } | { ok: false; status: 400 | 404 | 409; error: string };

const crowns = (v: number) => `${v.toLocaleString("cs-CZ")} Kč`;

/**
 * Doplacení zbytku splátek najednou na přání kupujícího. Pondělní splátka se strhne i do minusu,
 * tohle je dobrovolné, takže jen z peněz, které klub má. Uzavření dohody i oba pohyby peněz jsou
 * jedna transakce a každý pohyb smí do knihy jen jednou: dvojí kliknutí ani pondělní splátka
 * ve stejnou chvíli nezaplatí dvakrát.
 */
export async function payOffInstallments(env: PayOffEnv, buyerClubTeamId: string, dealId: string): Promise<PayOffResult> {
  const db = env.DB;
  const deal = await db.prepare(
    `SELECT d.player_name, d.seller_team_id, d.remaining, d.status, b.name AS buyer_name, b.budget, b.game_date
       FROM transfer_installments d JOIN teams b ON b.id = d.buyer_team_id
      WHERE d.id = ? AND d.buyer_team_id = ?`,
  ).bind(dealId, buyerClubTeamId).first<{
    player_name: string; seller_team_id: string; remaining: number; status: string;
    buyer_name: string; budget: number; game_date: string | null;
  }>();
  if (!deal) return { ok: false, status: 404, error: "Dohoda o splátkách nenalezena." };
  if (deal.status !== "active") return { ok: false, status: 409, error: `Hráč ${deal.player_name} už je doplacený.` };
  if (deal.budget < deal.remaining) return { ok: false, status: 400, error: `Na doplacení ti chybí ${crowns(deal.remaining - deal.budget)}.` };

  const closedAt = new Date().toISOString();
  const gameDate = deal.game_date ?? closedAt;
  const ref = `inst-settle-${dealId}`;
  const description = `Doplacení splátek za ${deal.player_name}`;
  const money = (teamId: string, type: TransactionType, amount: number): D1PreparedStatement[] => {
    const once = `EXISTS (SELECT 1 FROM transfer_installments WHERE id = ? AND closed_at = ?)
      AND NOT EXISTS (SELECT 1 FROM transactions WHERE team_id = ? AND type = ? AND reference_id = ?)`;
    const onceArgs = [dealId, closedAt, teamId, type, ref];
    return [
      db.prepare(`UPDATE teams SET budget = budget + ? WHERE id = ? AND ${once}`).bind(amount, teamId, ...onceArgs),
      db.prepare(
        `INSERT INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date)
         SELECT ?, id, ?, ?, budget, ?, ?, ? FROM teams WHERE id = ? AND ${once}`,
      ).bind(crypto.randomUUID(), type, amount, description, ref, gameDate, teamId, ...onceArgs),
    ];
  };
  // Cizí klub z trhu není ve hře, jeho podíl jen odchází.
  const sellerInGame = deal.seller_team_id !== CPU_CLUB_ID;
  const [claim] = await db.batch([
    db.prepare(
      `UPDATE transfer_installments SET status = 'settled', remaining = 0, closed_at = ?
        WHERE id = ? AND status = 'active' AND remaining = ? AND (SELECT budget FROM teams WHERE id = ?) >= ?`,
    ).bind(closedAt, dealId, deal.remaining, buyerClubTeamId, deal.remaining),
    ...money(buyerClubTeamId, "transfer_installment_settlement", -deal.remaining),
    ...(sellerInGame ? money(deal.seller_team_id, "transfer_installment_settlement_income", deal.remaining) : []),
  ]);
  if ((claim.meta?.changes ?? 0) === 0) return { ok: false, status: 409, error: "Dluh nebo peníze na účtu se mezitím změnily. Zkus to znovu." };

  if (sellerInGame) {
    const { smsToClub, notifyClub } = await import("../services/transfer-actions");
    const amount = crowns(deal.remaining);
    await smsToClub(db, deal.seller_team_id, `💰 ${deal.player_name} je doplacený. Klub ${deal.buyer_name} poslal celý zbytek najednou: ${amount}. Další splátky už nepřijdou.`, "SMS o doplacení splátek");
    await notifyClub(env, deal.seller_team_id, `💰 ${deal.player_name} je doplacený`, `Klub ${deal.buyer_name} poslal celý zbytek najednou: ${amount}.`, "/finance", "oznámení o doplacení splátek");
  }
  return { ok: true, paid: deal.remaining };
}

/**
 * Hráč prodaný dál: zbytek dluhu za něj se hned doplatí původnímu klubu a procenta
 * z příštího přestupu se vyplatí z ceny prodeje. Volá se po dokončení prodeje.
 */
/** Výchovné: kolik procent z každého dalšího prodeje odchovance dostane klub, který ho vychoval. */
export const TRAINING_COMPENSATION_PCT = 2;

export async function settleOnResale(
  db: D1Database,
  args: {
    playerId: string; ownerClubTeamId: string; saleAmount: number; saleOfferId: string; gameDate: string;
    /** Klub, který hráče vychoval (`players.raised_by_team_id`, načtený před přesunem hráče). */
    raisedByTeamId?: string | null;
  },
): Promise<{ settled: number; sellOn: number; trainingCompensation: number }> {
  const out = { settled: 0, sellOn: 0, trainingCompensation: 0 };
  out.trainingCompensation = await payTrainingCompensation(db, args)
    .catch((e) => { logger.error({ module: "installments" }, `výchovné za ${args.playerId}`, e); return 0; });

  const deal = await db.prepare(
    `SELECT id, seller_team_id, player_name, remaining FROM transfer_installments
      WHERE player_id = ? AND buyer_team_id = ? AND status = 'active' LIMIT 1`,
  ).bind(args.playerId, args.ownerClubTeamId).first<{ id: string; seller_team_id: string; player_name: string; remaining: number }>()
    .catch((e) => { logger.warn({ module: "installments" }, "load deal for resale", e); return null; });
  if (deal && deal.remaining > 0) {
    const claim = await db.prepare(
      "UPDATE transfer_installments SET status = 'settled', remaining = 0, closed_at = ? WHERE id = ? AND status = 'active'",
    ).bind(new Date().toISOString(), deal.id).run()
      .catch((e) => { logger.error({ module: "installments" }, `settle deal ${deal.id}`, e); return null; });
    if (claim && (claim.meta?.changes ?? 0) > 0) {
      const desc = `Doplacení splátek za ${deal.player_name} při dalším prodeji`;
      const ref = `inst-settle-${deal.id}`;
      await recordTransaction(db, args.ownerClubTeamId, "transfer_installment_settlement", -deal.remaining, desc, args.gameDate, ref);
      if (deal.seller_team_id !== CPU_CLUB_ID) {
        await recordTransaction(db, deal.seller_team_id, "transfer_installment_settlement_income", deal.remaining, desc, args.gameDate, ref);
      }
      out.settled = deal.remaining;
    }
  }

  const clause = await db.prepare(
    `SELECT id, beneficiary_team_id, player_name, pct FROM sell_on_clauses
      WHERE player_id = ? AND owner_team_id = ? AND status = 'active' LIMIT 1`,
  ).bind(args.playerId, args.ownerClubTeamId).first<{ id: string; beneficiary_team_id: string; player_name: string; pct: number }>()
    .catch((e) => { logger.warn({ module: "installments" }, "load sell-on clause", e); return null; });
  if (clause && args.saleAmount > 0) {
    const share = sellOnShare(args.saleAmount, clause.pct);
    const claim = await db.prepare(
      "UPDATE sell_on_clauses SET status = 'paid', paid_amount = ?, paid_offer_id = ?, resolved_at = ? WHERE id = ? AND status = 'active'",
    ).bind(share, args.saleOfferId, new Date().toISOString(), clause.id).run()
      .catch((e) => { logger.error({ module: "installments" }, `pay sell-on ${clause.id}`, e); return null; });
    if (claim && (claim.meta?.changes ?? 0) > 0 && share > 0) {
      const desc = `${clause.pct} % z prodeje: ${clause.player_name}`;
      const ref = `sellon-${clause.id}`;
      await recordTransaction(db, args.ownerClubTeamId, "sell_on_fee", -share, desc, args.gameDate, ref);
      await recordTransaction(db, clause.beneficiary_team_id, "sell_on_income", share, desc, args.gameDate, ref);
      out.sellOn = share;
    }
  }
  return out;
}

/**
 * Výchovné (Hattrick, „mateřský klub“; přání uživatele 2026-11-29): když odchovance prodává jiný klub
 * než ten, který ho vychoval, dostane mateřský klub 2 % z ceny. Platí prodávající z utržených peněz,
 * nové peníze nevznikají. Prodej vlastního odchovance mateřským klubem nic neplatí. Jedna nabídka
 * platí jednou (`reference_id`).
 */
async function payTrainingCompensation(
  db: D1Database,
  args: { playerId: string; ownerClubTeamId: string; saleAmount: number; saleOfferId: string; gameDate: string; raisedByTeamId?: string | null },
): Promise<number> {
  if (!args.raisedByTeamId || args.saleAmount <= 0) return 0;
  const mother = await db.prepare("SELECT COALESCE(parent_team_id, id) AS id FROM teams WHERE id = ?").bind(args.raisedByTeamId)
    .first<{ id: string }>();
  if (!mother || mother.id === args.ownerClubTeamId) return 0;
  const share = Math.round(args.saleAmount * TRAINING_COMPENSATION_PCT / 100);
  if (share <= 0) return 0;
  const ref = `homegrown-${args.saleOfferId}`;
  const paid = await db.prepare("SELECT 1 AS x FROM transactions WHERE reference_id = ? LIMIT 1").bind(ref).first<{ x: number }>();
  if (paid) return 0;
  const player = await db.prepare(
    "SELECT first_name || ' ' || last_name AS name FROM players WHERE id = ? UNION ALL SELECT first_name || ' ' || last_name FROM departed_players WHERE id = ? LIMIT 1",
  ).bind(args.playerId, args.playerId).first<{ name: string }>()
    .catch((e) => { logger.warn({ module: "installments" }, `jméno odchovance ${args.playerId}`, e); return null; });
  const desc = `Výchovné ${TRAINING_COMPENSATION_PCT} %: ${player?.name ?? "odchovanec"}`;
  await recordTransaction(db, args.ownerClubTeamId, "training_compensation", -share, desc, args.gameDate, ref);
  await recordTransaction(db, mother.id, "training_compensation_income", share, desc, args.gameDate, ref);
  return share;
}

const loanFeeSellOnRef = (loanContractId: string) => `sellon-loan-${loanContractId}`;

/**
 * Hráč s doložkou o procentech šel na placené hostování: procenta z poplatku dostane klub,
 * kterému doložka patří, hned. Doložka běží dál (hráč se vrátí a příští přestup ji teprve
 * uzavře). Bez toho šla doložka obejít: hostování za skutečnou cenu a odkup za korunu.
 * Vrací vyplacenou částku. Jedno hostování platí jednou (`reference_id` podle smlouvy).
 */
export async function paySellOnFromLoanFee(
  db: D1Database,
  args: { playerId: string; ownerClubTeamId: string; loanFee: number; loanContractId: string; gameDate: string },
): Promise<number> {
  if (args.loanFee <= 0) return 0;
  const clause = await db.prepare(
    `SELECT id, beneficiary_team_id, player_name, pct FROM sell_on_clauses
      WHERE player_id = ? AND owner_team_id = ? AND status = 'active' LIMIT 1`,
  ).bind(args.playerId, args.ownerClubTeamId).first<{ id: string; beneficiary_team_id: string; player_name: string; pct: number }>();
  if (!clause) return 0;
  const share = sellOnShare(args.loanFee, clause.pct);
  if (share <= 0 || await loanFeeSellOnPaid(db, args.loanContractId)) return 0;
  const desc = `${clause.pct} % z poplatku za hostování: ${clause.player_name}`;
  const ref = loanFeeSellOnRef(args.loanContractId);
  await recordTransaction(db, args.ownerClubTeamId, "sell_on_fee", -share, desc, args.gameDate, ref);
  await recordTransaction(db, clause.beneficiary_team_id, "sell_on_income", share, desc, args.gameDate, ref);
  return share;
}

/** Vyplatila se už z poplatku za tohle hostování procenta z doložky? */
export async function loanFeeSellOnPaid(db: D1Database, loanContractId: string): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS paid FROM transactions WHERE reference_id = ? LIMIT 1")
    .bind(loanFeeSellOnRef(loanContractId)).first<{ paid: number }>();
  return !!row;
}

/**
 * Běžící doložka o procentech z příštího přestupu hráče, nebo null. Hráče s doložkou jde jen
 * prodat: propuštěním ani výměnou by klub, kterému procenta patří, nedostal nic.
 * Bez catch schválně: když dotaz selže, má akce spadnout, ne doložku obejít.
 */
export async function activeSellOnClause(db: D1Database, playerId: string): Promise<{ pct: number; beneficiaryName: string | null } | null> {
  const row = await db.prepare(
    `SELECT c.pct, t.name AS beneficiary_name FROM sell_on_clauses c LEFT JOIN teams t ON t.id = c.beneficiary_team_id
      WHERE c.player_id = ? AND c.status = 'active' LIMIT 1`,
  ).bind(playerId).first<{ pct: number; beneficiary_name: string | null }>();
  return row ? { pct: row.pct, beneficiaryName: row.beneficiary_name } : null;
}

/** Proč hráče nejde propustit ani vyhodit po incidentu, nebo null. */
export async function sellOnReleaseError(db: D1Database, playerId: string, playerName: string): Promise<string | null> {
  const clause = await activeSellOnClause(db, playerId);
  return clause
    ? `${playerName} má doložku: ${clause.pct} % z příštího přestupu pro ${clause.beneficiaryName ?? "bývalý klub"}. Propustit ho nejde, můžeš ho prodat.`
    : null;
}

/** Hráč odešel bez peněz (propuštění, konec kariéry, zmizení): procenta propadnou. Splátky běží dál. */
export async function lapseSellOnClauses(db: D1Database, playerId: string): Promise<void> {
  await db.prepare("UPDATE sell_on_clauses SET status = 'lapsed', resolved_at = ? WHERE player_id = ? AND status = 'active'")
    .bind(new Date().toISOString(), playerId).run()
    .catch((e) => logger.warn({ module: "installments" }, "lapse sell-on clauses", e));
}

/** Nejvýš MAX_ACTIVE_INSTALLMENT_DEALS rozjetých splátkových přestupů na kupujícího. */
export async function installmentLimitError(db: D1Database, buyerClubTeamId: string): Promise<string | null> {
  const active = await db.prepare("SELECT COUNT(*) AS n FROM transfer_installments WHERE buyer_team_id = ? AND status = 'active'")
    .bind(buyerClubTeamId).first<{ n: number }>();
  return (active?.n ?? 0) >= MAX_ACTIVE_INSTALLMENT_DEALS
    ? `Na splátky můžeš mít najednou nejvýš ${MAX_ACTIVE_INSTALLMENT_DEALS} hráče. Nejdřív některého doplať, jde to v Můj tým → Závazky.`
    : null;
}

/** Nejvyšší týdenní splátka dohody (poslední doplácí zaokrouhlení). */
export function weeklyInstallment(t: TransferTerms): number {
  if (t.installments <= 0) return 0;
  const s = transferSchedule(t);
  return Math.max(s.installmentAmount, s.lastInstallment);
}

/**
 * Strop splátek: všechny týdenní splátky kupujícího dohromady nesmí přesáhnout jeho pravidelné
 * týdenní příjmy (stejné číslo jako „Příjmy / týd" ve Financích). `extraWeekly` = nová dohoda.
 */
export async function installmentBudgetError(db: D1Database, buyerClubTeamId: string, extraWeekly: number, buyerIsMe = true): Promise<string | null> {
  if (extraWeekly <= 0) return null;
  const { weeklyIncomeOf } = await import("../season/weekly-income");
  const [income, running] = await Promise.all([
    weeklyIncomeOf(db, buyerClubTeamId),
    db.prepare("SELECT COALESCE(SUM(installment_amount), 0) AS weekly FROM transfer_installments WHERE buyer_team_id = ? AND status = 'active'")
      .bind(buyerClubTeamId).first<{ weekly: number }>(),
  ]);
  const weekly = (running?.weekly ?? 0) + extraWeekly;
  if (weekly <= income.total) return null;
  return buyerIsMe
    ? `Splátky by byly ${weekly.toLocaleString("cs")} Kč týdně, klub vydělá ${income.total.toLocaleString("cs")} Kč. Zvyš zálohu nebo počet splátek.`
    // Protistraně bez čísel: kolik kupující vydělá, je jeho věc.
    : "Kupující by takové splátky neutáhl. Navrhni vyšší zálohu nebo víc splátek.";
}

