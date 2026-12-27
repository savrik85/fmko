-- 0357: Přání trenéra k sestavě U21 (2026-12-27). Řádek patří týmu U21, platí do odvolání.
-- formation NULL = podle hráčů, must_play = JSON pole id hráčů, kteří mají nastoupit v základu (nejvýš 5).
CREATE TABLE IF NOT EXISTS u21_lineup_rules (
  team_id    TEXT PRIMARY KEY,
  formation  TEXT,
  must_play  TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
