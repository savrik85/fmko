-- 0351: Komisař rozhodčích, 1. fáze: důvěra, školení a licence (schváleno 2026-12-23).
-- Důvěra patří dvojici sudí a člověk ve funkci (users.id), do zápasu nevstupuje.
-- Jen přidávací migrace, bez kaskád.
CREATE TABLE IF NOT EXISTS referee_commissioner_trust (
  referee_id TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  trust      INTEGER NOT NULL DEFAULT 0,
  reason     TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (referee_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_ref_trust_user ON referee_commissioner_trust(user_id);

-- change_by = o kolik se sudímu posune vlastnost, spočítá se při objednání a platí se za to předem známé číslo.
CREATE TABLE IF NOT EXISTS referee_courses (
  id                 TEXT PRIMARY KEY,
  referee_id         TEXT NOT NULL,
  league_id          TEXT NOT NULL,
  season_number      INTEGER NOT NULL,
  kind               TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'running',
  change_by          INTEGER NOT NULL,
  value_from         INTEGER,
  value_to           INTEGER,
  price              INTEGER NOT NULL,
  started_game_date  TEXT NOT NULL,
  ends_game_date     TEXT NOT NULL,
  ordered_by_user_id TEXT NOT NULL,
  ordered_by_team_id TEXT NOT NULL,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  UNIQUE (referee_id, season_number)
);
CREATE INDEX IF NOT EXISTS idx_ref_courses_league ON referee_courses(league_id, season_number, status);

-- NULL = okres licence nemá (nikdy neměl komisaře) a deleguje se jako dřív.
ALTER TABLE referees ADD COLUMN licence TEXT;
-- Od kdy sudí splňuje vyšší licenci a komisař mu ji nedal.
ALTER TABLE referees ADD COLUMN licence_due_since TEXT;
-- Kolik smí komisař za sezónu utratit za školení. Výchozí 0: utrácet jde až po hlasování grémia.
ALTER TABLE competition_rules ADD COLUMN referee_training_budget INTEGER NOT NULL DEFAULT 0;
