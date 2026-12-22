-- O zlatého kapra: vánoční halový turnaj 4+1 (golden-carp/). Tabulky bez kaskád.

CREATE TABLE IF NOT EXISTS golden_carps (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL UNIQUE,
  season_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','registration','drawing','groups','knockout','finished','cancelled')),
  -- Časy v UTC (ISO), dny turnaje jako YYYY-MM-DD v Praze.
  invite_at TEXT NOT NULL,
  deadline_at TEXT NOT NULL,
  first_day TEXT NOT NULL,
  entry_fee INTEGER NOT NULL,
  team_count INTEGER,
  invited_at TEXT,
  drawn_at TEXT,
  finished_at TEXT,
  winner_team_id TEXT,
  salad_winner_team_id TEXT,
  -- Co vítěz udělal s kaprem: river | dinner | bathtub.
  carp_fate TEXT CHECK (carp_fate IS NULL OR carp_fate IN ('river','dinner','bathtub')),
  mascot_name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS golden_carp_entries (
  carp_id TEXT NOT NULL REFERENCES golden_carps(id),
  team_id TEXT NOT NULL,
  conv_id TEXT,
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','registered','declined')),
  answered_at TEXT,
  group_code TEXT,
  -- Soupiska; NULL = trenér ji neposlal a sestaví ji kapitán.
  keeper_id TEXT,
  first_four TEXT,
  second_four TEXT,
  third_four TEXT,
  joker_id TEXT,
  spares TEXT,
  roster_locked_at TEXT,
  -- Každý hrací den má dva zápasy, styl a střídání se nastavují pro každý zvlášť. NULL = styl vybere kapitán.
  style TEXT CHECK (style IS NULL OR style IN ('passing','counter','press')),
  first_share INTEGER NOT NULL DEFAULT 33 CHECK (first_share IN (33,45,60)),
  second_style TEXT CHECK (second_style IS NULL OR second_style IN ('passing','counter','press')),
  second_share INTEGER NOT NULL DEFAULT 33 CHECK (second_share IN (33,45,60)),
  timeout_rule TEXT NOT NULL DEFAULT 'two_goals' CHECK (timeout_rule IN ('two_goals','pressure')),
  flying_keeper INTEGER NOT NULL DEFAULT 1,
  -- Kam tým večer po zápasech: home | one_beer | pub.
  after_match TEXT NOT NULL DEFAULT 'home' CHECK (after_match IN ('home','one_beer','pub')),
  -- Za který den už proběhlo ráno (noc a nálada) a který běh ho zapsal.
  morning_day TEXT,
  morning_token TEXT,
  -- Výkop, na který už AI trenér rozhodl taktiku.
  planned_kickoff TEXT,
  final_place TEXT,
  PRIMARY KEY (carp_id, team_id)
);
CREATE INDEX IF NOT EXISTS idx_golden_carp_entries_conv ON golden_carp_entries(conv_id);

CREATE TABLE IF NOT EXISTS golden_carp_matches (
  id TEXT PRIMARY KEY,
  carp_id TEXT NOT NULL REFERENCES golden_carps(id),
  bracket TEXT NOT NULL CHECK (bracket IN ('group','carp','salad')),
  -- scale = o kapří šupinu, druhý zápas dne pro poražené z osmifinále.
  stage TEXT NOT NULL CHECK (stage IN ('group','r16','qf','scale','sf','third','final')),
  group_code TEXT,
  bracket_pos INTEGER NOT NULL,
  play_day TEXT NOT NULL,
  kickoff_at TEXT NOT NULL,
  venue TEXT NOT NULL,
  home_team_id TEXT NOT NULL,
  away_team_id TEXT NOT NULL,
  -- live = týmy jsou zmrazené a výsledek se teprve zapisuje; trvá to vteřiny.
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','done')),
  -- Oba týmy zmrazené při výkopu; z nich se zápas kdykoli dopočítá do záznamu.
  setup TEXT,
  home_score INTEGER,
  away_score INTEGER,
  home_pens INTEGER,
  away_pens INTEGER,
  winner_team_id TEXT,
  events TEXT,
  finished_at TEXT,
  -- Kdy si trenér zápas pustil nebo přeskočil, stejně jako u ligy (matches.home_seen_at).
  home_seen_at TEXT,
  away_seen_at TEXT,
  -- Běh, který zápas uzavřel: následky se zapíšou jen s ním, souběh nic nezdvojí.
  finish_token TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_golden_carp_matches_slot
  ON golden_carp_matches(carp_id, bracket, stage, play_day, bracket_pos);
CREATE INDEX IF NOT EXISTS idx_golden_carp_matches_due ON golden_carp_matches(status, kickoff_at);

CREATE TABLE IF NOT EXISTS golden_carp_players (
  carp_id TEXT NOT NULL REFERENCES golden_carps(id),
  player_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  legs REAL NOT NULL DEFAULT 100,
  matches INTEGER NOT NULL DEFAULT 0,
  minutes REAL NOT NULL DEFAULT 0,
  goals INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  conceded INTEGER NOT NULL DEFAULT 0,
  -- Vypadl z turnaje (zranění).
  out_reason TEXT,
  PRIMARY KEY (carp_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_golden_carp_players_team ON golden_carp_players(carp_id, team_id);

-- Příhody a rozhodnutí mezi zápasy, chodí večer předem; nejvýš jedna na klub a hrací den.
CREATE TABLE IF NOT EXISTS golden_carp_incidents (
  id TEXT PRIMARY KEY,
  carp_id TEXT NOT NULL REFERENCES golden_carps(id),
  team_id TEXT NOT NULL,
  play_day TEXT NOT NULL,
  kind TEXT NOT NULL,
  player_id TEXT,
  data TEXT,
  answer_until TEXT NOT NULL,
  choice TEXT,
  -- coach = odpověděl trenér, captain = po termínu rozhodl kapitán.
  chosen_by TEXT CHECK (chosen_by IS NULL OR chosen_by IN ('coach','captain')),
  resolved_at TEXT,
  UNIQUE (carp_id, team_id, play_day)
);

-- Skauti v hale. Vlastní tabulka: hlavní úkol ve scout_assignments smí mít skaut jen jeden.
CREATE TABLE IF NOT EXISTS golden_carp_scouts (
  carp_id TEXT NOT NULL REFERENCES golden_carps(id),
  team_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  task TEXT NOT NULL DEFAULT 'players' CHECK (task IN ('players','opponent','home')),
  days_worked INTEGER NOT NULL DEFAULT 0,
  last_work_day TEXT,
  -- Výkop, před kterým skaut poslal rozbor soupeře.
  briefed_kickoff TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (carp_id, staff_id)
);

CREATE TABLE IF NOT EXISTS golden_carp_awards (
  carp_id TEXT NOT NULL REFERENCES golden_carps(id),
  award TEXT NOT NULL CHECK (award IN ('scorer','keeper','veteran','youngster')),
  player_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  team_name TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (carp_id, award)
);
