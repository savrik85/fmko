/**
 * Messaging API — in-game phone / SMS system.
 * Konverzace: "Kabina" (skupinový), 1:1 hráči, 1:1 manažeři, systém.
 */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { photoKey } from "../messaging/player-photo";
import { pushPhoneMessage } from "../community/phone-push";
import { PLAYER_GONE_HINT, playerInClub } from "../messaging/player-reach";
import { staffIdOfParticipant } from "../staff/staff-conversation";
import { loadStaffMember, type ClubStaff } from "../staff/staff-member";
import { isTaskOption, openOffers, takeOffer } from "../staff/staff-offers";
import { answeredFromData, replyAsStaff } from "../staff/staff-sms";
import { staffQuestions } from "../staff/staff-topics";
import { PHONE_MESSAGE_MAX, TOO_LONG_ERROR, cleanPhoneMessage, pageLimit } from "../messaging/limits";
import { claimPlayerTurn, visibleAwaiting } from "../messaging/player-turn";
import { requireTeamOwnership, requireAdmin, requirePrivateTeamRead } from "../auth/middleware";
import { listGroupChatsForTeam } from "./group-chats";
import { sendWebPushToTeam, getNotificationPreferences } from "../community/web-push";

const messagingRouter = new Hono<{ Bindings: Bindings }>();

// Write operace (odesílání zpráv, mark-read, vytváření konverzací) vyžadují ownership.
messagingRouter.use("/teams/:teamId/*", requireTeamOwnership);
// Telefon je soukromý: obecný `requireTeamOwnership` čtení propouští, takže se
// hlídá na každé jeho cestě zvlášť. Dřív šly cizí SMS i vyjednávání číst bez přihlášení.
messagingRouter.use("/teams/:teamId/conversations", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/conversations/*", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/missed-calls", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/notifications", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/contacts", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/phone-credit", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/unread-count", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/voice-messages/*", requirePrivateTeamRead);
messagingRouter.use("/teams/:teamId/photos/*", requirePrivateTeamRead);
// Admin broadcast endpointy vyžadují admin session.
messagingRouter.use("/admin/*", requireAdmin);

function uuid(): string {
  return crypto.randomUUID();
}

/** Id zprávy z webu (crypto.randomUUID). */
const CLIENT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function parseAiThreadState(raw: unknown): { awaiting: "coach" | "player" | "done" | "reading"; scenarioId?: string; resolution?: { summary?: string; tone?: string; offended?: boolean } | null } | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    return {
      awaiting: visibleAwaiting(parsed),
      scenarioId: parsed.scenario_id,
      resolution: parsed.resolution ?? null,
    };
  } catch (e) {
    logger.warn({ module: "messaging" }, "parseAiThreadState", e);
    return null;
  }
}

// GET /api/teams/:teamId/conversations — seznam konverzací
messagingRouter.get("/teams/:teamId/conversations", async (c) => {
  const teamId = c.req.param("teamId");

  let result = await c.env.DB.prepare(
    `SELECT * FROM conversations WHERE team_id = ? ORDER BY pinned DESC, REPLACE(last_message_at, 'T', ' ') DESC`
  ).bind(teamId).all().catch((e) => { logger.warn({ module: "messaging" }, "fetch conversations", e); return { results: [] }; });

  // Auto-init conversations if none exist
  if (result.results.length === 0) {
    const players = await c.env.DB.prepare(
      "SELECT id, first_name, last_name, nickname, avatar FROM players WHERE team_id = ?"
    ).bind(teamId).all().catch((e) => { logger.warn({ module: "messaging" }, "fetch players for init", e); return { results: [] }; });

    if (players.results.length > 0) {
      const playerData = players.results.map((p) => ({
        id: p.id as string,
        firstName: p.first_name as string,
        lastName: p.last_name as string,
        nickname: (p.nickname as string) || undefined,
        avatar: p.avatar as string,
      }));
      await initTeamConversations(c.env.DB, teamId, playerData).catch((e) => logger.warn({ module: "messaging" }, "auto-init conversations", e));

      result = await c.env.DB.prepare(
        `SELECT * FROM conversations WHERE team_id = ? ORDER BY pinned DESC, REPLACE(last_message_at, 'T', ' ') DESC`
      ).bind(teamId).all().catch((e) => { logger.warn({ module: "messaging" }, "re-fetch conversations after init", e); return { results: [] }; });
    }
  }

  const convs = result.results
    .filter((row) => row.last_message_text && (row.last_message_text as string).length > 0)
    .map((row) => ({
      id: row.id as string,
      type: row.type as string,
      title: row.title as string,
      participantId: row.participant_id as string | null,
      participantAvatar: row.participant_avatar ? JSON.parse(row.participant_avatar as string) : null,
      lastMessageText: row.last_message_text as string | null,
      lastMessageAt: row.last_message_at as string | null,
      unreadCount: row.unread_count as number,
      pinned: row.pinned === 1,
      aiThreadActive: (row.ai_thread_active as number) === 1,
      aiThreadState: parseAiThreadState(row.ai_thread_state),
    }));

  // Merge group chats (globální, okresní a ligový). Vždy zobrazit, i prázdné.
  const groupChats = await listGroupChatsForTeam(c.env.DB, teamId)
    .catch((e) => { logger.warn({ module: "messaging" }, "list group chats for merge", e); return []; });

  const merged = [...convs, ...groupChats];
  // Pinned v existujících konverzacích zachovat nahoře, ostatní podle last_message_at DESC.
  merged.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const at = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const bt = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    return bt - at;
  });

  return c.json(merged);
});

/**
 * Zmeškané hovory.
 *
 * Vlastní endpoint, ne součást konverzací: hovor není zpráva, nedá se na něj
 * odpovědět a telefon si ho drží v jiné záložce.
 */
messagingRouter.get("/teams/:teamId/missed-calls", async (c) => {
  const teamId = c.req.param("teamId");
  const { nactiHovory, neprectenychHovoru } = await import("../messaging/missed-calls");
  const [hovory, neprectene] = await Promise.all([
    nactiHovory(c.env.DB, teamId),
    neprectenychHovoru(c.env.DB, teamId),
  ]);
  const { VOLAJICI_LABEL } = await import("../engine/missed-calls");
  return c.json({
    unread: neprectene,
    calls: hovory.map((h) => ({
      id: h.id,
      volajici: h.volajici,
      volajiciLabel: (VOLAJICI_LABEL as Record<string, string>)[h.volajici] ?? h.volajici,
      jmeno: h.jmeno,
      duvod: h.duvod,
      pocet: h.pocet,
      gameDate: h.game_date,
      seen: h.seen === 1,
    })),
  });
});

/** Seznam otevřen, hovory přestávají svítit. */
messagingRouter.post("/teams/:teamId/missed-calls/seen", async (c) => {
  const { oznacHovoryPrectene } = await import("../messaging/missed-calls");
  await oznacHovoryPrectene(c.env.DB, c.req.param("teamId"));
  return c.json({ ok: true });
});

const STAFF_GONE_HINT = "V klubu už nepracuje, zprávy zůstávají jen ke čtení.";

/** Zaměstnanec, se kterým se vlákno vede. `gone` = z klubu odešel, odpověď by nikdo nenapsal. */
async function staffContact(db: D1Database, teamId: string, participantId: string | null | undefined): Promise<{ staff: ClubStaff | null; gone: boolean }> {
  const staffId = staffIdOfParticipant(participantId);
  const staff = staffId ? await loadStaffMember(db, teamId, staffId) : null;
  return { staff, gone: staffId !== null && staff === null };
}

// GET /api/teams/:teamId/conversations/:convId — zprávy v konverzaci
/**
 * Dá se do téhle konverzace psát, a co to stojí?
 *
 * `sms` = odpovídá model a strhává se kredit (hráči, kabina).
 * `imessage` = odpovídá člověk nebo deterministická logika, tedy zdarma
 * (druhý trenér, vůdce kotle s otevřeným vláknem).
 * `canReply: false` = jednosměrné oznámení, vstupní pole nemá co dělat.
 */
function odpovidatLze(
  type: string,
  threadActive: boolean,
  opts: { title?: string; participantId?: string | null } = {},
): {
  canReply: boolean;
  channel: "sms" | "imessage" | null;
  replyHint?: string;
  replyHintHref?: string;
  /** Text odkazu k nápovědě. Dřív byl na frontendu natvrdo „Otevřít Fanoušky". */
  replyHintLabel?: string;
} {
  if (type === "player" || type === "squad_group") return { canReply: true, channel: "sms" };
  if (type === "manager") return { canReply: true, channel: "imessage" };
  // Majiteli firmy se dá napsat kdykoli (prosba o příspěvek, odpověď na jeho SMS). Odpovídá
  // model jako hráč (sponsors/owner-chat.ts), proto placená SMS. Musí být před pravidlem
  // otevřeného vlákna: během „píše…" a při čekající SMS majitele je vlákno otevřené taky.
  if (opts.participantId?.startsWith("so-")) return { canReply: true, channel: "sms" };
  // Zaměstnanec klubu (staff/staff-sms.ts). Jestli v klubu ještě je, hlídá `staffContact`.
  if (staffIdOfParticipant(opts.participantId)) return { canReply: true, channel: "sms" };
  // Starosta (zasedání zastupitelstva, villages/council-db.ts): proslov se píše zdarma, odpověď s prodlevou.
  if (opts.participantId?.startsWith("vo-")) return { canReply: true, channel: "imessage" };
  // Správce haly (vánoční turnaj O zlatého kapra): přihláška a ranní příhody, píše se zdarma.
  if (opts.participantId?.startsWith("gc-")) return { canReply: true, channel: "imessage" };
  // Vůdce fanoušků čeká na odpověď jen dokud vlákno běží; pak už se nemá kdo ozvat.
  if (type === "system" && threadActive) return { canReply: true, channel: "imessage" };

  // Vůdce party není úřad — s ním konverzace skončila, ale jednat se s ním dá dál.
  if (opts.participantId?.startsWith("fl-")) {
    return {
      canReply: false,
      channel: null,
      replyHint: "Tahle výměna skončila. Domluvit se s partou můžeš na stránce Fanoušci.",
      replyHintHref: "/fanousci",
      replyHintLabel: "Otevřít Fanoušky",
    };
  }

  // Výběr veteránů má odehráno, o puštění hráčů už se nerozhoduje (veterans/release.ts).
  if (opts.participantId?.startsWith("vl-")) {
    return { canReply: false, channel: null, replyHint: "Výběr už od tebe nic nepotřebuje.", replyHintHref: "/veterani", replyHintLabel: "Otevřít Ligu veteránů" };
  }

  return {
    canReply: false,
    channel: null,
    replyHint: `${opts.title ?? "Odesílatel"} posílá jen oznámení, odpovídat nejde.`,
  };
}

/**
 * Patří hráč z konverzace pořád ke klubu? Chyba dotazu = ano: kvůli výpadku DB se
 * vlákno nezamyká, odeslání by stejně selhalo jinde.
 */
async function playerStillReachable(db: D1Database, playerId: string | null, teamId: string): Promise<boolean> {
  if (!playerId) return false;
  return playerInClub(db, playerId, teamId)
    .catch((e) => { logger.warn({ module: "messaging" }, `ověření adresáta ${playerId}`, e); return true; });
}

