/**
 * Data pro odznaky v menu. Web se na ně ptá při změně stránky a každou minutu,
 * takže tu nesmí být nic navíc. Plné `GET /teams/:teamId/offers` (game.ts) dělá
 * dvanáct dotazů za sebou a k tomu tři až čtyři na každou nabídku (poplatky), a když
 * je v 18:00 databáze vytížená zápasovým kolem, bylo to nejčastější pětistovkou.
 *
 * Odznak nabídek počítá web (`countUnseenOffers` v apps/web/src/lib/seen-offers.ts) z `on_turn`
 * a `seen`. Viděné nabídky drží databáze podle účtu (offers_seen) jako otisk stavu: id, stav,
 * částka a kdo táhl naposled (`offerFingerprint` v packages/shared). Hodnoty se proto počítají
 * stejně jako v plném přehledu. Kdyby se otisk lišil od toho, co stránka Přestupy označí
 * jako viděné, svítil by odznak i po zhlédnutí nabídek.
 */

import { Hono } from "hono";
import { offerFingerprint, type FingerprintedOffer } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { requireAuth, requireOwnedTeamRead } from "../auth/middleware";
import { resolveClubTeamId } from "../transfers/offer-club-scope";
import { logger } from "../lib/logger";

export const menuBadgesRouter = new Hono<{ Bindings: Bindings }>();

interface SeenFingerprint {
  /** Otisk, ve kterém trenér nabídku viděl naposled. */
  seen_fingerprint: string | null;
}

interface OfferBadgeRow extends SeenFingerprint {
  id: string;
  status: string;
  offer_amount: number;
  counter_amount: number | null;
  last_action_club_id: string | null;
}

interface BidBadgeRow extends SeenFingerprint {
  id: string;
  status: string;
  amount: number;
  counter_amount: number | null;
  last_action_by: string | null;
}

type Role = "buyer" | "seller";

/** Soupisky klubu: A-tým a jeho U21. */
const CLUB_SQUADS = "SELECT id FROM teams WHERE id = ? OR parent_team_id = ?";

/** `last_action_by` drží soupisku (i U21), tah se ale počítá za klub. */
const OFFER_COLUMNS = `o.id, o.status, o.offer_amount, o.counter_amount,
  COALESCE((SELECT COALESCE(la.parent_team_id, la.id) FROM teams la WHERE la.id = o.last_action_by), o.last_action_by)
    AS last_action_club_id,
  s.fingerprint AS seen_fingerprint`;

const BID_COLUMNS = "b.id, b.status, b.amount, b.counter_amount, b.last_action_by, s.fingerprint AS seen_fingerprint";

/** V jakém stavu nabídku naposled viděl trenér klubu. Parametr: id klubu. */
const seenBy = (offerId: "o.id" | "b.id") =>
  `LEFT JOIN offers_seen s ON s.offer_id = ${offerId} AND s.user_id = (SELECT user_id FROM teams WHERE id = ?)`;

/**
 * Na tahu je klub, pokud poslední akce nebyla jeho. Starší nabídky bez `last_action_by`:
 * u čekající je na tahu prodávající, u protinabídky kupující.
 */
function offerOnTurn(row: OfferBadgeRow, clubTeamId: string, role: Role): boolean {
  if (row.last_action_club_id != null) return row.last_action_club_id !== clubTeamId;
  return row.status === "pending" ? role === "seller" : role === "buyer";
}

/** Bidy z trhu: tah podle soupisky, u starých bez `last_action_by` je na tahu prodávající. */
function bidOnTurn(row: BidBadgeRow, teamId: string, role: Role): boolean {
  if (row.last_action_by != null) return row.last_action_by !== teamId;
  return role === "seller";
}

