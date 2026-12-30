/**
 * Group chats API: sdílené chaty ligy, okresu a globální.
 * Liší se od /conversations tím že záznam není per-team (1 chat = N týmů).
 * Unread tracking je per-team přes group_chat_reads.last_read_at.
 */

import { Hono } from "hono";
import { isChatReaction, type ChatReactionGroup } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { districtLeagues } from "../competition/rules";
import { logger } from "../lib/logger";
import { requireTeamOwnership, requirePrivateTeamRead } from "../auth/middleware";
import { FREE_CHAT_PER_HOUR, TOO_LONG_ERROR, cleanPhoneMessage, pageLimit } from "../messaging/limits";

const groupChatsRouter = new Hono<{ Bindings: Bindings }>();

groupChatsRouter.use("/teams/:teamId/group-chats/*", requireTeamOwnership);
groupChatsRouter.use("/teams/:teamId/group-chats", requireTeamOwnership);
// Chaty manažerů nejsou veřejné, čtení hlídá vlastnictví týmu stejně jako Telefon.
groupChatsRouter.use("/teams/:teamId/group-chats/*", requirePrivateTeamRead);
groupChatsRouter.use("/teams/:teamId/group-chats", requirePrivateTeamRead);

const GLOBAL_CHAT_ID = "global";

function leagueChatId(leagueId: string): string {
  return `league:${leagueId}`;
}

/**
 * Chat okresu patří k řídící soutěži grémia, aby v něm byly přesně ty soutěže, které
 * grémium sdílejí. Rozsah `league` má jen kvůli CHECK v migraci 0081 (zná global a league,
 * nový by znamenal přestavět tabulku pod zprávami). Od ligového chatu ho dělí předpona id.
 */
const DISTRICT_CHAT_PREFIX = "district:";

async function ensureGlobalChat(db: D1Database): Promise<void> {
  await db.prepare(
    `INSERT OR IGNORE INTO group_chats (id, scope, scope_id, title)
     VALUES (?, 'global', NULL, ?)`
  ).bind(GLOBAL_CHAT_ID, "Globální chat").run();
}

async function ensureLeagueChat(db: D1Database, leagueId: string): Promise<string | null> {
  const league = await db.prepare("SELECT id, name FROM leagues WHERE id = ?")
    .bind(leagueId).first<{ id: string; name: string }>()
    .catch((e) => { logger.warn({ module: "group-chats" }, "fetch league for chat init", e); return null; });
  if (!league) return null;
  const chatId = leagueChatId(leagueId);
  await db.prepare(
    `INSERT OR IGNORE INTO group_chats (id, scope, scope_id, title)
     VALUES (?, 'league', ?, ?)`
  ).bind(chatId, leagueId, league.name).run();
  return chatId;
}

/** Chat okresu, do kterého soutěž patří. null = okres má jedinou soutěž a stačí mu chat ligy. */
async function ensureDistrictChat(db: D1Database, leagueId: string): Promise<string | null> {
  const [governing, ...others] = await districtLeagues(db, leagueId);
  if (others.length === 0) return null;
  const chatId = `${DISTRICT_CHAT_PREFIX}${governing.id}`;
  await db.prepare(
    `INSERT OR IGNORE INTO group_chats (id, scope, scope_id, title)
     SELECT ?, 'league', ?, 'Okres ' || district FROM leagues WHERE id = ?`
  ).bind(chatId, chatId, governing.id).run();
  return chatId;
}

type GroupChatRow = {
  id: string;
  scope: string;
  scope_id: string | null;
  title: string;
  last_message_text: string | null;
  last_message_at: string | null;
};

type GroupChatItem = {
  id: string;
  type: "global_group" | "district_group" | "league_group";
  title: string;
  participantId: string | null;
  participantAvatar: null;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  pinned: boolean;
};

