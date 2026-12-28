-- 0364: Případy na stole funkcionářů a návrat starších hráčů z U21 (2026-12-28). Jen přidává.
--
-- Jedna evidence pro všechny funkce ve vedení soutěže. kind a department schválně nemají CHECK:
-- další druh případu by jinak znovu potřeboval přestavbu tabulky (0159, 0362).
--   department         odbor, který rozhoduje (hodnoty jako competition_proposals.gesce)
--   source_key         z čeho případ vznikl, aby ho opakovaný běh nezaložil podruhé
--   decide_by          poslední den, kdy se smí rozhodnout (YYYY-MM-DD), potom platí výsledek bez rozhodnutí
--   status             open | granted | rejected | closed (closed = už nebylo o čem rozhodovat)
--   decided_by_team_id klub, který rozhodl; NULL = nerozhodl nikdo a platí výchozí výsledek
--   as_president       1 = rozhodl prezident v zastoupení
--   reminded_gd        herní den poslední připomínky tomu, kdo rozhoduje (nejvýš jedna denně)
--   published_gd       herní den zápisu ve Zpravodaji, ve kterém rozhodnutí vyšlo
CREATE TABLE IF NOT EXISTS competition_cases (
  id                 TEXT PRIMARY KEY,
  league_id          TEXT NOT NULL,
  season_number      INTEGER NOT NULL,
  kind               TEXT NOT NULL,
  department         TEXT NOT NULL,
  source_key         TEXT NOT NULL,
  team_id            TEXT NOT NULL,
  other_team_id      TEXT,
  player_id          TEXT,
  match_id           TEXT,
  sanction_id        TEXT,
  transfer_id        TEXT,
  payload            TEXT NOT NULL DEFAULT '{}',
  club_comment       TEXT,
  status             TEXT NOT NULL DEFAULT 'open',
  opened_game_date   TEXT NOT NULL,
  decide_by          TEXT NOT NULL,
  decided_game_date  TEXT,
  decided_by_team_id TEXT,
  as_president       INTEGER NOT NULL DEFAULT 0,
  decision           TEXT,
  reason             TEXT,
  reminded_gd        TEXT,
  published_gd       TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
-- Zamítnutá a propadlá žádost se nepočítá, klub smí požádat znovu.
CREATE UNIQUE INDEX IF NOT EXISTS idx_comp_case_source ON competition_cases(kind, source_key) WHERE status IN ('open','granted');
CREATE INDEX IF NOT EXISTS idx_comp_case_open ON competition_cases(league_id, status);
CREATE INDEX IF NOT EXISTS idx_comp_case_team ON competition_cases(team_id);

-- Kolo U21, po kterém se starší hráč vrátí do áčka. NULL = po příštím zápase U21, jako dosud.
ALTER TABLE players ADD COLUMN u21_return_week INTEGER;
