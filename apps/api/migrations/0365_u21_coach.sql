-- 0365: Trenér U21 a jak má U21 hrát (2026-12-28).
-- priority = 'result' (hrají nejlepší) nebo 'chances' (kdo hrál hodně, pustí ty, kdo seděli).
ALTER TABLE u21_lineup_rules ADD COLUMN priority TEXT NOT NULL DEFAULT 'result';

-- Týdenní rozvrh trenéra U21. focus = den v týdnu (0 neděle) na druh tréninku, report = co psal v pondělí.
-- Bez cizích klíčů: nenajatí zaměstnanci se z trhu mažou a rozvrh cizího trenéra se stejně nepoužije.
CREATE TABLE IF NOT EXISTS u21_coach_weeks (
  team_id TEXT NOT NULL,
  week_start TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  focus TEXT NOT NULL DEFAULT '{}',
  report TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (team_id, week_start)
);