async function unreadCountFor(db: D1Database, chatId: string, teamId: string): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS cnt FROM group_messages gm
     WHERE gm.group_chat_id = ?
       AND gm.sender_team_id != ?
       AND gm.sent_at > COALESCE(
         (SELECT last_read_at FROM group_chat_reads WHERE group_chat_id = gm.group_chat_id AND team_id = ?),
         '1970-01-01'
       )`
  ).bind(chatId, teamId, teamId).first<{ cnt: number }>()
    .catch((e) => { logger.warn({ module: "group-chats" }, "unread count", e); return null; });
  return row?.cnt ?? 0;
}

/**
 * Vrátí seznam group chatů relevantních pro daný tým: globální + chat okresu a aktuální ligy.
 * Volá se i z messaging.ts při merge do /conversations.
 */
export async function listGroupChatsForTeam(
  db: D1Database,
  teamId: string,
): Promise<GroupChatItem[]> {
  const team = await db.prepare("SELECT league_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ league_id: string | null }>()
    .catch((e) => { logger.warn({ module: "group-chats" }, "fetch team league", e); return null; });

  await ensureGlobalChat(db);

  const ids: string[] = [GLOBAL_CHAT_ID];
  if (team?.league_id) {
    const lc = await ensureLeagueChat(db, team.league_id);
    if (lc) ids.push(lc);
    const districtChat = await ensureDistrictChat(db, team.league_id);
    if (districtChat) ids.push(districtChat);
  }

  const placeholders = ids.map(() => "?").join(",");
  const result = await db.prepare(
    `SELECT id, scope, scope_id, title, last_message_text, last_message_at
     FROM group_chats WHERE id IN (${placeholders})`
  ).bind(...ids).all<GroupChatRow>()
    .catch((e) => { logger.warn({ module: "group-chats" }, "fetch group chats", e); return { results: [] as GroupChatRow[] }; });

  const items: GroupChatItem[] = [];
  for (const row of result.results) {
    const unread = await unreadCountFor(db, row.id, teamId);
    items.push({
      id: row.id,
      type: row.scope === "global" ? "global_group"
        : row.id.startsWith(DISTRICT_CHAT_PREFIX) ? "district_group" : "league_group",
      title: row.title,
      participantId: row.scope_id,
      participantAvatar: null,
      lastMessageText: row.last_message_text,
      lastMessageAt: row.last_message_at,
      unreadCount: unread,
      pinned: false,
    });
  }
  return items;
}

/**
 * Validace: může daný tým psát/číst do daného chatu?
 * Globální = vždy ano. Liga = jen pokud teams.league_id == group_chats.scope_id.
 * Okres = jen pokud liga klubu patří pod stejné grémium.
 */
async function canAccessChat(db: D1Database, teamId: string, chatId: string): Promise<boolean> {
  if (chatId.startsWith(DISTRICT_CHAT_PREFIX)) {
    const team = await db.prepare("SELECT league_id FROM teams WHERE id = ?")
      .bind(teamId).first<{ league_id: string | null }>()
      .catch((e) => { logger.warn({ module: "group-chats" }, "fetch team for district chat", e); return null; });
    return !!team?.league_id && (await ensureDistrictChat(db, team.league_id)) === chatId;
  }
  const chat = await db.prepare("SELECT scope, scope_id FROM group_chats WHERE id = ?")
    .bind(chatId).first<{ scope: string; scope_id: string | null }>()
    .catch((e) => { logger.warn({ module: "group-chats" }, "fetch chat for access check", e); return null; });
  if (!chat) return false;
  if (chat.scope === "global") return true;
  if (chat.scope === "league" && chat.scope_id) {
    const team = await db.prepare("SELECT league_id FROM teams WHERE id = ?")
      .bind(teamId).first<{ league_id: string | null }>()
      .catch((e) => { logger.warn({ module: "group-chats" }, "fetch team for access check", e); return null; });
    return team?.league_id === chat.scope_id;
  }
  return false;
}

/** Reakce pod zprávami podle id zprávy. Smajlíci i kluby u nich jdou v pořadí, v jakém přibyli. */
async function loadReactions(db: D1Database, messageIds: string[]): Promise<Map<string, ChatReactionGroup[]>> {
  const byMessage = new Map<string, ChatReactionGroup[]>();
  if (messageIds.length === 0) return byMessage;
  const rows = await db.prepare(
    `SELECT r.message_id, r.emoji, r.team_id, t.name AS team_name, m.name AS manager_name
     FROM group_message_reactions r
     LEFT JOIN teams t ON t.id = r.team_id
     LEFT JOIN managers m ON m.team_id = r.team_id
     WHERE r.message_id IN (SELECT value FROM json_each(?))
     ORDER BY r.created_at, r.rowid`
  ).bind(JSON.stringify(messageIds))
    .all<{ message_id: string; emoji: string; team_id: string; team_name: string | null; manager_name: string | null }>();
  for (const row of rows.results) {
    // Smajlík, který už v nabídce není, se neukazuje.
    if (!isChatReaction(row.emoji)) continue;
    const groups = byMessage.get(row.message_id) ?? [];
    let group = groups.find((g) => g.emoji === row.emoji);
    if (!group) groups.push(group = { emoji: row.emoji, teams: [] });
    group.teams.push({ id: row.team_id, name: row.team_name, managerName: row.manager_name });
    byMessage.set(row.message_id, groups);
  }
  return byMessage;
}

groupChatsRouter.get("/teams/:teamId/group-chats", async (c) => {
  const teamId = c.req.param("teamId");
  const items = await listGroupChatsForTeam(c.env.DB, teamId);
  return c.json(items);
});

groupChatsRouter.get("/teams/:teamId/group-chats/:groupId/messages", async (c) => {
  const teamId = c.req.param("teamId");
  const groupId = c.req.param("groupId");
  const limit = pageLimit(c.req.query("limit"));
  const before = c.req.query("before");

  if (!(await canAccessChat(c.env.DB, teamId, groupId))) {
    return c.json({ error: "Chat nenalezen" }, 404);
  }

  let query = `
    SELECT gm.id, gm.body, gm.sent_at, gm.sender_team_id, gm.sender_name,
           t.name AS team_name,
           m.name AS manager_name, m.avatar AS manager_avatar
    FROM group_messages gm
    LEFT JOIN teams t ON t.id = gm.sender_team_id
    LEFT JOIN managers m ON m.team_id = gm.sender_team_id
    WHERE gm.group_chat_id = ?
  `;
  const binds: unknown[] = [groupId];
  if (before) {
    query += " AND gm.sent_at < ?";
    binds.push(before);
  }
  query += " ORDER BY gm.sent_at DESC LIMIT ?";
  binds.push(limit);

  const result = await c.env.DB.prepare(query).bind(...binds).all()
    .catch((e) => { logger.warn({ module: "group-chats" }, "fetch group messages", e); return { results: [] }; });

  // Bez reakcí se chat pořád dá číst.
  const reactions = await loadReactions(c.env.DB, result.results.map((row) => row.id as string))
    .catch((e) => { logger.warn({ module: "group-chats" }, "fetch reactions", e); return new Map<string, ChatReactionGroup[]>(); });

  const messages = result.results.map((row) => {
    let managerAvatar: Record<string, unknown> | null = null;
    if (row.manager_avatar) {
      try { managerAvatar = JSON.parse(row.manager_avatar as string); }
      catch (e) { logger.warn({ module: "group-chats" }, "parse manager avatar", e); }
    }
    return {
      id: row.id as string,
      body: row.body as string,
      sentAt: row.sent_at as string,
      senderTeamId: row.sender_team_id as string,
      senderName: row.sender_name as string,
      senderTeamName: row.team_name as string | null,
      senderManagerName: (row.manager_name as string | null) ?? null,
      senderManagerAvatar: managerAvatar,
      reactions: reactions.get(row.id as string) ?? [],
    };
  }).reverse();

  await c.env.DB.prepare(
    `INSERT INTO group_chat_reads (group_chat_id, team_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(group_chat_id, team_id) DO UPDATE SET last_read_at = excluded.last_read_at`
  ).bind(groupId, teamId, new Date().toISOString()).run()
    .catch((e) => logger.warn({ module: "group-chats" }, "upsert read marker", e));

  return c.json(messages);
});

/**
 * Zapíše zprávu do skupinového chatu, pokud klub za poslední hodinu nenapsal do
 * bezplatných chatů (ligový a globální dohromady) už `FREE_CHAT_PER_HOUR` zpráv.
 * Strop je součást zápisu, takže ho souběžné požadavky neobejdou. false = přes strop.
 */
export async function insertGroupMessage(
  db: D1Database,
  m: { id: string; groupId: string; teamId: string; senderName: string; text: string; now: string },
): Promise<boolean> {
  const hourAgo = new Date(Date.parse(m.now) - 3600_000).toISOString();
  const res = await db.prepare(
    `INSERT INTO group_messages (id, group_chat_id, sender_team_id, sender_name, body, sent_at)
     SELECT ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM group_messages WHERE sender_team_id = ? AND sent_at > ?) < ?`
  ).bind(m.id, m.groupId, m.teamId, m.senderName, m.text, m.now, m.teamId, hourAgo, FREE_CHAT_PER_HOUR).run();
  return (res.meta?.changes ?? 0) === 1;
}

groupChatsRouter.post("/teams/:teamId/group-chats/:groupId/messages", async (c) => {
  const teamId = c.req.param("teamId");
  const groupId = c.req.param("groupId");
  const body = await c.req.json<{ body: string }>();
  const cleaned = cleanPhoneMessage(body.body);
  if ("error" in cleaned) {
    return c.json({ error: cleaned.error === "too_long" ? TOO_LONG_ERROR : "Zpráva je prázdná." }, 400);
  }

  if (!(await canAccessChat(c.env.DB, teamId, groupId))) {
    return c.json({ error: "Chat nenalezen" }, 404);
  }

  const team = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?")
    .bind(teamId).first<{ name: string }>();
  const senderName = team?.name ?? "Tým";

  const msgId = crypto.randomUUID();
  const now = new Date().toISOString();
  const text = cleaned.text;

  if (!(await insertGroupMessage(c.env.DB, { id: msgId, groupId, teamId, senderName, text, now }))) {
    return c.json({ error: `Do chatů jsi za poslední hodinu napsal ${FREE_CHAT_PER_HOUR} zpráv. Dej si chvíli pauzu.` }, 429);
  }

  await c.env.DB.prepare(
    "UPDATE group_chats SET last_message_text = ?, last_message_at = ? WHERE id = ?"
  ).bind(text.slice(0, 100), now, groupId).run();

  // Odesilatel má svůj chat rovnou jako přečtený.
  await c.env.DB.prepare(
    `INSERT INTO group_chat_reads (group_chat_id, team_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(group_chat_id, team_id) DO UPDATE SET last_read_at = excluded.last_read_at`
  ).bind(groupId, teamId, now).run()
    .catch((e) => logger.warn({ module: "group-chats" }, "upsert sender read marker", e));

  return c.json({ id: msgId, sentAt: now });
});

/**
 * Reakce klubu na zprávu: jeden smajlík, další ho přepíše, `null` ho zruší. Není to zpráva,
 * takže nikomu nepřibude nepřečtená, neodejde upozornění a nepočítá se do stropu zpráv.
 */
groupChatsRouter.post("/teams/:teamId/group-chats/:groupId/messages/:messageId/reaction", async (c) => {
  const teamId = c.req.param("teamId");
  const groupId = c.req.param("groupId");
  const messageId = c.req.param("messageId");
  const body = await c.req.json<{ emoji?: unknown } | null>()
    .catch((e) => { logger.warn({ module: "group-chats" }, "reaction body", e); return null; });
  const emoji = body?.emoji;
  if (emoji !== null && !isChatReaction(emoji)) return c.json({ error: "Takhle reagovat nejde." }, 400);

  if (!(await canAccessChat(c.env.DB, teamId, groupId))) {
    return c.json({ error: "Chat nenalezen" }, 404);
  }
  const message = await c.env.DB.prepare("SELECT id FROM group_messages WHERE id = ? AND group_chat_id = ?")
    .bind(messageId, groupId).first<{ id: string }>();
  if (!message) return c.json({ error: "Zpráva už v chatu není." }, 404);

  if (emoji === null) {
    await c.env.DB.prepare("DELETE FROM group_message_reactions WHERE message_id = ? AND team_id = ?")
      .bind(messageId, teamId).run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO group_message_reactions (message_id, team_id, emoji, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, team_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at
       WHERE emoji <> excluded.emoji`
    ).bind(messageId, teamId, emoji, new Date().toISOString()).run();
  }
  return c.json({ reactions: (await loadReactions(c.env.DB, [messageId])).get(messageId) ?? [] });
});

groupChatsRouter.post("/teams/:teamId/group-chats/:groupId/mark-read", async (c) => {
  const teamId = c.req.param("teamId");
  const groupId = c.req.param("groupId");

  if (!(await canAccessChat(c.env.DB, teamId, groupId))) {
    return c.json({ error: "Chat nenalezen" }, 404);
  }

  await c.env.DB.prepare(
    `INSERT INTO group_chat_reads (group_chat_id, team_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(group_chat_id, team_id) DO UPDATE SET last_read_at = excluded.last_read_at`
  ).bind(groupId, teamId, new Date().toISOString()).run()
    .catch((e) => logger.warn({ module: "group-chats" }, "mark-read", e));

  return c.json({ ok: true });
});

export { groupChatsRouter };
