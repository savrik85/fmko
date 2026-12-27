-- 0357: Výzva k zapnutí upozornění na Přehledu. Odklepnutí si pamatoval jen prohlížeč a jen na 14 dní,
-- takže se hráčům vracela pořád dokola. Teď patří účtu a platí napořád (community/push-prompt.ts).
-- Jen nová tabulka. Musí proběhnout před nasazením kódu: bez ní zapnutí upozornění vrací 500.
CREATE TABLE IF NOT EXISTS push_prompts (
  user_id TEXT PRIMARY KEY,
  -- V kolika různých dnech (pražský čas) hráč výzvu viděl.
  shown_days INTEGER NOT NULL DEFAULT 0,
  last_shown_day TEXT,
  -- dismissed = odklepl ji, enabled = upozornění si někdy zapnul. NULL = zatím nereagoval.
  answer TEXT,
  answered_at TEXT
);
