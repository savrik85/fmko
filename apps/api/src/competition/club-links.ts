/**
 * Propojené kluby: víc účtů téhož člověka.
 *
 * Stejného majitele kód nepozná, každý účet má vlastní user_id. Propojení proto
 * zapisuje admin ručně do `club_links`, kluby se stejným `group_id` patří jednomu
 * člověku. Za propojené se berou i dva A-týmy pod jedním user_id.
 *
 * Mezi propojenými kluby neprojde přestup, hostování, výměna, odkup z hostování,
 * podpis propuštěného hráče, nabídnutí do poptávky ani sázka na zápas toho druhého.
 * A-tým a jeho U21 jsou jeden klub, přesun mezi nimi se neblokuje.
 *
 * Propojení je veřejné: profil týmu ukazuje, se kterým klubem má stejného majitele.
 * Co už běží (hostování, splátky), doběhne. Srpnové oznámení slíbilo amnestii.
 */

import { marketValue } from "@okresni-masina/shared";
import { logger } from "../lib/logger";

const M = "club-links";

/** Hlášky pro klub, kterému propojení něco zablokovalo. */
export const LINKED_CLUBS_ERRORS = {
  transfer: "Kluby mají stejného majitele. Přestupy, hostování ani výměny mezi nimi pravidla soutěže nepovolují.",
  freeAgent: "Hráče propuštěného z klubu se stejným majitelem podepsat nemůžeš.",
  demandPitch: "Klubu se stejným majitelem hráče přes poptávku nenabídneš.",
  bet: "Na zápasy klubu se stejným majitelem se nesází.",
  bazaar: "Kluby mají stejného majitele. Vybavení si mezi sebou v bazaru neprodávají.",
} as const;

const VIRTUAL_TEAM_ID = "virtual_ai";

interface ClubRow {
  club_team_id: string;
  user_id: string | null;
  group_id: string | null;
}

async function clubOf(db: D1Database, teamId: string): Promise<ClubRow | null> {
  return db.prepare(
    `SELECT club.id AS club_team_id, club.user_id, l.group_id
       FROM teams t
       JOIN teams club ON club.id = COALESCE(t.parent_team_id, t.id)
       LEFT JOIN club_links l ON l.team_id = club.id
      WHERE t.id = ?`,
  ).bind(teamId).first<ClubRow>();
}

function isHumanUser(userId: string | null): userId is string {
  return !!userId && userId !== "ai";
}

/**
 * Majitel klubu: lidský účet, a u klubu, který převzal AI trenér (opuštěný klub, spec 3.1),
 * jeho bývalý vlastník. Ten se ke klubu může vrátit, takže přes AI klub nesmí přelévat
 * hráče ani peníze do svých ostatních klubů. `SELECT *`, ať kontrola funguje i nad
 * databází bez sloupce `ai_former_user_id` (klub bez převzetí ho prostě nemá).
 */
async function ownerOf(db: D1Database, club: ClubRow): Promise<string | null> {
  if (isHumanUser(club.user_id)) return club.user_id;
  if (club.user_id !== "ai") return null;
  const row = await db.prepare("SELECT * FROM teams WHERE id = ?").bind(club.club_team_id).first<Record<string, unknown>>();
  const former = row?.ai_former_user_id;
  return typeof former === "string" && isHumanUser(former) ? former : null;
}

/**
 * Patří dvě soupisky propojeným klubům?
 *
 * Bez try/catch schválně: přestup, který proklouzne kvůli chybě čtení,
 * je horší než chyba, kterou manažer zopakuje.
 */
export async function areClubsLinked(db: D1Database, teamA: string | null | undefined, teamB: string | null | undefined): Promise<boolean> {
  if (!teamA || !teamB || teamA === VIRTUAL_TEAM_ID || teamB === VIRTUAL_TEAM_ID) return false;
  const [a, b] = await Promise.all([clubOf(db, teamA), clubOf(db, teamB)]);
  if (!a || !b || a.club_team_id === b.club_team_id) return false;
  if (isHumanUser(a.user_id) && a.user_id === b.user_id) return true;
  // Převzatý klub zůstává ve své skupině `club_links` (zápis admina se nemaže).
  if (a.group_id != null && a.group_id === b.group_id) return true;
  // Bez zápisu: klub převzatý AI trenérem dál patří bývalému vlastníkovi. Dva AI kluby
  // bez převzetí propojené nejsou, AI kluby nejsou jeden majitel.
  if (a.user_id !== "ai" && b.user_id !== "ai") return false;
  const [ownerA, ownerB] = await Promise.all([ownerOf(db, a), ownerOf(db, b)]);
  return ownerA != null && ownerA === ownerB;
}

