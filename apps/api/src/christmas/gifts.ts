/**
 * Dárek od Ježíška pro klub (web /vanoce/darek).
 *
 * Na Štědrý den od poledne dostane každý klub s trenérem SMS a jeden dárek k rozbalení. Co v něm je,
 * se losuje až při rozbalení, z toho, co klub zrovna nemá: další úroveň vybavení, menší stavba
 * na stadionu, základní trenérský kurz zdarma nebo hotovost. Všechno má podobnou hodnotu
 * a vybírá se jen z věcí, které by si klub ten den mohl sám koupit.
 */

import { CHRISTMAS_YEAR, isChristmasGiftTime } from "@okresni-masina/shared";
import { canTakeBasicCourse } from "../coach/courses";
import { getTeamGameDate } from "../community/manager-relations";
import { logger } from "../lib/logger";
import { sendSystemSMS } from "../messaging/system-sms";
import { recordTransaction } from "../season/finance-processor";
import { getEquipmentOptions, setEquipmentLevel } from "../services/equipment";
import { getStadiumUpgradeOptions } from "../services/stadium";
import { recordStadiumBuild } from "../stadium/build-history";
import { claimStadiumUpgrade } from "../stadium/upgrade-claim";

const M = "christmas-gifts";
const SENDER = "Ježíšek";
const GIFT_PAGE = "/vanoce/darek?zpet=%2Ftelefon";
const SMS_TEXT = "Veselé Vánoce! 🎄 V kabině pod stromečkem leží dárek pro tvůj klub. Rozbal ho a uvidíš, co v něm je.";

/** Hotovost v dárku. Ostatní dárky mají cenu v rozmezí okolo ní. */
export const GIFT_CASH = 15_000;
export const GIFT_MIN_VALUE = 12_000;
export const GIFT_MAX_VALUE = 20_000;

/** Stavby, které nic nestojí provozem. Tribuny chybí schválně: ty jde do 48 hodin vrátit za peníze. */
const GIFT_FACILITIES: readonly string[] = ["showers", "toilets", "parking", "fence", "entrance_gate"];

export type GiftKind = "cash" | "equipment" | "stadium" | "course";

export interface GiftContent {
  kind: GiftKind;
  item: string | null;
  level: number | null;
  value: number | null;
  title: string;
  detail: string;
  effect: string | null;
}

export interface GiftView {
  opened: boolean;
  /** Null, dokud je dárek zabalený. */
  content: Pick<GiftContent, "kind" | "title" | "detail" | "effect"> | null;
}

interface GiftRow {
  opened_at: string | null;
  kind: GiftKind | null;
  title: string | null;
  detail: string | null;
  effect: string | null;
}

const inGiftRange = (cost: number) => cost >= GIFT_MIN_VALUE && cost <= GIFT_MAX_VALUE;

/** Z čeho se klubu losuje, podle druhu dárku. Hotovost je tam vždycky, ostatní jen když klubu něco chybí. */
export async function loadGiftPool(db: D1Database, teamId: string): Promise<GiftContent[][]> {
  const [equipment, stadium, course] = await Promise.all([
    getEquipmentOptions(db, teamId),
    getStadiumUpgradeOptions(db, teamId),
    canTakeBasicCourse(db, teamId),
  ]);
  const pool: GiftContent[][] = [
    [{
      kind: "cash", item: null, level: null, value: GIFT_CASH,
      title: `${GIFT_CASH.toLocaleString("cs-CZ")} Kč`, detail: "Peníze už leží na klubovém účtu.", effect: null,
    }],
    (equipment?.upgrades ?? []).filter((u) => !u.locked && inGiftRange(u.cost)).map((u) => ({
      kind: "equipment", item: u.category, level: u.nextLevel, value: u.cost,
      title: `${u.label}, úroveň ${u.nextLevel}`, detail: u.description, effect: u.effect,
    })),
    (stadium ?? []).filter((u) => GIFT_FACILITIES.includes(u.facility) && !u.locked && inGiftRange(u.cost)).map((u) => ({
      kind: "stadium", item: u.facility, level: u.nextLevel, value: u.cost,
      title: `${u.label}, úroveň ${u.nextLevel}`, detail: "Na stadionu už stojí.", effect: u.effect,
    })),
  ];
  if (course) {
    pool.push([{
      kind: "course", item: null, level: null, value: null,
      title: "Základní kurz zdarma",
      detail: "Platí na kterýkoli základní kurz v Trenérské škole. Přihlas se, až se ti to bude hodit.", effect: null,
    }]);
  }
  return pool.filter((gifts) => gifts.length > 0);
}

/** Nejdřív druh, pak kus, ať klub s dlouhým seznamem chybějícího vybavení nedostane vždycky vybavení. */
function drawGift(pool: GiftContent[][], random: () => number): GiftContent {
  const gifts = pool[Math.floor(random() * pool.length)];
  return gifts[Math.floor(random() * gifts.length)];
}

async function applyGift(db: D1Database, teamId: string, gift: GiftContent): Promise<void> {
  if (gift.kind === "cash") {
    await recordTransaction(db, teamId, "christmas_gift", GIFT_CASH, "Dárek od Ježíška", await getTeamGameDate(db, teamId), `christmas-${CHRISTMAS_YEAR}`);
  } else if (gift.kind === "equipment" && gift.item && gift.level) {
    await setEquipmentLevel(db, teamId, gift.item, gift.level);
  } else if (gift.kind === "stadium" && gift.item && gift.level) {
    if (!await claimStadiumUpgrade(db, teamId, gift.item, gift.level - 1, gift.level)) {
      throw new Error(`stavba ${gift.item} už má jinou úroveň`);
    }
    await recordStadiumBuild(db, {
      teamId, facility: gift.item, label: `${gift.title.split(",")[0]} (dárek od Ježíška)`,
      fromLevel: gift.level - 1, toLevel: gift.level, cost: 0,
    });
  }
  // Kurz se nepřipisuje hned: trenér ho použije při přihlášce (course-voucher.ts).
}

