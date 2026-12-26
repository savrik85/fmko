-- Zapomenuté heslo. Hra e-maily neposílá: hráč požádá na webu, správce v administraci vyrobí
-- jednorázový odkaz a pošle ho na e-mail účtu ze své schránky.
-- V token_hash je jen otisk (SHA-256), samotný odkaz se zobrazí správci jednou.
-- Schválně bez cizích klíčů a kaskád.
CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested', -- requested | sent | used
  token_hash TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  asked_at TEXT NOT NULL, -- kdy hráč požádal naposledy
  used_at TEXT
);

-- Jeden účet má nejvýš jednu otevřenou žádost.
CREATE UNIQUE INDEX IF NOT EXISTS idx_password_resets_open ON password_resets (user_id) WHERE status IN ('requested', 'sent');
CREATE INDEX IF NOT EXISTS idx_password_resets_token ON password_resets (token_hash);
