-- 0356: Okresní fotbalový ples jako druhý typ okresní akce a opravy okresních akcí (2026-12-26).
-- kind: 'event' (pouť, dožínky…) | 'ball'. districts: JSON pole okresů, když je akce pro víc okresů.
ALTER TABLE district_events ADD COLUMN kind TEXT NOT NULL DEFAULT 'event';
ALTER TABLE district_events ADD COLUMN districts TEXT;
-- Do kdy jde měnit odpověď (ples), kdy začalo vyhodnocení a do kdy se hlasuje o králi. ISO v UTC.
ALTER TABLE district_events ADD COLUMN deadline_at TEXT;
ALTER TABLE district_events ADD COLUMN resolving_at TEXT;
ALTER TABLE district_events ADD COLUMN vote_until TEXT;
ALTER TABLE district_events ADD COLUMN king_player_id TEXT;
ALTER TABLE district_events ADD COLUMN king_team_id TEXT;
ALTER TABLE district_events ADD COLUMN king_decided_at TEXT;

-- Co klub na ples dal a co mu přinesl. raffle_gift = hodnota ceny do tomboly (0 | 500 | 1500),
-- gift_cost = kolik za ni opravdu zaplatil, guest: 'sponsor' | 'mayor' | NULL.
ALTER TABLE district_event_teams ADD COLUMN raffle_gift INTEGER NOT NULL DEFAULT 0;
ALTER TABLE district_event_teams ADD COLUMN guest TEXT;
ALTER TABLE district_event_teams ADD COLUMN gift_cost INTEGER;
ALTER TABLE district_event_teams ADD COLUMN tickets INTEGER;
ALTER TABLE district_event_teams ADD COLUMN ticket_income INTEGER;
ALTER TABLE district_event_teams ADD COLUMN raffle_income INTEGER;
ALTER TABLE district_event_teams ADD COLUMN reminded_at TEXT;

-- Co už se u akce zapsalo. Krok se zapisuje v jedné dávce s následky, takže opakovaný běh je nepřidá podruhé.
CREATE TABLE IF NOT EXISTS district_event_steps (
  event_id TEXT NOT NULL,
  step     TEXT NOT NULL,
  done_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (event_id, step)
);

-- Stoly na plese. people: kdo u stolu sedí (zmrazené před psaním), report: scény od modelu.
CREATE TABLE IF NOT EXISTS district_ball_tables (
  event_id TEXT NOT NULL,
  table_no INTEGER NOT NULL,
  people   TEXT NOT NULL,
  status   TEXT NOT NULL DEFAULT 'waiting',
  attempts INTEGER NOT NULL DEFAULT 0,
  report   TEXT,
  PRIMARY KEY (event_id, table_no)
);

-- Kandidáti na krále plesu (z klubu nejvýš jeden) a hlasy trenérů (jeden na klub).
CREATE TABLE IF NOT EXISTS district_ball_candidates (
  event_id  TEXT NOT NULL,
  player_id TEXT NOT NULL,
  team_id   TEXT NOT NULL,
  name      TEXT NOT NULL,
  note      TEXT NOT NULL,
  score     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, player_id)
);
CREATE TABLE IF NOT EXISTS district_ball_votes (
  event_id  TEXT NOT NULL,
  team_id   TEXT NOT NULL,
  player_id TEXT NOT NULL,
  voted_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (event_id, team_id)
);