/** A-týmy propojené s klubem, kam patří `teamId` (parametr ?1), bez klubu samotného. */
const LINKED_CLUBS_CTE = `
  WITH me AS (
    SELECT club.id AS club_id, club.user_id, l.group_id
      FROM teams t
      JOIN teams club ON club.id = COALESCE(t.parent_team_id, t.id)
      LEFT JOIN club_links l ON l.team_id = club.id
     WHERE t.id = ?1
  ),
  linked_clubs AS (
    SELECT l.team_id AS club_id FROM club_links l, me
     WHERE me.group_id IS NOT NULL AND l.group_id = me.group_id AND l.team_id <> me.club_id
    UNION
    SELECT c.id FROM teams c, me
     WHERE c.parent_team_id IS NULL AND me.user_id IS NOT NULL AND me.user_id <> 'ai'
       AND c.user_id = me.user_id AND c.id <> me.club_id
  )`;

/** Všechny soupisky (A-týmy i U21) klubů propojených s klubem, kam patří `teamId`. */
export async function linkedTeamIds(db: D1Database, teamId: string): Promise<Set<string>> {
  const rows = await db.prepare(
    `${LINKED_CLUBS_CTE}
     SELECT t.id FROM teams t WHERE COALESCE(t.parent_team_id, t.id) IN (SELECT club_id FROM linked_clubs)`,
  ).bind(teamId).all<{ id: string }>();
  return new Set(rows.results.map((r) => r.id));
}

/** Kluby se stejným majitelem pro profil týmu. Jen A-týmy, U21 patří pod ně. */
export async function sameOwnerClubs(db: D1Database, teamId: string): Promise<Array<{ id: string; name: string }>> {
  const rows = await db.prepare(
    `${LINKED_CLUBS_CTE}
     SELECT t.id, t.name FROM teams t WHERE t.id IN (SELECT club_id FROM linked_clubs) ORDER BY t.name`,
  ).bind(teamId).all<{ id: string; name: string }>();
  return rows.results;
}

// ── Přehled pro admina ─────────────────────────────────────────────────────

export interface ClubBrief {
  teamId: string;
  name: string;
  email: string | null;
  district: string | null;
}

export interface LinkGroup {
  groupId: string;
  clubs: Array<ClubBrief & { note: string | null; linkedAt: string }>;
}

/** Klub v přehledu dvojic; `groupId` je skupina, kam ho admin už zapsal. */
export type PairClub = ClubBrief & { groupId: string | null };

export interface SuspiciousPair {
  a: PairClub;
  b: PairClub;
  friendlies: number;
  transfers: number;
  loans: number;
  /** Kolik korun se mezi nimi přelilo v přijatých nabídkách a sázkách v přátelácích, oběma směry. */
  money: number;
  linked: boolean;
}

interface PairStats { friendlies: number; transfers: number; loans: number; money: number }

/** Jak moc dvojice stojí za pohled. Přestup váží víc než přátelák. */
export function pairScore(s: PairStats): number {
  return s.friendlies + 3 * (s.transfers + s.loans);
}

/** Od kolika bodů se dvojice v přehledu ukáže. Tři přáteláky nebo jeden obchod. */
export const SUSPICIOUS_MIN_SCORE = 3;

function pairKey(x: string, y: string): string {
  return x < y ? `${x}|${y}` : `${y}|${x}`;
}

