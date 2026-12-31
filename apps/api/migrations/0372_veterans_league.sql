-- Liga veteránů: výběry lig hráčů od 33 let (veterans/). Tabulky bez kaskád a bez cizích klíčů na kluby,
-- ligy a hráče: smazaný hráč ani zrušená liga nesmí narazit na výběr. Časy v UTC (ISO).

CREATE TABLE IF NOT EXISTS veteran_cups (
  id TEXT PRIMARY KEY,
  season_number INTEGER NOT NULL,
  -- voting = volba vedoucích, nomination = nominace, playing = hraje se.
  status TEXT NOT NULL DEFAULT 'voting' CHECK (status IN ('voting','nomination','playing','finished','cancelled')),
  voting_ends_at TEXT NOT NULL,
  nomination_ends_at TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  finished_at TEXT
);
-- Jeden ročník na sezónu; po zrušeném jde založit nový.
CREATE UNIQUE INDEX IF NOT EXISTS idx_veteran_cups_season ON veteran_cups(season_number) WHERE status != 'cancelled';

CREATE TABLE IF NOT EXISTS veteran_squads (
  id TEXT PRIMARY KEY,
  cup_id TEXT NOT NULL,
  league_id TEXT NOT NULL,
  -- Jméno výběru, třeba „Zlatá stezka“. Název ligy se čte z leagues, během sezóny se mění.
  name TEXT NOT NULL,
  group_no INTEGER NOT NULL,
  strength REAL NOT NULL,
  -- Klub, jehož manažer výběr vede. NULL = nikdo se nepřihlásil, sestavuje ho hra.
  coach_team_id TEXT,
  -- Kdy vedoucí uložil nominaci. NULL = nominovala hra.
  nominated_at TEXT,
  -- Základní sestava vedoucího (JSON: formation, tactic, hardness, starters). NULL = nejlepší jedenáctka.
  lineup TEXT,
  place INTEGER,
  prize INTEGER,
  UNIQUE (cup_id, league_id)
);

CREATE TABLE IF NOT EXISTS veteran_candidacies (
  squad_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (squad_id, team_id)
);

-- Jeden tajný hlas na klub.
CREATE TABLE IF NOT EXISTS veteran_votes (
  squad_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  candidate_team_id TEXT NOT NULL,
  voted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (squad_id, team_id)
);

CREATE TABLE IF NOT EXISTS veteran_players (
  squad_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  -- Klub, který o hráči rozhoduje. Po přestupu se přepíše a nový klub se rozhodne znovu.
  team_id TEXT NOT NULL,
  -- Místo hráče při nominaci: za toho, kdo z ligy odešel, jde někdo na stejné místo.
  position TEXT NOT NULL,
  -- Pořadí v nominaci: 1 až 16 výběr, dál náhradníci. NULL = v nominaci není.
  place INTEGER,
  -- Kolikátého ho přizvala hra, když nominovaní na zápas nestačili. 0 = nepřizvala. Do pořadí vedoucího se nemíchá.
  called_up INTEGER NOT NULL DEFAULT 0,
  -- asked = klub neodpověděl, hráč jede.
  release TEXT NOT NULL DEFAULT 'asked' CHECK (release IN ('asked','released','refused')),
  decided_by TEXT CHECK (decided_by IS NULL OR decided_by IN ('coach','ai')),
  decided_at TEXT,
  -- Kdy dostal klub otázku, jestli hráče pustí.
  asked_at TEXT,
  -- O kolik rozhodnutí klubu pohnulo náladou, ať změna rozhodnutí nálady nesčítá.
  mood INTEGER NOT NULL DEFAULT 0,
  apps INTEGER NOT NULL DEFAULT 0,
  goals INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (squad_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_veteran_players_player ON veteran_players(player_id);
CREATE INDEX IF NOT EXISTS idx_veteran_players_team ON veteran_players(team_id);

CREATE TABLE IF NOT EXISTS veteran_matches (
  id TEXT PRIMARY KEY,
  cup_id TEXT NOT NULL,
  group_no INTEGER NOT NULL,
  round INTEGER NOT NULL,
  kickoff_at TEXT NOT NULL,
  home_squad_id TEXT NOT NULL,
  away_squad_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','simulated')),
  home_score INTEGER,
  away_score INTEGER,
  events TEXT,
  commentary TEXT,
  player_ratings TEXT,
  home_lineup_data TEXT,
  away_lineup_data TEXT,
  weather TEXT,
  possession_home INTEGER,
  simulated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_veteran_matches_cup ON veteran_matches(cup_id, round);