messagingRouter.get("/teams/:teamId/conversations/:convId", async (c) => {
  const teamId = c.req.param("teamId");
  const convId = c.req.param("convId");
  const limit = pageLimit(c.req.query("limit"));
  const before = c.req.query("before"); // cursor pagination

  // Ověřit že konverzace patří tomuto týmu + načíst AI thread state
  const convOwner = await c.env.DB.prepare(
    "SELECT team_id, type, title, participant_id, participant_avatar, ai_thread_active, ai_thread_state FROM conversations WHERE id = ?",
  ).bind(convId).first<{
    team_id: string; type: string; title: string; participant_id: string | null;
    participant_avatar: string | null; ai_thread_active: number; ai_thread_state: string | null;
  }>()
    .catch((e) => { logger.warn({ module: "messaging" }, "conv ownership check", e); return null; });
  if (!convOwner || convOwner.team_id !== teamId) return c.json({ error: "Konverzace nenalezena" }, 404);

  // Trucující hráč (transferUnrest) → dohody podle toho, proč chtěl odejít (chips na FE).
  // Nabízejí se po celou dobu truce, i uprostřed rozhovoru po zatrhnutém přestupu: tam je
  // dohoda tah trenéra a hráč na ni odpoví. Jiný rozhovor dohody skrývá.
  let unrest: {
    level: number; levelText: string; teamName?: string; mood: string; reasons: string | null; pledge: string | null; canAct: boolean;
    /** Proč teď dohoda nejde (už dnes byla jedna), jinak null. */
    blockedText: string | null;
    actions: { id: string; label: string; description: string; message: string }[];
  } | null = null;
  const threadState = (() => {
    try { return convOwner.ai_thread_active === 1 ? JSON.parse(convOwner.ai_thread_state ?? "{}") as { scenario_id?: string; awaiting?: string } : null; } catch { return null; }
  })();
  const unrestThreadOk = !threadState || threadState.scenario_id === "rejected_offer";
  if (convOwner.type === "player" && convOwner.participant_id && unrestThreadOk) {
    try {
      const playerRow = await c.env.DB.prepare(
        `SELECT p.first_name, p.life_context, p.personality, p.coach_relationship, current_team.captain_id, p.loan_from_team_id,
                COALESCE(current_team.parent_team_id, current_team.id) AS current_club_id
         FROM players p
         JOIN teams current_team ON current_team.id = p.team_id
         LEFT JOIN teams owner_team ON owner_team.id = p.loan_from_team_id
         WHERE p.id = ? AND (
           COALESCE(current_team.parent_team_id, current_team.id) = ?
           OR COALESCE(owner_team.parent_team_id, owner_team.id) = ?
         )`,
      ).bind(convOwner.participant_id, teamId, teamId).first<{ first_name: string; life_context: string | null; personality: string | null; coach_relationship: number | null; captain_id: string | null; loan_from_team_id: string | null; current_club_id: string | null }>();
      const lc = playerRow?.life_context ? JSON.parse(playerRow.life_context) : {};
      if (lc?.transferUnrest?.level > 0) {
        const { availableActions, unrestMoodQuote, unrestMoodText, pledgeText, dealCooldownText } = await import("../transfers/unrest");
        const { reasonsText } = await import("../transfers/unrest-reasons");
        const seasonRow = await c.env.DB.prepare("SELECT number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1")
          .first<{ number: number }>().catch((e) => { logger.warn({ module: "messaging" }, "load season for unrest", e); return null; });
        const pers = playerRow?.personality ? JSON.parse(playerRow.personality) : {};
        const u = lc.transferUnrest;
        unrest = {
          level: u.level,
          levelText: unrestMoodText(u.level),
          teamName: u.teamName,
          mood: unrestMoodQuote(convOwner.participant_id, u.level, u.teamName),
          reasons: u.reasons?.length ? reasonsText(u.reasons) : null,
          pledge: pledgeText(u),
          canAct: !threadState || threadState.awaiting === "coach",
          blockedText: dealCooldownText(u),
          actions: availableActions(u, lc, {
            seasonNumber: seasonRow?.number ?? null, patriotism: pers.patriotism ?? 50, discipline: pers.discipline ?? 50,
            leadership: pers.leadership ?? 30, coachRelationship: playerRow?.coach_relationship ?? 50,
            isCaptain: playerRow?.captain_id === convOwner.participant_id,
            ownedHere: playerRow?.loan_from_team_id == null && playerRow?.current_club_id === teamId,
            clubId: teamId,
          }).map((a) => ({ ...a, message: a.message.replace("{name}", playerRow?.first_name ?? "") })),
        };
      }
    } catch (e) { logger.warn({ module: "messaging" }, "load unrest for conversation", e); }
  }

  // Hráč, který v klubu už není (přestup, konec kariéry): vlákno zůstává ke čtení,
  // psát do něj nejde. Odpověď by nepřišla a SMS by stála kredit naprázdno.
  const playerGone = convOwner.type === "player" && !(await playerStillReachable(c.env.DB, convOwner.participant_id, teamId));
  const { staff, gone: staffGone } = await staffContact(c.env.DB, teamId, convOwner.participant_id);

  let query = "SELECT * FROM messages WHERE conversation_id = ?";
  const binds: unknown[] = [convId];

  if (before) {
    query += " AND sent_at < ?";
    binds.push(before);
  }

  query += " ORDER BY sent_at DESC LIMIT ?";
  binds.push(limit);

  const result = await c.env.DB.prepare(query).bind(...binds).all().catch((e) => { logger.warn({ module: "messaging" }, "fetch messages", e); return { results: [] }; });

  const messages = result.results.map((row) => ({
    id: row.id,
    senderType: row.sender_type,
    senderId: row.sender_id,
    senderName: row.sender_name,
    body: row.body,
    metadata: row.metadata ? JSON.parse(row.metadata as string) : null,
    sentAt: row.sent_at,
    read: row.read === 1,
  })).reverse(); // chronological order

  // Mark as read
  await c.env.DB.prepare(
    "UPDATE messages SET read = 1 WHERE conversation_id = ? AND read = 0"
  ).bind(convId).run().catch((e) => logger.warn({ module: "messaging" }, "mark messages read", e));
  await c.env.DB.prepare(
    "UPDATE conversations SET unread_count = 0 WHERE id = ?"
  ).bind(convId).run().catch((e) => logger.warn({ module: "messaging" }, "reset unread count", e));

  return c.json({
    messages,
    // Hlavička konverzace jde s detailem, ne ze seznamu. Čerstvě založená
    // konverzace v cachovaném seznamu být nemusí a stránka pak místo jména
    // hráče ukázala otazník.
    conversation: {
      id: convId,
      type: convOwner.type,
      title: convOwner.title,
      participantId: convOwner.participant_id,
      participantAvatar: (() => {
        if (!convOwner.participant_avatar) return null;
        try { return JSON.parse(convOwner.participant_avatar); } catch (e) {
          logger.warn({ module: "messaging" }, "nečitelný avatar konverzace", e);
          return null;
        }
      })(),
    },
    // Kdo na druhé straně vůbec odpoví — rozhoduje server, ne frontend.
    // Většina systémových konverzací je jednosměrné oznámení (svaz, pořadatel,
    // sportovní ředitel); psát do nich by znamenalo mluvit do zdi.
    ...(playerGone || staffGone
      ? { canReply: false, channel: null, replyHint: playerGone ? PLAYER_GONE_HINT : STAFF_GONE_HINT, readOnly: true }
      : odpovidatLze(convOwner.type, convOwner.ai_thread_active === 1, {
        title: convOwner.title,
        participantId: convOwner.participant_id,
      })),
    // Zaměstnanec: nejdřív úkoly, které z jeho odpovědi plynou, potom hotové otázky.
    ...(staff ? { quickQuestions: [...await openOffers(c.env.DB, staff, convId), ...staffQuestions(staff.role)] } : {}),
    aiThreadActive: convOwner.ai_thread_active === 1,
    aiThreadState: parseAiThreadState(convOwner.ai_thread_state),
    participantId: convOwner.participant_id,
    unrest,
  });
});

/**
 * Nahrávka hlasovky od hráče (`messages.metadata.type = "voice"`).
 *
 * Na rozdíl od chorálů a hymny je to soukromá zpráva trenérovi, takže jde přes
 * přihlášení (`requirePrivateTeamRead` výše). `<audio src>` token poslat neumí,
 * web si proto nahrávku stáhne s hlavičkou a přehraje ji z blobu.
 */
messagingRouter.get("/teams/:teamId/voice-messages/:messageId/audio", async (c) => {
  const teamId = c.req.param("teamId");
  const messageId = c.req.param("messageId");
  const row = await c.env.DB.prepare(
    `SELECT json_extract(m.metadata, '$.audioKey') AS audio_key
       FROM messages m JOIN conversations cv ON cv.id = m.conversation_id
      WHERE m.id = ? AND cv.team_id = ?`,
  ).bind(messageId, teamId).first<{ audio_key: string | null }>()
    .catch((e) => { logger.warn({ module: "messaging" }, `hlasovka ${messageId}`, e); return null; });
  if (!row?.audio_key) return c.json({ error: "Hlasovka neexistuje" }, 404);

  const obj = await c.env.SEED_DATA.get(row.audio_key);
  if (!obj) return c.json({ error: "Nahrávka není k dispozici" }, 404);
  // Hlasovky hráčů jsou wav, trenérovy nahrávky z prohlížeče webm nebo mp4.
  return new Response(obj.body, {
    headers: { "Content-Type": obj.httpMetadata?.contentType ?? "audio/wav", "Cache-Control": "private, max-age=86400" },
  });
});

// GET /api/teams/:teamId/photos/:messageId — fotka, kterou hráč poslal se zprávou (player-photo.ts).
// Stejně jako hlasovky jen pro vlastní tým. Nová appka bere fotky přes /player-photos/:id níž,
// tahle cesta zůstává pro prohlížeče se starou verzí.
messagingRouter.get("/teams/:teamId/photos/:messageId", async (c) => {
  const teamId = c.req.param("teamId");
  const messageId = c.req.param("messageId");
  const row = await c.env.DB.prepare(
    `SELECT json_extract(m.metadata, '$.photoKey') AS photo_key
       FROM messages m JOIN conversations cv ON cv.id = m.conversation_id
      WHERE m.id = ? AND cv.team_id = ?`,
  ).bind(messageId, teamId).first<{ photo_key: string | null }>()
    .catch((e) => { logger.warn({ module: "messaging" }, `fotka ${messageId}`, e); return null; });
  if (!row?.photo_key) return c.json({ error: "Fotka neexistuje" }, 404);
  const obj = await c.env.SEED_DATA.get(row.photo_key);
  if (!obj) return c.json({ error: "Fotka není k dispozici" }, 404);
  return new Response(obj.body, {
    headers: { "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg", "Cache-Control": "private, max-age=604800" },
  });
});