async function loadClubBriefs(db: D1Database, ids: string[]): Promise<Map<string, PairClub>> {
  if (ids.length === 0) return new Map();
  const rows = await db.prepare(
    `SELECT t.id, t.name, u.email, v.district, l.group_id
       FROM teams t
       LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN villages v ON v.id = t.village_id
       LEFT JOIN club_links l ON l.team_id = t.id
      WHERE t.id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).all<{ id: string; name: string; email: string | null; district: string | null; group_id: string | null }>();
  return new Map(rows.results.map((r) => [r.id, { teamId: r.id, name: r.name, email: r.email, district: r.district, groupId: r.group_id }]));
}

/** Zapsaná propojení po skupinách. */
export async function listLinkGroups(db: D1Database): Promise<LinkGroup[]> {
  const rows = await db.prepare(
    "SELECT team_id, group_id, note, created_at FROM club_links ORDER BY group_id, created_at",
  ).all<{ team_id: string; group_id: string; note: string | null; created_at: string }>();
  const briefs = await loadClubBriefs(db, rows.results.map((r) => r.team_id));
  const groups = new Map<string, LinkGroup>();
  for (const r of rows.results) {
    const brief = briefs.get(r.team_id) ?? { teamId: r.team_id, name: "(klub nenalezen)", email: null, district: null };
    const group = groups.get(r.group_id) ?? { groupId: r.group_id, clubs: [] };
    group.clubs.push({ teamId: brief.teamId, name: brief.name, email: brief.email, district: brief.district, note: r.note, linkedAt: r.created_at });
    groups.set(r.group_id, group);
  }
  return [...groups.values()];
}

export type LinkClubsResult =
  | { linked: true; groupId: string; added: string[] }
  | { linked: false; reason: "same_club" | "not_found" | "different_groups" };

/**
 * Zapíše, že dva kluby patří jednomu člověku. Soupiska U21 se bere jako její áčko.
 * Klub, který už ve skupině je, v ní zůstane a druhý se přidá k němu. Dvě různé
 * skupiny se nespojují, o tom musí rozhodnout člověk.
 */
export async function linkClubs(db: D1Database, teamA: string, teamB: string, note: string | null): Promise<LinkClubsResult> {
  const [a, b] = await Promise.all([clubOf(db, teamA), clubOf(db, teamB)]);
  if (!a || !b) return { linked: false, reason: "not_found" };
  if (a.club_team_id === b.club_team_id) return { linked: false, reason: "same_club" };
  if (a.group_id && b.group_id && a.group_id !== b.group_id) return { linked: false, reason: "different_groups" };

  const groupId = a.group_id ?? b.group_id ?? `g-${a.club_team_id.slice(0, 8)}`;
  const added = [a, b].filter((club) => !club.group_id).map((club) => club.club_team_id);
  if (added.length > 0) {
    await db.batch(added.map((id) => db.prepare(
      "INSERT INTO club_links (team_id, group_id, note) VALUES (?, ?, ?)",
    ).bind(id, groupId, note)));
    logger.info({ module: M }, `propojené kluby ${groupId}: přidáno ${added.join(", ")}`);
  }
  return { linked: true, groupId, added };
}

/**
 * Dvojice lidských klubů, které spolu nejčastěji hrají přáteláky a obchodují.
 *
 * Nic netrestá, jen ukazuje stopu. Rozhoduje admin: z přehledu pozná, koho propojit.
 */
export async function suspiciousPairs(db: D1Database, limit = 20): Promise<SuspiciousPair[]> {
  const stats = new Map<string, PairStats & { x: string; y: string }>();
  const statsFor = (x: string, y: string) => {
    const key = pairKey(x, y);
    let s = stats.get(key);
    if (!s) {
      s = { x: x < y ? x : y, y: x < y ? y : x, friendlies: 0, transfers: 0, loans: 0, money: 0 };
      stats.set(key, s);
    }
    return s;
  };

  // Sázka v přáteláku je další cesta, jak přelít peníze, proto se přičítá k obchodům.
  const friendlies = await db.prepare(
    `SELECT challenger_team_id AS x, challenged_team_id AS y, COUNT(*) AS n,
            SUM(CASE WHEN stake_status = 'paid' THEN stake ELSE 0 END) AS staked
       FROM challenges WHERE status = 'played'
      GROUP BY MIN(challenger_team_id, challenged_team_id), MAX(challenger_team_id, challenged_team_id)`,
  ).all<{ x: string; y: string; n: number; staked: number | null }>()
    .catch((e) => { logger.error({ module: M }, "přáteláky pro přehled dvojic", e); return { results: [] as Array<{ x: string; y: string; n: number; staked: number | null }> }; });
  for (const r of friendlies.results) {
    const pair = statsFor(r.x, r.y);
    pair.friendlies += r.n;
    pair.money += r.staked ?? 0;
  }

  // Nabídka drží soupisku, dvojice se počítá za kluby (U21 patří pod A-tým).
  const deals = await db.prepare(
    `SELECT COALESCE(f.parent_team_id, f.id) AS x, COALESCE(t.parent_team_id, t.id) AS y,
            o.offer_type, COUNT(*) AS n, SUM(COALESCE(o.counter_amount, o.offer_amount, 0)) AS money
       FROM transfer_offers o
       JOIN teams f ON f.id = o.from_team_id
       JOIN teams t ON t.id = o.to_team_id
      WHERE o.status = 'accepted' AND f.user_id <> 'ai' AND t.user_id <> 'ai'
        AND COALESCE(f.parent_team_id, f.id) <> COALESCE(t.parent_team_id, t.id)
      GROUP BY 1, 2, 3`,
  ).all<{ x: string; y: string; offer_type: string | null; n: number; money: number | null }>()
    .catch((e) => { logger.error({ module: M }, "přestupy pro přehled dvojic", e); return { results: [] as Array<{ x: string; y: string; offer_type: string | null; n: number; money: number | null }> }; });
  for (const r of deals.results) {
    const s = statsFor(r.x, r.y);
    if (r.offer_type === "loan") s.loans += r.n;
    else s.transfers += r.n;
    s.money += r.money ?? 0;
  }

  const top = [...stats.values()]
    .filter((s) => pairScore(s) >= SUSPICIOUS_MIN_SCORE)
    .sort((p, q) => pairScore(q) - pairScore(p) || q.money - p.money)
    .slice(0, limit);

  const briefs = await loadClubBriefs(db, [...new Set(top.flatMap((s) => [s.x, s.y]))]);
  const missing = (id: string): PairClub =>
    ({ teamId: id, name: "(klub nenalezen)", email: null, district: null, groupId: null });

  return top.map((s) => {
    const a = briefs.get(s.x) ?? missing(s.x);
    const b = briefs.get(s.y) ?? missing(s.y);
    return {
      a, b,
      friendlies: s.friendlies, transfers: s.transfers, loans: s.loans, money: s.money,
      linked: a.groupId != null && a.groupId === b.groupId,
    };
  });
}

// ── Přestupy za podezřelou cenu ────────────────────────────────────────────

/** Kolikanásobek (nebo zlomek) tržní hodnoty už stojí za pohled. */
export const OFF_PRICE_RATIO = 3;
/** Jak daleko do minulosti přehled sahá. */
export const OFF_PRICE_DAYS = 30;

export interface OffPriceTransfer {
  offerId: string;
  resolvedAt: string;
  playerId: string;
  playerName: string;
  age: number | null;
  position: string | null;
  rating: number | null;
  buyer: { teamId: string; name: string };
  seller: { teamId: string; name: string };
  /** Zaplacená částka a tržní hodnota hráčů, kteří šli výměnou opačným směrem. */
  paid: number;
  swapValue: number;
  marketValue: number;
  /** (paid + swapValue) / marketValue */
  ratio: number;
  linked: boolean;
}

/** Je cena mimo pásmo třetina až trojnásobek tržní hodnoty? */
export function isOffPrice(price: number, value: number): boolean {
  if (value <= 0) return false;
  return price > value * OFF_PRICE_RATIO || price < value / OFF_PRICE_RATIO;
}

/**
 * Trvalé přestupy mezi lidskými kluby za poslední měsíc s cenou nad trojnásobkem nebo pod
 * třetinou tržní hodnoty. Přehled dvojic výš skóruje jen počet obchodů, jeden přestup za
 * nesmyslnou cenu v něm zapadne. Jen čtení: nic neblokuje, rozhoduje admin.
 *
 * Tržní hodnota se počítá z dnešního hodnocení a věku hráče, ne z doby přestupu, takže
 * u hráče, který se od té doby hodně změnil, je poměr jen orientační.
 */
export async function offPriceTransfers(db: D1Database, now: Date = new Date(), limit = 50): Promise<OffPriceTransfer[]> {
  const since = new Date(now.getTime() - OFF_PRICE_DAYS * 86_400_000).toISOString();
  const rows = await db.prepare(
    `SELECT o.id, o.resolved_at, o.player_id, COALESCE(o.counter_amount, o.offer_amount, 0) AS paid,
            COALESCE(p.first_name, dp.first_name) AS first_name, COALESCE(p.last_name, dp.last_name) AS last_name,
            COALESCE(p.age, dp.age) AS age, COALESCE(p.position, dp.position) AS position,
            COALESCE(p.overall_rating, dp.overall_rating) AS rating,
            bc.id AS buyer_id, bc.name AS buyer_name, sc.id AS seller_id, sc.name AS seller_name
       FROM transfer_offers o
       JOIN teams f ON f.id = o.from_team_id
       JOIN teams t ON t.id = o.to_team_id
       JOIN teams bc ON bc.id = COALESCE(f.parent_team_id, f.id)
       JOIN teams sc ON sc.id = COALESCE(t.parent_team_id, t.id)
       LEFT JOIN players p ON p.id = o.player_id
       LEFT JOIN departed_players dp ON dp.id = o.player_id
      WHERE o.status = 'accepted' AND COALESCE(o.offer_type, 'transfer') <> 'loan'
        AND bc.user_id <> 'ai' AND sc.user_id <> 'ai' AND bc.id <> sc.id
        AND o.resolved_at >= ?
      ORDER BY o.resolved_at DESC LIMIT 500`,
  ).bind(since).all<{
    id: string; resolved_at: string; player_id: string; paid: number; first_name: string | null; last_name: string | null;
    age: number | null; position: string | null; rating: number | null;
    buyer_id: string; buyer_name: string; seller_id: string; seller_name: string;
  }>().catch((e) => { logger.error({ module: M }, "přestupy pro přehled cen", e); return { results: [] as never[] }; });
  if (rows.results.length === 0) return [];

  const { loadSwapPlayers } = await import("../transfers/swap-players");
  const swaps = await loadSwapPlayers(db, rows.results.map((r) => r.id))
    .catch((e) => { logger.error({ module: M }, "hráči na výměnu pro přehled cen", e); return new Map<string, never[]>(); });

  const out: OffPriceTransfer[] = [];
  for (const r of rows.results) {
    // Hráč, o kterém už databáze nic neví, se ocenit nedá.
    if (r.rating == null) continue;
    const value = marketValue(r.rating, r.age ?? 26, r.position);
    const swapValue = (swaps.get(r.id) ?? []).reduce(
      (sum, sp) => sum + (sp.overall_rating != null ? marketValue(sp.overall_rating, sp.age ?? 26, sp.position) : 0), 0);
    const price = r.paid + swapValue;
    if (!isOffPrice(price, value)) continue;
    out.push({
      offerId: r.id, resolvedAt: r.resolved_at, playerId: r.player_id,
      playerName: r.first_name ? `${r.first_name} ${r.last_name ?? ""}`.trim() : "(hráč nenalezen)",
      age: r.age, position: r.position, rating: r.rating,
      buyer: { teamId: r.buyer_id, name: r.buyer_name }, seller: { teamId: r.seller_id, name: r.seller_name },
      paid: r.paid, swapValue, marketValue: value, ratio: Math.round((price / value) * 100) / 100,
      linked: await areClubsLinked(db, r.buyer_id, r.seller_id)
        .catch((e) => { logger.warn({ module: M }, "propojení klubů v přehledu cen", e); return false; }),
    });
  }
  // Nejdál od tržní hodnoty nahoře, ať už směrem nahoru, nebo dolů.
  const distance = (x: OffPriceTransfer) => Math.abs(Math.log(Math.max(x.ratio, 0.001)));
  return out.sort((a, b) => distance(b) - distance(a)).slice(0, limit);
}