async function loadGift(db: D1Database, teamId: string): Promise<GiftRow | null> {
  return db.prepare("SELECT opened_at, kind, title, detail, effect FROM christmas_gifts WHERE team_id = ? AND year = ?")
    .bind(teamId, CHRISTMAS_YEAR).first<GiftRow>();
}

function toView(row: GiftRow): GiftView {
  if (!row.opened_at || !row.kind) return { opened: false, content: null };
  return { opened: true, content: { kind: row.kind, title: row.title ?? "", detail: row.detail ?? "", effect: row.effect } };
}

/** Dárek klubu, nebo null, když žádný nedostal. */
export async function getGift(db: D1Database, teamId: string): Promise<GiftView | null> {
  const row = await loadGift(db, teamId);
  return row ? toView(row) : null;
}

/**
 * Rozbalí dárek. Obsah patří tomu, kdo první zapsal `opened_at`, takže dvojklik ani druhé
 * zařízení nedostane nic navíc, jen uvidí stejný dárek. Když se obsah nepodaří připsat,
 * dárek zůstane zabalený a chyba jde dál.
 */
export async function openGift(db: D1Database, teamId: string, now: Date, random: () => number = Math.random): Promise<GiftView | null> {
  const row = await loadGift(db, teamId);
  if (!row) return null;
  if (row.opened_at) return toView(row);

  const gift = drawGift(await loadGiftPool(db, teamId), random);
  const claimed = await db.prepare(
    `UPDATE christmas_gifts SET opened_at = ?, kind = ?, item = ?, level = ?, value = ?, title = ?, detail = ?, effect = ?
      WHERE team_id = ? AND year = ? AND opened_at IS NULL`,
  ).bind(now.toISOString(), gift.kind, gift.item, gift.level, gift.value, gift.title, gift.detail, gift.effect, teamId, CHRISTMAS_YEAR).run();
  if (claimed.meta.changes === 0) return getGift(db, teamId);

  try {
    await applyGift(db, teamId, gift);
  } catch (e) {
    logger.error({ module: M, teamId }, `dárek ${gift.kind} ${gift.item ?? ""} se nepřipsal, zůstává zabalený`, e);
    await db.prepare(
      `UPDATE christmas_gifts SET opened_at = NULL, kind = NULL, item = NULL, level = NULL, value = NULL, title = NULL, detail = NULL, effect = NULL
        WHERE team_id = ? AND year = ?`,
    ).bind(teamId, CHRISTMAS_YEAR).run();
    throw e;
  }
  logger.info({ module: M, teamId }, `rozbalený dárek: ${gift.kind} ${gift.item ?? ""}`);
  return { opened: true, content: { kind: gift.kind, title: gift.title, detail: gift.detail, effect: gift.effect } };
}

/** Je SMS o letošním dárku opravdu v telefonu? `sendSystemSMS` chybu zápisu jen zaloguje. */
async function giftSmsArrived(db: D1Database, teamId: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS found FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN christmas_gifts g ON g.team_id = c.team_id AND g.year = ?
      WHERE c.team_id = ? AND c.title = ? AND m.sent_at >= g.delivered_at LIMIT 1`,
  ).bind(CHRISTMAS_YEAR, teamId, SENDER).first<{ found: number }>();
  return row !== null;
}

/**
 * Doručí dárek jednomu klubu a pošle o něm SMS. False = klub už ho má. Bez SMS by se o dárku
 * nikdo nedozvěděl, proto se při jejím selhání stáhne a chyba jde dál.
 */
export async function deliverGift(db: D1Database, teamId: string): Promise<boolean> {
  const claimed = await db.prepare("INSERT INTO christmas_gifts (team_id, year) VALUES (?, ?) ON CONFLICT (team_id, year) DO NOTHING")
    .bind(teamId, CHRISTMAS_YEAR).run();
  if (claimed.meta.changes === 0) return false;
  try {
    await sendSystemSMS(db, teamId, SENDER, SMS_TEXT, { type: "guide", href: GIFT_PAGE, label: "🎁 Rozbalit dárek" });
    if (!await giftSmsArrived(db, teamId)) throw new Error("SMS o dárku se nezapsala");
  } catch (e) {
    await db.prepare("DELETE FROM christmas_gifts WHERE team_id = ? AND year = ? AND opened_at IS NULL").bind(teamId, CHRISTMAS_YEAR).run();
    throw e;
  }
  return true;
}

/**
 * Hodinový běh telefonu (index.ts): na Štědrý den rozdá dárky klubům, které ho ještě nemají.
 * Klub, u kterého to selže, přijde na řadu za hodinu.
 */
export async function deliverChristmasGifts(db: D1Database, now: Date): Promise<number> {
  if (!isChristmasGiftTime(now)) return 0;
  const { results } = await db.prepare(
    `SELECT t.id FROM teams t
       LEFT JOIN christmas_gifts g ON g.team_id = t.id AND g.year = ?
      WHERE g.team_id IS NULL AND t.user_id != 'ai'
        AND t.parent_team_id IS NULL AND t.name NOT LIKE 'DELETED-%'`,
  ).bind(CHRISTMAS_YEAR).all<{ id: string }>();
  let delivered = 0;
  for (const team of results) {
    try {
      if (await deliverGift(db, team.id)) delivered++;
    } catch (e) {
      logger.error({ module: M, teamId: team.id }, "dárek se nepodařilo doručit", e);
    }
  }
  return delivered;
}