// GET /api/player-photos/:id — fotka od hráče podle náhodného id fotky (R2 `photos/<id>.jpg`).
// Bez přihlášení jako odkaz: id zná jen majitel konverzace (je v metadatech zprávy) a uhodnout
// nejde. Obyčejný odkaz umí přehrát i nahrávka v PostHogu; obrázek stažený s přihlášením do
// paměti prohlížeče ukázala jako rozbitý (2026-10-24).
messagingRouter.get("/player-photos/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[0-9a-f-]{36}$/.test(id)) return c.json({ error: "Neplatná fotka" }, 400);
  const obj = await c.env.SEED_DATA.get(photoKey(id));
  if (!obj) return c.json({ error: "Fotka neexistuje" }, 404);
  return new Response(obj.body, {
    headers: { "Content-Type": obj.httpMetadata?.contentType ?? "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" },
  });
});

// POST /api/teams/:teamId/conversations/:convId/voice-note — trenér nahrál hlasovou odpověď.
// Nahrávka se uloží a Whisper ji přepíše. Odeslání jde přes běžné odeslání zprávy
// (`voice` v těle), takže platí stejný kredit a stejné háčky jako u SMS.
messagingRouter.post("/teams/:teamId/conversations/:convId/voice-note", async (c) => {
  const teamId = c.req.param("teamId");
  const convId = c.req.param("convId");
  const conv = await c.env.DB.prepare(
    "SELECT team_id, type, participant_id, ai_thread_active FROM conversations WHERE id = ?",
  ).bind(convId).first<{ team_id: string; type: string; participant_id: string | null; ai_thread_active: number }>()
    .catch((e) => { logger.warn({ module: "messaging" }, "konverzace pro hlasovou odpověď", e); return null; });
  if (!conv || conv.team_id !== teamId) return c.json({ error: "Konverzace nenalezena" }, 404);
  const rule = odpovidatLze(conv.type, conv.ai_thread_active === 1, { participantId: conv.participant_id });
  if (!rule.canReply) return c.json({ error: "Do téhle konverzace se odpovídat nedá." }, 400);
  if (conv.type === "player" && !(await playerStillReachable(c.env.DB, conv.participant_id, teamId))) {
    return c.json({ error: PLAYER_GONE_HINT, readOnly: true }, 409);
  }
  if ((await staffContact(c.env.DB, teamId, conv.participant_id)).gone) return c.json({ error: STAFF_GONE_HINT, readOnly: true }, 409);

  const {
    COACH_AUDIO_TYPES, COACH_AUDIO_MAX_BYTES, COACH_AUDIO_MAX_SEC, pendingCoachAudioKey, transcribeCoachVoice, takeVoiceNoteQuota,
  } = await import("../messaging/coach-voice");
  const contentType = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = COACH_AUDIO_TYPES[contentType];
  if (!ext) return c.json({ error: "Nahrávka je v nepodporovaném formátu." }, 415);
  // Velikost podle hlavičky dřív, než se tělo načte do paměti.
  const declaredBytes = Number(c.req.header("Content-Length") ?? NaN);
  if (!Number.isFinite(declaredBytes)) return c.json({ error: "Chybí velikost nahrávky." }, 411);
  if (declaredBytes > COACH_AUDIO_MAX_BYTES) return c.json({ error: "Nahrávka je moc dlouhá." }, 413);

  // Stejné brzdy jako u SMS: vypnuté AI a došlý kredit se poznají před placeným přepisem.
  const { isAiEnabled } = await import("../lib/ai-provider");
  if (!c.env.AI || !(await isAiEnabled(c.env))) return c.json({ error: "Telefon je bez signálu, odpovídání je dočasně vypnuté." }, 503);
  if (rule.channel === "sms") {
    const { loadCredit } = await import("../messaging/phone-credit");
    const credit = await loadCredit(c.env.DB, teamId);
    if (credit.zbyva < credit.cenaSms) {
      return c.json({ error: `Na SMS ti nezbývá kredit, máš ${credit.zbyva} Kč a zpráva stojí ${credit.cenaSms} Kč. Dobije se zítra ráno.` }, 400);
    }
  }
  if (!(await takeVoiceNoteQuota(c.env.CACHE_KV, teamId))) {
    return c.json({ error: "Dnes už jsi nahrál hlasovek dost, zkus to zítra nebo napiš SMS." }, 429);
  }

  const audio = new Uint8Array(await c.req.arrayBuffer());
  if (audio.length < 1000) return c.json({ error: "Nahrávka je prázdná." }, 400);
  if (audio.length > COACH_AUDIO_MAX_BYTES) return c.json({ error: "Nahrávka je moc dlouhá." }, 413);
  const durationSec = Math.min(COACH_AUDIO_MAX_SEC, Math.max(1, Math.round(Number(c.req.query("durationSec")) || 1)));

  const transcript = await transcribeCoachVoice(c.env.AI, audio);
  if (!transcript) return c.json({ error: "Nahrávce nebylo rozumět, zkus to znovu a mluv blíž k mikrofonu." }, 422);

  const audioKey = pendingCoachAudioKey(teamId, uuid(), ext);
  const saved = await c.env.SEED_DATA.put(audioKey, audio, { httpMetadata: { contentType } })
    .catch((e) => { logger.warn({ module: "messaging" }, `uložení hlasové odpovědi ${audioKey}`, e); return null; });
  if (!saved) return c.json({ error: "Nahrávku se nepodařilo uložit." }, 500);
  return c.json({ audioKey, transcript, durationSec });
});

// POST /api/teams/:teamId/conversations/:convId/photo — trenér přikládá fotku k SMS hráči
// (messaging/coach-photo.ts). Model fotku hned popíše a zkontroluje (kolem 15 s), nevhodná
// neodejde. Fotka s popisem čeká v odkladu, odeslání jde přes běžné odeslání zprávy
// (`photo` v těle). Tělo je JPEG zmenšený prohlížečem.
messagingRouter.post("/teams/:teamId/conversations/:convId/photo", async (c) => {
  const teamId = c.req.param("teamId");
  const convId = c.req.param("convId");
  const conv = await c.env.DB.prepare(
    "SELECT team_id, type, participant_id, ai_thread_active FROM conversations WHERE id = ?",
  ).bind(convId).first<{ team_id: string; type: string; participant_id: string | null; ai_thread_active: number }>()
    .catch((e) => { logger.warn({ module: "messaging" }, "konverzace pro fotku", e); return null; });
  if (!conv || conv.team_id !== teamId) return c.json({ error: "Konverzace nenalezena" }, 404);
  if (conv.type !== "player") return c.json({ error: "Fotku jde zatím poslat jen hráči." }, 400);
  const rule = odpovidatLze(conv.type, conv.ai_thread_active === 1, { participantId: conv.participant_id });
  if (!rule.canReply) return c.json({ error: "Do téhle konverzace se odpovídat nedá." }, 400);
  if (!(await playerStillReachable(c.env.DB, conv.participant_id, teamId))) {
    return c.json({ error: PLAYER_GONE_HINT, readOnly: true }, 409);
  }

  const {
    COACH_PHOTO_MAX_BYTES, COACH_PHOTO_PRICE, COACH_PHOTO_UNREADABLE_ALT,
    describeCoachPhoto, isJpeg, pendingCoachPhotoKey, saveCoachPhotoAlt, takeCoachPhotoQuota,
  } = await import("../messaging/coach-photo");
  const contentType = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  if (contentType !== "image/jpeg") return c.json({ error: "Fotka je v nepodporovaném formátu." }, 415);
  // Velikost podle hlavičky dřív, než se tělo načte do paměti.
  const declaredBytes = Number(c.req.header("Content-Length") ?? NaN);
  if (!Number.isFinite(declaredBytes)) return c.json({ error: "Chybí velikost fotky." }, 411);
  if (declaredBytes > COACH_PHOTO_MAX_BYTES) return c.json({ error: "Fotka je moc velká." }, 413);

  // Stejné brzdy jako u SMS: vypnuté AI a došlý kredit se poznají před uložením fotky.
  const { isAiEnabled } = await import("../lib/ai-provider");
  if (!c.env.AI || !(await isAiEnabled(c.env))) return c.json({ error: "Telefon je bez signálu, odpovídání je dočasně vypnuté." }, 503);
  const { loadCredit } = await import("../messaging/phone-credit");
  const credit = await loadCredit(c.env.DB, teamId);
  if (credit.zbyva < COACH_PHOTO_PRICE) {
    return c.json({ error: `Na MMS ti nezbývá kredit, máš ${credit.zbyva} Kč a fotka stojí ${COACH_PHOTO_PRICE} Kč. Dobije se zítra ráno.` }, 400);
  }

  const photo = new Uint8Array(await c.req.arrayBuffer());
  if (photo.length > COACH_PHOTO_MAX_BYTES) return c.json({ error: "Fotka je moc velká." }, 413);
  if (!isJpeg(photo)) return c.json({ error: "Fotka je poškozená, zkus jinou." }, 400);
  if (!(await takeCoachPhotoQuota(c.env.CACHE_KV, teamId))) {
    return c.json({ error: "Dnes už jsi poslal fotek dost, zkus to zítra." }, 429);
  }

  // Popis pro hráče a kontrola obsahu. Když model nedoběhne, fotka odejde s náhradním popisem.
  const view = await describeCoachPhoto(c.env.AI, photo);
  if (view?.inappropriate) {
    logger.warn({ module: "messaging", teamId }, `nevhodná fotka trenéra neodešla: ${view.alt.slice(0, 120)}`);
    return c.json({ error: "Tuhle fotku hráči poslat nejde, vyber jinou." }, 422);
  }
  if (!view) logger.warn({ module: "messaging", teamId }, "fotku trenéra se nepodařilo popsat, odejde s náhradním popisem");

  const photoKey = pendingCoachPhotoKey(teamId, uuid());
  const saved = await c.env.SEED_DATA.put(photoKey, photo, { httpMetadata: { contentType: "image/jpeg" } })
    .catch((e) => { logger.warn({ module: "messaging" }, `uložení fotky trenéra ${photoKey}`, e); return null; });
  if (!saved) return c.json({ error: "Fotku se nepodařilo uložit." }, 500);
  await saveCoachPhotoAlt(c.env.CACHE_KV, photoKey, view?.alt ?? COACH_PHOTO_UNREADABLE_ALT);
  return c.json({ photoKey });
});

// POST /api/teams/:teamId/player-conversation/:playerId — najdi/založ 1:1 konverzaci s hráčem
// (pro CTA "Promluvit si" z profilu hráče / kádru)
messagingRouter.post("/teams/:teamId/player-conversation/:playerId", async (c) => {
  const teamId = c.req.param("teamId");
  const playerId = c.req.param("playerId");
  // Hráč áčka nebo U21 téhož klubu: telefon má trenér jeden, U21 kluci v něm taky jsou.
  const player = await c.env.DB.prepare(
    `SELECT id, first_name, last_name, nickname, avatar FROM players
      WHERE id = ? AND (team_id = ? OR team_id IN (SELECT id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'))`
  ).bind(playerId, teamId, teamId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: "messaging" }, "load player for conversation", e); return null; });
  if (!player) return c.json({ error: "Hráč nenalezen" }, 404);

  const { getOrCreatePlayerConversation } = await import("../messaging/ai-player-spawn");
  const convId = await getOrCreatePlayerConversation(c.env.DB, teamId, {
    id: player.id as string,
    firstName: player.first_name as string,
    lastName: player.last_name as string,
    nickname: player.nickname as string | null,
    avatar: player.avatar as string | null,
  });
  return c.json({ conversationId: convId });
});

