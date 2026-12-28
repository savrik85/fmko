-- 0365: Trenér U21 a jak má U21 hrát (2026-12-28).
-- priority = 'result' (hrají nejlepší) nebo 'chances' (kdo hrál hodně, pustí ty, kdo seděli).
ALTER TABLE u21_lineup_rules ADD COLUMN priority TEXT NOT NULL DEFAULT 'result';
