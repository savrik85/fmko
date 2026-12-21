-- Spotřeba Gemini po dnech (lib/gemini-usage.ts). Google zůstatek předplaceného kreditu
-- strojově nedává, hra proto sčítá tokeny z každé odpovědi a v adminu je přepočítá na koruny.
-- 21. 12. 2026 došel kredit a hráči ~6 hodin neodpovídali na SMS, než si toho někdo všiml.
CREATE TABLE IF NOT EXISTS gemini_usage_daily (
  day TEXT NOT NULL,                       -- YYYY-MM-DD v pražském čase
  model TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,        -- odpovědi 200 (účtované)
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0, -- text i přemýšlení, u hlasu zvuk
  failed_calls INTEGER NOT NULL DEFAULT 0,  -- jiné chyby než kredit (neúčtují se)
  credit_errors INTEGER NOT NULL DEFAULT 0, -- HTTP 402: došel předplacený kredit
  last_ok_at TEXT,
  last_credit_error_at TEXT,
  PRIMARY KEY (day, model)
);