// POST /api/teams/:teamId/commitments/:id/fulfil — vyplatit prémii nebo zvýšit odměny,
// které trenér hráči slíbil v SMS (messaging/coach-commitments.ts). Peníze jen tímhle tlačítkem.
messagingRouter.post("/teams/:teamId/commitments/:id/fulfil", async (c) => {
  const { fulfilMoneyCommitment } = await import("../messaging/coach-commitments");
  const res = await fulfilMoneyCommitment(c.env.DB, { teamId: c.req.param("teamId"), commitmentId: c.req.param("id") });
  return res.ok ? c.json(res) : c.json({ error: res.error }, res.status as 400 | 404 | 409);
});

// POST /api/teams/:teamId/commitments/:id/cancel — „Zrušit slib“: hra si ze zprávy vyčetla
// slib, který trenér nedal. Jen hodinu po zprávě (messaging/coach-commitments.ts).
messagingRouter.post("/teams/:teamId/commitments/:id/cancel", async (c) => {
  const { cancelCommitment } = await import("../messaging/coach-commitments");
  const res = await cancelCommitment(c.env.DB, { teamId: c.req.param("teamId"), commitmentId: c.req.param("id") });
  return res.ok ? c.json(res) : c.json({ error: res.error }, res.status as 404 | 409);
});

