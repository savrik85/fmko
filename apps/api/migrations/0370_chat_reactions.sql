-- Reakce smajlíkem na zprávu ve společném chatu (2026-12-30).
--
-- Jeden klub má na jednu zprávu nejvýš jednu reakci, další ji přepíše. Které smajlíky jdou
-- použít, drží CHAT_REACTIONS v packages/shared (chat-reactions.ts).
-- Bez cizích klíčů: reakce maže account-deletion.ts a delete-league.ts spolu se zprávami.
-- Jen přidávací změna.

CREATE TABLE IF NOT EXISTS group_message_reactions (
  message_id  TEXT NOT NULL,
  team_id     TEXT NOT NULL,
  emoji       TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (message_id, team_id)
);

CREATE INDEX IF NOT EXISTS idx_gmsg_reactions_team ON group_message_reactions(team_id);