// GET /api/teams/:teamId/menu-badges/offers — aktivní nabídky jen s poli pro odznak.
// Stejné výběry (JOINy, stavy) jako GET /teams/:teamId/offers, aby se počty shodovaly.
menuBadgesRouter.get("/teams/:teamId/menu-badges/offers", async (c) => {
  const teamId = c.req.param("teamId");
  const denied = await requireOwnedTeamRead(c, teamId);
  if (denied) return denied;
  const db = c.env.DB;
  const clubTeamId = await resolveClubTeamId(db, teamId) ?? teamId;
  // Nabídka po lhůtě na odpověď se mezi aktivní nepočítá (stejně jako ve výpisu nabídek).
  const activeSince = new Date().toISOString();

  // Jeden balík místo čtyř dotazů za sebou. Chybu nechytáme: web při ní nechá odznak,
  // jak byl, kdežto prázdný seznam by odznak tiše zhasnul.
  const [incoming, outgoing, incomingBids, outgoingBids] = await db.batch([
    db.prepare(
      `SELECT ${OFFER_COLUMNS}
         FROM transfer_offers o JOIN players p ON p.id = o.player_id ${seenBy("o.id")}
        WHERE o.to_team_id IN (${CLUB_SQUADS}) AND o.status IN ('pending','countered') AND o.expires_at > ?`,
    ).bind(teamId, clubTeamId, clubTeamId, activeSince),
    db.prepare(
      `SELECT ${OFFER_COLUMNS}
         FROM transfer_offers o JOIN players p ON p.id = o.player_id JOIN teams t ON t.id = o.to_team_id ${seenBy("o.id")}
        WHERE o.from_team_id IN (${CLUB_SQUADS}) AND o.status IN ('pending','countered') AND o.expires_at > ?`,
    ).bind(teamId, clubTeamId, clubTeamId, activeSince),
    db.prepare(
      `SELECT ${BID_COLUMNS}
         FROM transfer_bids b
         JOIN transfer_listings l ON l.id = b.listing_id
         JOIN players p ON p.id = l.player_id
         JOIN teams t ON t.id = b.team_id
         ${seenBy("b.id")}
        WHERE l.team_id = ? AND b.status IN ('pending','countered') AND l.status = 'active'`,
    ).bind(teamId, teamId),
    db.prepare(
      `SELECT ${BID_COLUMNS}
         FROM transfer_bids b
         JOIN transfer_listings l ON l.id = b.listing_id
         JOIN players p ON p.id = l.player_id
         JOIN teams t ON t.id = l.team_id
         ${seenBy("b.id")}
        WHERE b.team_id = ? AND b.status IN ('pending','countered') AND l.status = 'active'`,
    ).bind(teamId, teamId),
  ]);

  const badge = <T extends FingerprintedOffer & SeenFingerprint>({ seen_fingerprint, ...row }: T, onTurn: boolean) =>
    ({ ...row, on_turn: onTurn, seen: seen_fingerprint === offerFingerprint(row) });
  const offers = (rows: unknown[], role: Role) =>
    (rows as OfferBadgeRow[]).map((r) => badge(r, offerOnTurn(r, clubTeamId, role)));
  const bids = (rows: unknown[], role: Role) =>
    (rows as BidBadgeRow[]).map((r) => badge(r, bidOnTurn(r, teamId, role)));

  return c.json({
    incoming: offers(incoming.results, "seller"),
    outgoing: offers(outgoing.results, "buyer"),
    incomingBids: bids(incomingBids.results, "seller"),
    outgoingBids: bids(outgoingBids.results, "buyer"),
  });
});

// PUT /api/me/offers-seen — trenér právě viděl tyhle nabídky. `seen` je mapa id → otisk toho,
// co měl na obrazovce. Nabídka, která se mezitím změnila, tak zůstane nepřečtená.
const MAX_SEEN_OFFERS = 200;
const MAX_FINGERPRINT_LENGTH = 200;

menuBadgesRouter.use("/me/offers-seen", requireAuth);

menuBadgesRouter.put("/me/offers-seen", async (c) => {
  const { userId } = c.get("session" as never) as { userId: string };
  const body = await c.req.json<{ seen?: unknown }>().catch((e) => {
    logger.warn({ module: "menu-badges" }, "viděné nabídky: neplatné JSON", e);
    return {} as { seen?: unknown };
  });
  const entries = body.seen && typeof body.seen === "object" && !Array.isArray(body.seen) ? Object.entries(body.seen) : null;
  const valid = entries !== null && entries.length <= MAX_SEEN_OFFERS && entries.every(([id, fingerprint]) =>
    typeof fingerprint === "string" && fingerprint.length <= MAX_FINGERPRINT_LENGTH && fingerprint.startsWith(`${id}:`));
  if (!valid) return c.json({ error: "Neplatný seznam nabídek." }, 400);
  if (entries.length === 0) return c.json({ ok: true });
  await c.env.DB.prepare(
    `INSERT INTO offers_seen (user_id, offer_id, fingerprint)
     SELECT ?1, key, value FROM json_each(?2) WHERE true
     ON CONFLICT (user_id, offer_id) DO UPDATE SET fingerprint = excluded.fingerprint, seen_at = excluded.seen_at
      WHERE offers_seen.fingerprint != excluded.fingerprint`,
  ).bind(userId, JSON.stringify(body.seen)).run();
  return c.json({ ok: true });
});

// ── Co je nového ──
// Seznam novinek je ve webu (apps/web/src/data/release-notes.ts), databáze drží jen otisk
// posledního přečteného záznamu „datum|nadpis“. Patří účtu, takže odznak zhasne na všech zařízeních.

const NOTE_KEY = /^\d{4}-\d{2}-\d{2}\|.{1,200}$/u;

menuBadgesRouter.use("/me/release-notes-seen", requireAuth);

menuBadgesRouter.get("/me/release-notes-seen", async (c) => {
  const { userId } = c.get("session" as never) as { userId: string };
  const row = await c.env.DB.prepare("SELECT release_notes_seen AS key FROM users WHERE id = ?").bind(userId).first<{ key: string | null }>();
  return c.json({ key: row?.key ?? null });
});

menuBadgesRouter.put("/me/release-notes-seen", async (c) => {
  const { userId } = c.get("session" as never) as { userId: string };
  const body = await c.req.json<{ key?: unknown }>().catch((e) => {
    logger.warn({ module: "menu-badges" }, "přečtené novinky: neplatné JSON", e);
    return {} as { key?: unknown };
  });
  if (typeof body.key !== "string" || !NOTE_KEY.test(body.key)) return c.json({ error: "Neplatný záznam novinek." }, 400);
  // Zařízení se starší verzí webu zná jen starší záznam a novější přečtení nesmí přepsat.
  await c.env.DB.prepare(
    `UPDATE users SET release_notes_seen = ?1
      WHERE id = ?2 AND (release_notes_seen IS NULL OR substr(release_notes_seen, 1, 10) <= substr(?1, 1, 10))`,
  ).bind(body.key, userId).run();
  return c.json({ ok: true });
});