// POST /api/teams/:teamId/conversations/:convId — odeslat zprávu
messagingRouter.post("/teams/:teamId/conversations/:convId", async (c) => {
  const teamId = c.req.param("teamId");
  const convId = c.req.param("convId");
  // `optionId` = tlačítko hotové odpovědi (SMS od majitele firmy). Tón z něj bere jen server.
  // `voice` = hlasová odpověď nahraná přes /voice-note, `body` je pak její přepis.
  // `photo` = fotka nahraná přes /photo, `body` je popisek a smí být prázdný.
  // `clientId` = id zprávy z webu. Web ho po chybě pošle znovu se stejnou zprávou.
  const body = await c.req.json<{
    body: string; optionId?: string; voice?: { audioKey?: unknown; durationSec?: unknown; peaks?: unknown };
    photo?: { photoKey?: unknown }; clientId?: unknown;
  }>();

  // Opakované odeslání téže zprávy (výpadek D1 po uložení, web ukázal chybu a trenér poslal
  // znovu) se neuloží podruhé ani znovu nestrhne kredit: odpovědí je zpráva z prvního pokusu.
  // 20. 11. 2026 tak odešla jedna SMS dvakrát a hráč na ni dvakrát odpověděl.
  let msgId = uuid();
  if (typeof body.clientId === "string" && CLIENT_ID_RE.test(body.clientId)) {
    const existing = await c.env.DB.prepare(
      `SELECT m.id, m.conversation_id, m.sent_at, json_extract(m.metadata, '$.photoKey') AS photo_key, cv.team_id
         FROM messages m JOIN conversations cv ON cv.id = m.conversation_id WHERE m.id = ?`,
    ).bind(body.clientId).first<{ id: string; conversation_id: string; sent_at: string; photo_key: string | null; team_id: string }>();
    if (existing && existing.conversation_id === convId && existing.team_id === teamId) {
      const { loadCredit } = await import("../messaging/phone-credit");
      return c.json({
        id: existing.id, sentAt: existing.sent_at, credit: await loadCredit(c.env.DB, teamId), duplicate: true,
        ...(existing.photo_key ? { photoKey: existing.photo_key } : {}),
      });
    }
    // Cizí id (jiná konverzace) se nepoužije, zpráva dostane vlastní.
    if (!existing) msgId = body.clientId;
  }
  if (body.photo && body.voice) return c.json({ error: "Fotka a hlasovka nejdou poslat naráz." }, 400);
  const withoutCaption = !!body.photo && (typeof body.body !== "string" || body.body.trim() === "");

  // Hlasovka: `body` je přepis od modelu, ne text od hráče, takže se zkrátí místo odmítnutí.
  const cleaned = withoutCaption
    ? { text: "" }
    : cleanPhoneMessage(body.voice && typeof body.body === "string" ? body.body.slice(0, PHONE_MESSAGE_MAX) : body.body);
  if ("error" in cleaned) {
    return c.json({ error: cleaned.error === "too_long" ? TOO_LONG_ERROR : "Zpráva je prázdná." }, 400);
  }
  // Dál se pracuje jen s očištěným textem.
  body.body = cleaned.text;

  let voiceMeta: { type: "voice"; audioKey: string; durationSec: number; peaks?: number[] } | null = null;
  if (body.voice) {
    const { isPendingCoachAudioKey, sanitizePeaks, COACH_AUDIO_MAX_SEC } = await import("../messaging/coach-voice");
    const key = body.voice.audioKey;
    const stored = isPendingCoachAudioKey(teamId, key)
      ? await c.env.SEED_DATA.head(key).catch((e) => { logger.warn({ module: "messaging" }, "kontrola hlasové odpovědi", e); return null; })
      : null;
    if (!isPendingCoachAudioKey(teamId, key) || !stored) return c.json({ error: "Nahrávka nenalezena" }, 400);
    const peaks = sanitizePeaks(body.voice.peaks);
    voiceMeta = {
      type: "voice",
      audioKey: key,
      durationSec: Math.min(COACH_AUDIO_MAX_SEC, Math.max(1, Math.round(Number(body.voice.durationSec) || 1))),
      ...(peaks ? { peaks } : {}),
    };
  }

  // `creditPrice` se zapíše, jen když se kredit opravdu strhl: podle něj vrací kredit refundCoachSms.
  let photoMeta: { type: "photo"; photoKey: string; photoAlt: string; coachPhoto: 1; creditPrice?: number } | null = null;
  let photoPrice = 0;
  if (body.photo) {
    const { isPendingCoachPhotoKey, loadCoachPhotoAlt, COACH_PHOTO_PRICE } = await import("../messaging/coach-photo");
    const key = body.photo.photoKey;
    const stored = isPendingCoachPhotoKey(teamId, key)
      ? await c.env.SEED_DATA.head(key).catch((e) => { logger.warn({ module: "messaging" }, "kontrola fotky trenéra", e); return null; })
      : null;
    if (!isPendingCoachPhotoKey(teamId, key) || !stored) return c.json({ error: "Fotka nenalezena, vyber ji znovu." }, 400);
    photoMeta = { type: "photo", photoKey: key, photoAlt: await loadCoachPhotoAlt(c.env.CACHE_KV, key), coachPhoto: 1 };
    photoPrice = COACH_PHOTO_PRICE;
  }

  // Ověřit že konverzace patří tomuto týmu
  const convOwner = await c.env.DB.prepare("SELECT team_id FROM conversations WHERE id = ?")
    .bind(convId).first<{ team_id: string }>().catch((e) => { logger.warn({ module: "messaging" }, "conv ownership check on send", e); return null; });
  if (!convOwner || convOwner.team_id !== teamId) return c.json({ error: "Konverzace nenalezena" }, 404);

  // Konverzace se načte DŘÍV než se zpráva zapíše — podle typu se pozná, jestli
  // na ni bude odpovídat model, a jestli tedy stojí kredit.
  const conv = await c.env.DB.prepare(
    "SELECT type, participant_id, ai_thread_active FROM conversations WHERE id = ?"
  ).bind(convId).first<{ type: string; participant_id: string | null; ai_thread_active: number }>()
    .catch((e) => { logger.warn({ module: "messaging" }, "fetch conversation type", e); return null; });

  // Stejné pravidlo jako u čtení — kdyby platilo jen na frontendu, obešel by
  // ho kdokoli přímým voláním API a psal by do zdi.
  const pravidlo = odpovidatLze(conv?.type ?? "", conv?.ai_thread_active === 1, { participantId: conv?.participant_id });
  if (!pravidlo.canReply) {
    return c.json({ error: "Do téhle konverzace se odpovídat nedá, je to jen oznámení." }, 400);
  }
  // Zaměstnanec na otázky ke své práci (a při vypnutém modelu na všechno) odpovídá z dat: kredit stojí jen model.
  const { staff, gone: staffGone } = await staffContact(c.env.DB, teamId, conv?.participant_id);
  if (staffGone) return c.json({ error: STAFF_GONE_HINT, readOnly: true }, 409);
  const staffOption = staff && typeof body.optionId === "string" ? body.optionId : null;
  const { isAiEnabled } = await import("../lib/ai-provider");
  const platiSeKredit = pravidlo.channel === "sms" && !(staff && (await answeredFromData(c.env.DB, staff, body.body ?? "", staffOption) || !(await isAiEnabled(c.env))));
  // Fotky jen hráčům: AI odpovídá jen tam a fotku nikdy neuvidí jiný člověk.
  if (photoMeta && conv?.type !== "player") return c.json({ error: "Fotku jde zatím poslat jen hráči." }, 400);

  // Adresát se ověřuje před stržením kreditu: hráč mimo klub neodpoví.
  if (conv?.type === "player" && !(await playerStillReachable(c.env.DB, conv.participant_id, teamId))) {
    return c.json({ error: PLAYER_GONE_HINT, readOnly: true }, 409);
  }

  const { loadCredit, spendCredit, refundCoachSms } = await import("../messaging/phone-credit");
  if (platiSeKredit) {
    // Vypnuté generování textu se musí poznat DŘÍV, než se strhne kredit —
    // jinak by hráč platil za odpověď, která nepřijde. Přepínač `ai_provider`
    // dosud platil jen pro crony, tohle je ta samá brzda pro požadavky.
    if (!(await isAiEnabled(c.env))) {
      return c.json({ error: "Telefon je bez signálu, odpovídání je dočasně vypnuté." }, 503);
    }
    // Bez argumentu se strhne cena jedné SMS — modul je jediný, kdo ji zná. Fotka stojí jako MMS.
    const ok = await spendCredit(c.env.DB, teamId, photoMeta ? photoPrice : undefined);
    if (!ok) {
      const stav = await loadCredit(c.env.DB, teamId);
      return c.json({
        error: photoMeta
          ? `Na MMS ti nezbývá kredit, máš ${stav.zbyva} Kč a fotka stojí ${photoPrice} Kč. Dobije se zítra ráno.`
          : `Na SMS ti nezbývá kredit, máš ${stav.zbyva} Kč a zpráva stojí ${stav.cenaSms} Kč. Dobije se zítra ráno.`,
        credit: stav,
      }, 400);
    }
    if (photoMeta) photoMeta.creditPrice = photoPrice;
  }

  // Get team name for sender
  const team = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?")
    .bind(teamId).first<{ name: string }>();
  const senderName = team?.name ?? "Trenér";

  const now = new Date().toISOString();

  // Odeslaná hlasová odpověď se přesune z odkladu, jinak by ji noční úklid smazal.
  if (voiceMeta) {
    const { attachCoachAudio } = await import("../messaging/coach-voice");
    const finalKey = await attachCoachAudio(c.env.SEED_DATA, voiceMeta.audioKey);
    if (!finalKey) {
      logger.error({ module: "messaging" }, `hlasovou odpověď ${voiceMeta.audioKey} se nepodařilo přesunout, kredit už je stržený`);
      return c.json({ error: "Hlasovku se nepodařilo odeslat." }, 500);
    }
    voiceMeta.audioKey = finalKey;
  }

  // Odeslaná fotka se přesune z odkladu k fotkám ze zpráv (web ji ukáže jako fotku od hráče).
  if (photoMeta) {
    const { attachCoachPhoto } = await import("../messaging/coach-photo");
    const finalKey = await attachCoachPhoto(c.env.SEED_DATA, photoMeta.photoKey);
    if (!finalKey) {
      logger.error({ module: "messaging" }, `fotku trenéra ${photoMeta.photoKey} se nepodařilo přesunout`);
      if (photoMeta.creditPrice) {
        const { returnCredit } = await import("../messaging/phone-credit");
        await returnCredit(c.env.DB, teamId, photoMeta.creditPrice)
          .catch((e) => logger.error({ module: "messaging" }, "vrácení kreditu za neodeslanou fotku", e));
      }
      return c.json({ error: "Fotku se nepodařilo odeslat." }, 500);
    }
    photoMeta.photoKey = finalKey;
  }

  const metadata = voiceMeta ?? photoMeta;
  await c.env.DB.prepare(
    "INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at, read) VALUES (?, ?, 'user', ?, ?, ?, ?, ?, 1)"
  ).bind(msgId, convId, teamId, senderName, body.body.trim(), metadata ? JSON.stringify(metadata) : null, now).run();

  // Update conversation
  const { voicePreviewText } = await import("../messaging/voice-message");
  const { COACH_PHOTO_PREVIEW } = await import("../messaging/coach-photo");
  const trimmedText = voiceMeta
    ? voicePreviewText(voiceMeta.durationSec)
    : photoMeta
      ? (body.body.trim() ? `📷 ${body.body.trim()}` : COACH_PHOTO_PREVIEW).slice(0, 100)
      : body.body.trim().slice(0, 100);
  await c.env.DB.prepare(
    "UPDATE conversations SET last_message_text = ?, last_message_at = ? WHERE id = ?"
  ).bind(trimmedText, now, convId).run();

  // Otázka na incident (spec 7a): výsledek výslechu rozhoduje DB, a to dřív, než se
  // začne generovat odpověď, aby ho model dostal v promptu jako pokyn.
  // Fotka bez popisku nemá text, který by šlo posoudit.
  const hasText = body.body.trim() !== "";
  // Odpovědi hráčů běží ve waitUntil (~30 s po odpovědi): rozpočet na text od teď (lib/time-budget.ts).
  const { deadlineIn } = await import("../lib/time-budget");
  const backgroundDeadline = deadlineIn();
  if (conv?.type === "player" && conv.participant_id && hasText) {
    const { zpracujZpravuTrenera } = await import("../incidents/zprava-trenera");
    await zpracujZpravuTrenera(c.env.DB, { teamId, convId, playerId: conv.participant_id, text: body.body.trim() })
      .catch((e) => logger.warn({ module: "messaging" }, "otázka na incident", e));
    // Přemlouvání omluveného hráče (messaging/persuasion.ts): jestli kývne, rozhodne hra tady, před odpovědí.
    const { handlePersuasion } = await import("../messaging/persuasion");
    await handlePersuasion(c.env.DB, { teamId, convId, playerId: conv.participant_id, text: body.body.trim() });
    // Domluva o váze (postava, část 3): slib nebo urážka se rozhodne tady, před odpovědí.
    const { handleWeightTalk } = await import("../season/weight-talk");
    await handleWeightTalk(c.env.DB, { teamId, convId, playerId: conv.participant_id, text: body.body.trim() })
      .catch((e) => logger.warn({ module: "messaging" }, "domluva o váze", e));
    // „Tuhle pokutu ti prominu“: pokuta se opravdu promine dřív, než hráč odpoví (fines/forgive-sms.ts). Nikdy nehází.
    const { handleFineForgiveness } = await import("../fines/forgive-sms");
    await handleFineForgiveness(c.env.DB, { teamId, convId, playerId: conv.participant_id, text: body.body.trim(), now: new Date(now) });
    // Trenér oznámil akci, kterou ve hře neudělal („sbal se a vypadni“, „předal jsem to policii“):
    // pod zprávu poznámka jen pro něj, kde to udělá (messaging/coach-claims.ts). Nikdy nehází.
    const { noteUnbackedClaims } = await import("../messaging/coach-claims");
    c.executionCtx.waitUntil(
      noteUnbackedClaims(c.env.DB, { teamId, convId, playerId: conv.participant_id, text: body.body.trim(), now: new Date(now) })
        .then(() => undefined),
    );
  }

  // Hráč trenéra pozval (hospoda, zabijačka…): když v téhle zprávě slíbil, že přijde, splní se to
  // (messaging/casual-messages.ts). Posuzuje se jen pár hodin po pozvání, jinak nic nestojí.
  // U hlasové odpovědi je `body` její přepis, „jdu“ do mikrofonu platí stejně.
  if (conv?.type === "player" && hasText) {
    const { handleCoachMessageForInvite } = await import("../messaging/casual-messages");
    c.executionCtx.waitUntil(
      handleCoachMessageForInvite(c.env.DB, c.env, convId, body.body.trim())
        .then(() => undefined)
        .catch((e) => logger.error({ module: "messaging" }, "odpověď na pozvání", e)),
    );
    // Hráč bez práce se ptal, jestli trenér neví o místě: slib „zeptám se" spustí žádost u firmy (F8).
    const { handleCoachMessageForJobTip } = await import("../messaging/job-tip");
    c.executionCtx.waitUntil(
      handleCoachMessageForJobTip(c.env.DB, c.env, convId, body.body.trim())
        .then(() => undefined)
        .catch((e) => logger.error({ module: "messaging" }, "odpověď na otázku na práci", e)),
    );
  }

  // Slib napsaný vlastními slovy („zítra hraješ“, „tady máš prémii“, „pojď na pivo“): hra ho
  // zapíše a pak hlídá (messaging/coach-commitments.ts). Hotové odpovědi (optionId) slib nedávají.
  // Rozpoznání běží souběžně s odpovědí hráče a s vlastním rozpočtem. Odpověď na něj čeká jen
  // chvilku (COMMITMENT_REPLY_WAIT_MS): s rychlým modelem o slibu ví hned, s pomalým od další zprávy.
  let commitmentReady: Promise<unknown> = Promise.resolve(null);
  if (conv?.type === "player" && conv.participant_id && !body.optionId && hasText) {
    const { COMMITMENT_REPLY_WAIT_MS, handleCoachMessageForCommitment } = await import("../messaging/coach-commitments");
    const { beforeDeadline } = await import("../lib/time-budget");
    const detection = handleCoachMessageForCommitment(
      c.env.DB, c.env, { teamId, convId, playerId: conv.participant_id, text: body.body.trim(), sentAt: now }, { deadline: deadlineIn() },
    );
    c.executionCtx.waitUntil(detection.then(() => undefined));
    commitmentReady = beforeDeadline(detection, Date.now() + COMMITMENT_REPLY_WAIT_MS, () => null);
    // Co trenér napsal o jiném hráči, se může roznést (hearsay/, Kabina má uši). Odpověď hráče na to nečeká.
    const { detectCoachMessage } = await import("../hearsay/coach-message");
    c.executionCtx.waitUntil(
      detectCoachMessage(c.env.DB, c.env, {
        teamId, convId, convType: "player", recipientPlayerId: conv.participant_id, text: body.body.trim(),
      }).then(() => undefined).catch((e) => logger.error({ module: "messaging" }, "zmínky o spoluhráčích", e)),
    );
  }

  // AI player chat hook: pokud je thread aktivní a čeká na trenéra,
  // předáme tah hráči (race guard) a spustíme generování reply v pozadí.
  if (conv?.type === "player" && conv.ai_thread_active === 1) {
    const claimed = await claimPlayerTurn(c.env.DB, convId)
      .catch((e) => { logger.warn({ module: "messaging" }, "předání tahu hráči", e); return false; });

    if (claimed) {
      const { handleAiPlayerReply } = await import("../messaging/ai-player-spawn");
      c.executionCtx.waitUntil(
        commitmentReady.then(() => handleAiPlayerReply(c.env.DB, c.env, convId, { deadline: backgroundDeadline }))
          .catch((e) => logger.error({ module: "messaging" }, "handleAiPlayerReply failed", e)),
      );
    } else {
      // Hráč zrovna čte nebo odpovídá na předchozí zprávu: tahle se uloží (uvidí ji v historii),
      // ale vlastní odpověď nedostane, takže kredit za ni nepatří.
      await refundCoachSms(c.env.DB, teamId, convId, "zpráva během psaní hráče");
    }
  }

  // Hráč trucuje, že nejel na zápas (multiplayer/left-out.ts) nebo že je pořád v U21
  // (multiplayer/wants-first-team.ts): zpráva trenéra otevírá přemlouvání. Vlákno se zakládá
  // až teď, ne už s jeho SMS — jinak by se při vypnuté AI po třech dnech „urazil", že mu
  // trenér neodepsal, přestože odepsat nešlo.
  let sulkThreadStarted = false;
  if (conv?.type === "player" && conv.ai_thread_active !== 1 && conv.participant_id) {
    const sulkRow = await c.env.DB.prepare(
      `SELECT json_extract(p.life_context, '$.leftOutSulk') AS sulk, p.team_id, t.game_date
       FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = ?1 AND (t.id = ?2 OR t.parent_team_id = ?2)`,
    ).bind(conv.participant_id, teamId).first<{ sulk: string | null; team_id: string; game_date: string | null }>()
      .catch((e) => { logger.warn({ module: "messaging" }, "truc po nenominaci", e); return null; });
    const { isSulking, knownLeftOutReason } = await import("../multiplayer/left-out");
    const sulk = sulkRow?.sulk ? JSON.parse(sulkRow.sulk) : null;
    if (sulkRow && isSulking(sulk, sulkRow.game_date ?? now, sulkRow.team_id)) {
      // Na listině, na hostování nebo „nepočítám s tebou“: hráč ví, proč nejede (ai-player-scenarios.ts leftOutScenario).
      const leftOutReason = await knownLeftOutReason(c.env.DB, { playerId: conv.participant_id, convId, sulk });
      // Nový stav nesmí zahodit výsledek domluvy o váze, který hook výše právě zapsal.
      const { carryWeightTalk } = await import("../season/weight-talk");
      const prevState = await c.env.DB.prepare("SELECT ai_thread_state FROM conversations WHERE id = ?")
        .bind(convId).first<{ ai_thread_state: string | null }>()
        .catch((e) => { logger.warn({ module: "messaging" }, "stav vlákna před trucem", e); return null; });
      const opened = await c.env.DB.prepare(
        `UPDATE conversations SET ai_thread_active = 1, ai_thread_last_at = ?, ai_thread_state = ?
         WHERE id = ? AND ai_thread_active != 1`,
      ).bind(now, JSON.stringify({
        trigger: "left_out",
        scenario_id: "left_out",
        max_replies: 3,
        current_replies: 0,
        awaiting: "player",
        awaiting_since: now,
        initiated_at: now,
        player_id: conv.participant_id,
        resolution: null,
        ...(leftOutReason ? { left_out_reason: leftOutReason } : {}),
        ...carryWeightTalk(prevState?.ai_thread_state),
      }), convId).run()
        .catch((e) => { logger.warn({ module: "messaging" }, "otevření vlákna s trucujícím hráčem", e); return null; });
      if (opened && (opened.meta?.changes ?? 0) > 0) {
        sulkThreadStarted = true;
        const { handleAiPlayerReply } = await import("../messaging/ai-player-spawn");
        c.executionCtx.waitUntil(
          commitmentReady.then(() => handleAiPlayerReply(c.env.DB, c.env, convId, { deadline: backgroundDeadline }))
            .catch((e) => logger.error({ module: "messaging" }, "odpověď trucujícího hráče", e)),
        );
      }
    }
  }

  // Trenér napsal hráči sám od sebe — dosud zpráva zapadla bez reakce.
  if (!sulkThreadStarted && conv?.type === "player" && conv.ai_thread_active !== 1 && conv.participant_id) {
    const { startCoachThread } = await import("../messaging/coach-initiated");
    const { historyBody } = await import("../messaging/player-photo");
    const playerId = conv.participant_id;
    c.executionCtx.waitUntil(
      // Zpráva s fotkou jde do promptu stejně jako v historii, s popisem fotky.
      commitmentReady.then(() => startCoachThread(c.env.DB, c.env, {
        convId, teamId, playerId, coachMessage: historyBody(body.body.trim(), photoMeta?.photoAlt), deadline: backgroundDeadline,
      })).catch((e) => logger.error({ module: "messaging" }, "konverzace zahájená trenérem", e)),
    );
  }

  // Zpráva do kabiny — ozve se jeden hráč.
  if (conv?.type === "squad_group") {
    const { replyInSquadGroup } = await import("../messaging/coach-initiated");
    c.executionCtx.waitUntil(
      replyInSquadGroup(c.env.DB, c.env, { convId, teamId, coachMessage: body.body.trim(), deadline: backgroundDeadline })
        .catch((e) => logger.error({ module: "messaging" }, "reakce v kabině", e)),
    );
    // Výzva k přiznání před celou kabinou (incidents/squad-appeal.ts): pachatel nebo svědek se může ozvat soukromě.
    if (hasText) {
      const { handleSquadAppeal } = await import("../incidents/squad-appeal");
      c.executionCtx.waitUntil(
        handleSquadAppeal(c.env.DB, { teamId, text: body.body.trim() })
          .then(() => undefined)
          .catch((e) => logger.error({ module: "messaging" }, "výzva k přiznání v kabině", e)),
      );
    }
    // Pochvala nebo kritika před celou kabinou: ví ji všichni a jmenovaného zasáhne hned.
    if (hasText) {
      const { detectCoachMessage } = await import("../hearsay/coach-message");
      c.executionCtx.waitUntil(
        detectCoachMessage(c.env.DB, c.env, {
          teamId, convId, convType: "squad_group", recipientPlayerId: null, text: body.body.trim(),
        }).then(() => undefined).catch((e) => logger.error({ module: "messaging" }, "zmínky v kabině", e)),
      );
    }
  }

  // Vůdce fanouškovské party čeká na odpověď. Používá stejné sloupce jako AI
  // thready hráčů, jen s vlastním `kind` — a vyhodnocuje se bez modelu.
  // Majitel firmy odpovídá jako hráč: za pár sekund, mezitím „píše…" (sponsors/owner-typing.ts).
  // SMS o peníze vyřídí prosba o příspěvek (requests-db.ts), jinak jde o odpověď na jeho SMS.
  // Tlačítko hotové odpovědi (optionId) je vždy odpověď na jeho SMS, ne prosba.
  const ownerSponsorId = conv?.type === "system" && conv.participant_id?.startsWith("so-")
    ? Number(conv.participant_id.slice(3)) : null;
  if (ownerSponsorId !== null && Number.isInteger(ownerSponsorId)) {
    const text = body.body.trim();
    const optionId = typeof body.optionId === "string" ? body.optionId : null;
    const { claimOwnerTyping, replyAfterTyping } = await import("../sponsors/owner-typing");
    const claimed = await claimOwnerTyping(c.env.DB, convId)
      .catch((e) => { logger.warn({ module: "messaging" }, "majitel firmy píše", e); return false; });
    if (claimed) {
      c.executionCtx.waitUntil(replyAfterTyping(c.env.DB, convId, text, async (threadActive, pace, release) => {
        let handled = false;
        if (optionId === null) {
          const { handleOwnerText } = await import("../sponsors/requests-db");
          handled = await handleOwnerText(c.env.DB, c.env, teamId, convId, ownerSponsorId, text, threadActive, pace);
        }
        if (!handled && threadActive) {
          // handleOwnerSmsReply čte čekající SMS ze stavu vlákna, proto ho nejdřív vrátit.
          await release();
          const { handleOwnerSmsReply } = await import("../sponsors/owner-sms");
          const { writeSmsReplyBack } = await import("../sponsors/requests-db");
          await handleOwnerSmsReply(c.env.DB, convId, text, optionId, async (delta) => {
            const written = await writeSmsReplyBack(c.env.DB, c.env, teamId, convId, ownerSponsorId, text, delta);
            await pace();
            return written;
          });
        }
      }).catch((e) => logger.warn({ module: "messaging" }, "odpověď majitele firmy", e)));
    } else {
      // Majitel ještě píše odpověď na předchozí SMS, na tuhle nikdo neodpoví.
      await refundCoachSms(c.env.DB, teamId, convId, "majitel firmy zrovna píše");
    }
  } else if (staff) {
    const text = body.body.trim();
    const { claimOwnerTyping, replyAfterTyping } = await import("../sponsors/owner-typing");
    const claimed = await claimOwnerTyping(c.env.DB, convId)
      .catch((e) => { logger.warn({ module: "messaging" }, "zaměstnanec píše", e); return false; });
    // Úkol z tlačítka se zadá a zaplatí hned, na odpověď po „píše…“ nečeká.
    const taskOutcome = isTaskOption(staffOption) ? await takeOffer(c.env.DB, staff, convId, staffOption) : null;
    const reply = async (pace: () => Promise<void>) => {
      const modelAnswered = await replyAsStaff(c.env.DB, c.env, { staff, convId, text, optionId: staffOption, taskOutcome, pace });
      if (platiSeKredit && !modelAnswered) await refundCoachSms(c.env.DB, teamId, convId, "model neodpověděl, zaměstnanec napsal jen z dat", text);
    };
    if (claimed) {
      c.executionCtx.waitUntil(replyAfterTyping(c.env.DB, convId, text, (_active, pace) => reply(pace))
        .catch((e) => logger.error({ module: "messaging" }, "odpověď zaměstnance", e)));
    } else if (taskOutcome !== null) {
      await reply(async () => undefined);
    } else if (platiSeKredit) {
      await refundCoachSms(c.env.DB, teamId, convId, "zaměstnanec zrovna píše");
    }
  } else if (conv?.type === "system" && conv.participant_id?.startsWith("de-")) {
    // Pozvánka na okresní akci (pouť, ples…): přijdu s hráči / sám / nepřijdu.
    const [{ handleDistrictEventReply }, { carpNow }] = await Promise.all([import("../events/district-event-db"), import("../golden-carp/clock")]);
    const optionId = typeof body.optionId === "string" ? body.optionId : null;
    await handleDistrictEventReply(c.env.DB, convId, teamId, body.body.trim(), optionId, await carpNow(c.env))
      .catch((e) => logger.warn({ module: "messaging" }, "odpověď na pozvánku na okresní akci", e));
  } else if (conv?.type === "system" && conv.participant_id?.startsWith("gc-")) {
    // Správce haly: přihláška na turnaj, ranní příhoda, půjčení bot, co s kaprem.
    const [{ handleCaretakerReply }, { carpNow }] = await Promise.all([import("../golden-carp/tick"), import("../golden-carp/clock")]);
    await handleCaretakerReply(c.env.DB, convId, teamId, body.body.trim(), typeof body.optionId === "string" ? body.optionId : null, await carpNow(c.env))
      .catch((e) => logger.error({ module: "messaging" }, "odpověď správci haly", e));
  } else if (conv?.type === "system" && conv.participant_id?.startsWith("vl-")) {
    // Výběr veteránů: pustí klub nominovaného hráče, nebo ne.
    const [{ handleVeteranReply }, { carpNow }] = await Promise.all([import("../veterans/release"), import("../golden-carp/clock")]);
    await handleVeteranReply(c.env.DB, convId, teamId, body.body.trim(), typeof body.optionId === "string" ? body.optionId : null, await carpNow(c.env))
      .catch((e) => logger.error({ module: "messaging" }, "odpověď Výběru veteránů", e));
  } else if (conv?.type === "system" && conv.participant_id?.startsWith("vo-")) {
    // Starosta zve na zasedání zastupitelstva: SMS do začátku zasedání jsou proslov, starosta odepíše z hodinového běhu.
    const { handleCouncilReply } = await import("../villages/council-db");
    await handleCouncilReply(c.env.DB, { teamId, convId, participantId: conv.participant_id, text: body.body.trim() })
      .catch((e) => logger.warn({ module: "messaging" }, "proslov pro zastupitelstvo", e));
  } else if (conv?.type === "system" && conv.ai_thread_active === 1) {
    const { handleFanLeaderReply } = await import("../fans/fan-leader-reply");
    await handleFanLeaderReply(c.env.DB, convId, body.body.trim(), c.env)
      .catch((e) => logger.warn({ module: "messaging" }, "odpověď vůdci fanoušků", e));
  }

  if (conv?.type === "manager" && conv.participant_id) {
    const otherTeamId = conv.participant_id;

    // Get or create conversation on the other side
    let otherConv = await c.env.DB.prepare(
      "SELECT id FROM conversations WHERE team_id = ? AND type = 'manager' AND participant_id = ?"
    ).bind(otherTeamId, teamId).first<{ id: string }>().catch((e) => { logger.warn({ module: "messaging" }, "fetch other side conversation", e); return null; });

    if (!otherConv) {
      // Create conversation on recipient's side
      const myManager = await c.env.DB.prepare(
        "SELECT name, avatar FROM managers WHERE team_id = ?"
      ).bind(teamId).first<{ name: string; avatar: string }>().catch((e) => { logger.warn({ module: "messaging" }, "fetch manager for cross-delivery", e); return null; });

      const otherConvId = uuid();
      const title = myManager?.name ?? senderName;
      const avatar = myManager?.avatar ?? "{}";

      await c.env.DB.prepare(
        "INSERT INTO conversations (id, team_id, type, title, participant_id, participant_avatar, last_message_text, last_message_at, unread_count, created_at) VALUES (?, ?, 'manager', ?, ?, ?, ?, ?, 1, ?)"
      ).bind(otherConvId, otherTeamId, title, teamId, avatar, trimmedText, now, now).run();

      otherConv = { id: otherConvId };
    } else {
      // Update existing conversation
      await c.env.DB.prepare(
        "UPDATE conversations SET last_message_text = ?, last_message_at = ?, unread_count = unread_count + 1 WHERE id = ?"
      ).bind(trimmedText, now, otherConv.id).run();
    }

    // Insert message copy on recipient's side
    await c.env.DB.prepare(
      "INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at, read) VALUES (?, ?, 'manager', ?, ?, ?, ?, 0)"
    ).bind(uuid(), otherConv.id, teamId, senderName, body.body.trim(), now).run();

    // Push druhému trenérovi: zpráva od kolegy dřív ležela v telefonu, dokud ho sám neotevřel.
    // Přepínač „Události a ostatní“ hlídá pushPhoneMessage; AI klub odběr nemá, nic se neodešle.
    const recipientConvId = otherConv.id;
    c.executionCtx.waitUntil((async () => {
      const sender = await c.env.DB.prepare("SELECT name FROM managers WHERE team_id = ?")
        .bind(teamId).first<{ name: string }>()
        .catch((e) => { logger.warn({ module: "messaging" }, "jméno trenéra pro push", e); return null; });
      await pushPhoneMessage(c.env.DB, c.env, {
        teamId: otherTeamId, convId: recipientConvId,
        sender: sender?.name ? `${sender.name} (${senderName})` : senderName,
        text: trimmedText,
      });
    })().catch((e) => logger.warn({ module: "messaging" }, "push zprávy od trenéra", e)));
  }

  return c.json({
    id: msgId, sentAt: now, credit: await loadCredit(c.env.DB, teamId),
    ...(photoMeta ? { photoKey: photoMeta.photoKey } : {}),
  });
});

