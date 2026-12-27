-- 0359: Přeřazení rozhodčího na U21 (2026-12-27). Trest komisaře mezi stopkou a vyškrtnutím.
-- league_id = řídící soutěž okresu, until_week je číslo jejího kola. Konec sezóny trest ukončí sám.
-- status: active = běží, returned = vrátil se díky známkám, expired = doběhla kola.
CREATE TABLE IF NOT EXISTS competition_referee_u21_terms (
  id                TEXT PRIMARY KEY,
  league_id         TEXT NOT NULL,
  referee_id        TEXT NOT NULL,
  season_number     INTEGER NOT NULL,
  from_week         INTEGER NOT NULL,
  until_week        INTEGER NOT NULL,
  reason            TEXT NOT NULL DEFAULT '',
  issued_by_team_id TEXT NOT NULL,
  issued_by_user_id TEXT NOT NULL,
  game_date         TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'active',
  return_average    REAL,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
-- Jeden sudí může být na U21 jen jednou naráz, i když komisař klikne dvakrát.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ref_u21_terms_active
  ON competition_referee_u21_terms(referee_id, season_number) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_ref_u21_terms_league
  ON competition_referee_u21_terms(league_id, season_number, status);