// GET /api/teams/:teamId/unread-count — celkový počet nepřečtených
/**
 * Oznámení do telefonu.
 *
 * Tabulka `notifications` se plnila od začátku, ale v aplikaci ji nikdo
 * nezobrazoval — kdo neměl zapnutý push, nedozvěděl se nic. Telefon je jediné
 * místo, kam přirozeně patří.
 *
 * Vrací i přečtená (do historie), ale nepřečtená první.
 */
messagingRouter.get("/teams/:teamId/notifications", async (c) => {
  const teamId = c.req.param("teamId");
  const limit = Math.max(1, Math.min(50, Number(c.req.query("limit")) || 30));

  const rows = await c.env.DB.prepare(
    `SELECT id, type, title, body, read, action_url, created_at FROM notifications
     WHERE team_id = ? ORDER BY read ASC, created_at DESC LIMIT ?`,
  ).bind(teamId, limit).all<{
    id: string; type: string; title: string; body: string;
    read: number; action_url: string | null; created_at: string;
  }>().catch((e) => { logger.warn({ module: "messaging" }, "načtení oznámení", e); return { results: [] }; });

  const items = rows.results.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body,
    read: r.read === 1,
    actionUrl: r.action_url,
    createdAt: r.created_at,
  }));

  // Počet se musí spočítat mimo stránku — odznak v hlavičce se tahá
  // s `limit=1` a z vrácené stránky by z něj vyšla vždycky jednička.
  const pocet = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM notifications WHERE team_id = ? AND read = 0",
  ).bind(teamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: "messaging" }, "počet nepřečtených oznámení", e); return null; });

  return c.json({ items, unread: pocet?.n ?? items.filter((i) => !i.read).length });
});

/** Odbaví jedno oznámení, nebo všechna, když `id` nepřijde. */
messagingRouter.post("/teams/:teamId/notifications/read", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ id?: string }>().catch(() => ({} as { id?: string }));

  const stmt = body.id
    ? c.env.DB.prepare("UPDATE notifications SET read = 1 WHERE team_id = ? AND id = ?").bind(teamId, body.id)
    : c.env.DB.prepare("UPDATE notifications SET read = 1 WHERE team_id = ? AND read = 0").bind(teamId);

  const res = await stmt.run()
    .catch((e) => { logger.warn({ module: "messaging" }, "označení oznámení", e); return null; });
  return c.json({ ok: true, changed: res?.meta?.changes ?? 0 });
});

/**
 * Adresář telefonu — kdo všechno se dá oslovit, v jedné odpovědi.
 *
 * Skládat to na frontendu by znamenalo čtyři requesty (skupinové chaty, kádr,
 * soupeři v lize, vlastní konverzace) a čtyři příležitosti, jak se rozejít
 * s tím, co server považuje za zapisovatelné. Kanál i cena chodí rovnou s ním.
 */
messagingRouter.get("/teams/:teamId/contacts", async (c) => {
  const teamId = c.req.param("teamId");
  const db = c.env.DB;

  const [kabina, skupiny, hraci, tym] = await Promise.all([
    db.prepare(
      `SELECT id FROM conversations WHERE team_id = ? AND type = 'squad_group'
       ORDER BY last_message_at DESC LIMIT 1`,
    ).bind(teamId).first<{ id: string }>()
      .catch((e) => { logger.warn({ module: "messaging" }, "kabina do adresáře", e); return null; }),
    (async () => {
      const { listGroupChatsForTeam } = await import("./group-chats");
      return listGroupChatsForTeam(db, teamId)
        .catch((e) => { logger.warn({ module: "messaging" }, "skupiny do adresáře", e); return []; });
    })(),
    db.prepare(
      `SELECT id, first_name, last_name, nickname, position, avatar FROM players
       WHERE team_id = ? AND (status IS NULL OR status = 'active')
       ORDER BY CASE position WHEN 'GK' THEN 0 WHEN 'DEF' THEN 1 WHEN 'MID' THEN 2 ELSE 3 END, last_name`,
    ).bind(teamId).all<{
      id: string; first_name: string; last_name: string; nickname: string | null;
      position: string; avatar: string | null;
    }>().catch((e) => { logger.warn({ module: "messaging" }, "kádr do adresáře", e); return { results: [] }; }),
    db.prepare("SELECT league_id FROM teams WHERE id = ?").bind(teamId)
      .first<{ league_id: string | null }>()
      .catch((e) => { logger.warn({ module: "messaging" }, "liga týmu", e); return null; }),
  ]);

  // Jen kluby vedené člověkem — AI týmu zprávu doručit nejde a endpoint ji
  // odmítne. Nabízet ho v adresáři by znamenalo slibovat konverzaci, která
  // skončí chybou.
  const soupeři = tym?.league_id
    ? await db.prepare(
      `SELECT t.id, t.name AS team_name, m.name AS manager_name, m.avatar AS manager_avatar
       FROM teams t LEFT JOIN managers m ON m.team_id = t.id
       WHERE t.league_id = ? AND t.id != ? AND t.user_id != 'ai' ORDER BY t.name`,
    ).bind(tym.league_id, teamId).all<{
      id: string; team_name: string; manager_name: string | null; manager_avatar: string | null;
    }>().catch((e) => { logger.warn({ module: "messaging" }, "soupeři do adresáře", e); return { results: [] } })
    : { results: [] };

  // Majitelé firem z okresu klubu: SMS jim jde napsat kdykoli (prosba o příspěvek).
  const majitele = await (async () => {
    const firmy = await db.prepare(
      `SELECT ds.id, ds.name FROM district_sponsors ds
       WHERE ds.district = (SELECT v.district FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?)
       ORDER BY ds.name`,
    ).bind(teamId).all<{ id: number; name: string }>();
    const { ensureSponsorOwners } = await import("../sponsors/favor");
    const owners = await ensureSponsorOwners(db, firmy.results.map((f) => f.id));
    return firmy.results.flatMap((f) => {
      const o = owners.get(f.id);
      return o ? [{ sponsorId: f.id, name: `${o.firstName} ${o.lastName}`, firmName: f.name, avatar: o.faceConfig }] : [];
    });
  })().catch((e) => { logger.warn({ module: "messaging" }, "majitelé firem do adresáře", e); return []; });

  return c.json({
    majitele,
    skupiny: [
      ...(kabina ? [{ id: kabina.id, title: "Kabina", podtitul: "Celý tým", channel: "sms" as const }] : []),
      ...skupiny.map((g) => ({
        id: g.id,
        title: g.title,
        podtitul: g.type === "league_group" ? "Trenéři v lize"
          : g.type === "district_group" ? "Trenéři ze všech soutěží okresu" : "Všichni trenéři",
        channel: "imessage" as const,
      })),
    ],
    hraci: hraci.results.map((p) => ({
      playerId: p.id,
      name: p.nickname ? `${p.first_name} „${p.nickname}" ${p.last_name}` : `${p.first_name} ${p.last_name}`,
      position: p.position,
      avatar: safeAvatar(p.avatar),
    })),
    manazeri: soupeři.results.map((t) => ({
      teamId: t.id,
      name: t.manager_name ?? t.team_name,
      teamName: t.team_name,
      avatar: safeAvatar(t.manager_avatar),
    })),
  });
});

function safeAvatar(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as Record<string, unknown>; } catch (e) {
    logger.warn({ module: "messaging" }, "nečitelný avatar v adresáři", e);
    return null;
  }
}

// GET /api/teams/:teamId/phone-credit — kolik odpovědí dnes ještě zbývá
messagingRouter.get("/teams/:teamId/phone-credit", async (c) => {
  const { loadCredit, creditWord } = await import("../messaging/phone-credit");
  const stav = await loadCredit(c.env.DB, c.req.param("teamId"));
  return c.json({ ...stav, label: creditWord(stav.zbyva, stav.denni) });
});

messagingRouter.get("/teams/:teamId/unread-count", async (c) => {
  const teamId = c.req.param("teamId");

  const row = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(unread_count), 0) as total FROM conversations WHERE team_id = ?"
  ).bind(teamId).first<{ total: number }>().catch((e) => { logger.warn({ module: "messaging" }, "fetch unread count", e); return null; });

  return c.json({ unread: row?.total ?? 0 });
});

// POST /api/teams/:teamId/mark-read/:convId — označit jako přečtené
messagingRouter.post("/teams/:teamId/mark-read/:convId", async (c) => {
  const teamId = c.req.param("teamId");
  const convId = c.req.param("convId");

  // Jen vlastní konverzace. Dřív šlo podle id přečíst (vynulovat) cizí vlákno.
  await c.env.DB.prepare(
    "UPDATE messages SET read = 1 WHERE conversation_id = (SELECT id FROM conversations WHERE id = ? AND team_id = ?) AND read = 0"
  ).bind(convId, teamId).run().catch((e) => logger.warn({ module: "messaging" }, "mark-read messages", e));
  await c.env.DB.prepare(
    "UPDATE conversations SET unread_count = 0 WHERE id = ? AND team_id = ?"
  ).bind(convId, teamId).run().catch((e) => logger.warn({ module: "messaging" }, "mark-read reset unread", e));

  return c.json({ ok: true });
});

// POST /api/teams/:teamId/conversation-with/:otherTeamId — get or create manager-to-manager conversation
messagingRouter.post("/teams/:teamId/conversation-with/:otherTeamId", async (c) => {
  const teamId = c.req.param("teamId");
  const otherTeamId = c.req.param("otherTeamId");

  // Check if conversation already exists
  const existing = await c.env.DB.prepare(
    "SELECT id FROM conversations WHERE team_id = ? AND type = 'manager' AND participant_id = ?"
  ).bind(teamId, otherTeamId).first<{ id: string }>().catch((e) => { logger.warn({ module: "messaging" }, "check existing conversation", e); return null; });

  if (existing) return c.json({ conversationId: existing.id });

  // Get other team info + manager
  const otherTeam = await c.env.DB.prepare(
    "SELECT t.name, t.user_id FROM teams t WHERE t.id = ?"
  ).bind(otherTeamId).first<{ name: string; user_id: string }>().catch((e) => { logger.warn({ module: "messaging" }, "fetch other team info", e); return null; });

  if (!otherTeam || otherTeam.user_id === "ai") return c.json({ error: "Not a player team" }, 400);

  const otherManager = await c.env.DB.prepare(
    "SELECT name, avatar FROM managers WHERE team_id = ?"
  ).bind(otherTeamId).first<{ name: string; avatar: string }>().catch((e) => { logger.warn({ module: "messaging" }, "fetch other manager", e); return null; });

  const title = otherManager?.name ?? otherTeam.name;
  const avatar = otherManager?.avatar ?? "{}";
  const now = new Date().toISOString();
  const convId = uuid();

  await c.env.DB.prepare(
    "INSERT INTO conversations (id, team_id, type, title, participant_id, participant_avatar, last_message_at, unread_count, created_at) VALUES (?, ?, 'manager', ?, ?, ?, ?, 0, ?)"
  ).bind(convId, teamId, title, otherTeamId, avatar, now, now).run();

  return c.json({ conversationId: convId });
});

// POST /api/teams/:teamId/init-conversations — seed conversations for existing team
messagingRouter.post("/teams/:teamId/init-conversations", async (c) => {
  const teamId = c.req.param("teamId");

  // Check if already has conversations
  const existing = await c.env.DB.prepare(
    "SELECT COUNT(*) as cnt FROM conversations WHERE team_id = ?"
  ).bind(teamId).first<{ cnt: number }>().catch((e) => { logger.warn({ module: "messaging" }, "check conversation count", e); return null; });

  if (existing && existing.cnt > 0) return c.json({ ok: true, message: "Already initialized" });

  // Get players
  const players = await c.env.DB.prepare(
    "SELECT id, first_name, last_name, nickname, avatar FROM players WHERE team_id = ?"
  ).bind(teamId).all().catch((e) => { logger.warn({ module: "messaging" }, "fetch players for manual init", e); return { results: [] }; });

  const playerData = players.results.map((p) => ({
    id: p.id as string,
    firstName: p.first_name as string,
    lastName: p.last_name as string,
    nickname: (p.nickname as string) || undefined,
    avatar: p.avatar as string,
  }));

  await initTeamConversations(c.env.DB, teamId, playerData);

  return c.json({ ok: true, conversations: playerData.length + 1 });
});

// ── Helper: create conversation + initial messages for a new team ──

export async function initTeamConversations(
  db: D1Database,
  teamId: string,
  players: Array<{ id: string; firstName: string; lastName: string; nickname?: string; avatar: string }>,
) {
  const now = new Date().toISOString();

  // 1. Skupinový chat "Kabina" (pinned, bez uvítací zprávy)
  //
  // Volá se z několika míst (převzetí klubu, založení, auto-init při prázdném
  // seznamu) a žádné z nich nekontrolovalo, jestli Kabina už existuje. Jeden
  // klub na produkci jich měl 170 a všechny připnuté, takže zaplácly celý
  // telefon a skutečné zprávy se propadly pod ně.
  const kabinaUzJe = await db
    .prepare("SELECT id FROM conversations WHERE team_id = ? AND type = 'squad_group' AND title = 'Kabina' LIMIT 1")
    .bind(teamId).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: "messaging" }, "kontrola Kabiny", e); return null; });

  if (!kabinaUzJe) {
    const groupId = uuid();
    await db.prepare(
      "INSERT INTO conversations (id, team_id, type, title, pinned, last_message_text, last_message_at, unread_count, created_at) VALUES (?, ?, 'squad_group', 'Kabina', 1, '', ?, 0, ?)"
    ).bind(groupId, teamId, now, now).run();
  }

  // 1:1 konverzace s hráči se nevytvářejí při onboardingu — vzniknou až na vyžádání
}

const GREETINGS = [
  "Ahoj trenére! Těším se na sezónu! 💪",
  "Čau trenére! Kdy je první trénink?",
  "Ahoj! Jsem připravenej makat.",
  "Zdravím! Doufám že budu hrát víc než minule.",
  "Čau! Co budeme trénovat jako první?",
  "Ahoj trenére, počítej se mnou na všechno!",
  "Nazdar! Jsem fit a připravenej.",
  "Ahoj! Těším se na novou sezónu.",
  "Čau trenére, snad to letos vyjde!",
  "Ahoj! Kdy začínáme?",
];

function pickGreeting(firstName: string): string {
  // deterministic pick based on name
  let hash = 0;
  for (let i = 0; i < firstName.length; i++) hash = ((hash << 5) - hash + firstName.charCodeAt(i)) | 0;
  return GREETINGS[Math.abs(hash) % GREETINGS.length];
}

// ── Admin: Broadcast message to all human teams ──

messagingRouter.post("/admin/broadcast", async (c) => {
  const body = await c.req.json<{ message: string; pushTitle?: string; pushBody?: string }>();
  if (!body.message?.trim()) return c.json({ error: "Empty message" }, 400);

  const msg = body.message.trim();
  const roleTitle = "Předseda Přeboru";

  // Push na mobil — bez něj si zprávy všimne jen ten, kdo appku sám otevře.
  // Krátký text jde poslat zvlášť; jinak se ořízne začátek zprávy.
  const pushTitle = body.pushTitle?.trim() || roleTitle;
  const pushBody = body.pushBody?.trim() || (msg.length > 120 ? `${msg.slice(0, 117)}...` : msg);

  // Get all human teams
  const teams = await c.env.DB.prepare(
    "SELECT id FROM teams WHERE user_id != 'ai'"
  ).all().catch((e) => { logger.warn({ module: "messaging" }, "fetch human teams for broadcast", e); return { results: [] }; });

  let sent = 0;
  let pushed = 0;
  const now = new Date().toISOString();

  for (const team of teams.results) {
    const teamId = team.id as string;

    // Find or create conversation
    let convId = await c.env.DB.prepare(
      "SELECT id FROM conversations WHERE team_id = ? AND type = 'system' AND title = ?"
    ).bind(teamId, roleTitle).first<{ id: string }>().then((r) => r?.id).catch((e) => { logger.warn({ module: "messaging" }, "fetch broadcast conv", e); return null; });

    if (!convId) {
      convId = uuid();
      await c.env.DB.prepare(
        "INSERT INTO conversations (id, team_id, type, title, pinned, unread_count, last_message_text, last_message_at, created_at) VALUES (?, ?, 'system', ?, 0, 0, '', ?, ?)"
      ).bind(convId, teamId, roleTitle, now, now).run().catch((e) => logger.warn({ module: "messaging" }, "insert broadcast conv", e));
    }

    await c.env.DB.prepare(
      "INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, sent_at) VALUES (?, ?, 'system', ?, ?, ?)"
    ).bind(uuid(), convId, roleTitle, msg, now).run().catch((e) => logger.warn({ module: "messaging" }, "insert broadcast msg", e));

    await c.env.DB.prepare(
      "UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = ? WHERE id = ?"
    ).bind(msg.slice(0, 100), now, convId).run().catch((e) => logger.warn({ module: "messaging" }, "update broadcast conv unread", e));

    sent++;

    // Push notifikace — respektuje vypnuté systémové notifikace. Selhání push
    // nesmí shodit rozeslání zpráv, proto se jen loguje.
    const prefs = await getNotificationPreferences(c.env.DB, teamId)
      .catch((e) => { logger.warn({ module: "messaging" }, `load push prefs for team ${teamId}`, e); return null; });
    if (prefs?.system !== false) {
      await sendWebPushToTeam(c.env, teamId, pushTitle, pushBody, "/telefon")
        .then(() => { pushed++; })
        .catch((e) => logger.warn({ module: "messaging" }, `broadcast push for team ${teamId}`, e));
    }
  }

  return c.json({ ok: true, sent, pushed });
});

// ── Admin: Get replies to broadcast messages ──

messagingRouter.get("/admin/broadcast-replies", async (c) => {
  const roleTitle = "Předseda Přeboru";

  // Find all conversations with title "Předseda Přeboru" and get user replies
  const replies = await c.env.DB.prepare(
    `SELECT m.body, m.sent_at, t.name as team_name, t.id as team_id
     FROM messages m
     JOIN conversations c ON m.conversation_id = c.id
     JOIN teams t ON c.team_id = t.id
     WHERE c.type = 'system' AND c.title = ? AND m.sender_type = 'user'
     ORDER BY m.sent_at DESC
     LIMIT 100`
  ).bind(roleTitle).all().catch((e) => { logger.warn({ module: "messaging" }, "fetch broadcast replies", e); return { results: [] }; });

  const result = replies.results.map((r) => ({
    teamName: r.team_name as string,
    teamId: r.team_id as string,
    message: r.body as string,
    sentAt: r.sent_at as string,
  }));

  return c.json(result);
});

// ── Admin: Reply to a specific team's conversation ──

messagingRouter.post("/admin/broadcast-reply/:teamId", async (c) => {
  const teamId = c.req.param("teamId");
  const body = await c.req.json<{ message: string }>();
  if (!body.message?.trim()) return c.json({ error: "Empty message" }, 400);

  const msg = body.message.trim();
  const roleTitle = "Předseda Přeboru";
  const now = new Date().toISOString();

  // Find existing conversation
  let convId = await c.env.DB.prepare(
    "SELECT id FROM conversations WHERE team_id = ? AND type = 'system' AND title = ?"
  ).bind(teamId, roleTitle).first<{ id: string }>().then((r) => r?.id).catch((e) => { logger.warn({ module: "messaging" }, "fetch reply conv", e); return null; });

  if (!convId) {
    convId = uuid();
    await c.env.DB.prepare(
      "INSERT INTO conversations (id, team_id, type, title, pinned, unread_count, last_message_text, last_message_at, created_at) VALUES (?, ?, 'system', ?, 0, 0, '', ?, ?)"
    ).bind(convId, teamId, roleTitle, now, now).run().catch((e) => logger.warn({ module: "messaging" }, "insert reply conv", e));
  }

  await c.env.DB.prepare(
    "INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, sent_at) VALUES (?, ?, 'system', ?, ?, ?)"
  ).bind(uuid(), convId, roleTitle, msg, now).run().catch((e) => logger.warn({ module: "messaging" }, "insert reply msg", e));

  await c.env.DB.prepare(
    "UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = ? WHERE id = ?"
  ).bind(msg.slice(0, 100), now, convId).run().catch((e) => logger.warn({ module: "messaging" }, "update reply conv unread", e));

  return c.json({ ok: true });
});

export { messagingRouter };
