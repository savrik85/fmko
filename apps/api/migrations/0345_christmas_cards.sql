-- 0345: Vánoční stránka (web /vanoce): komu se už ukázala, co si kdo přeje od Ježíška a jaký dárek dostal klub.
-- Jeden řádek na účet a rok. Řádek = stránka se ukázala, wish = NULL, dokud hráč nic nenapsal.
-- Jen nové tabulky. Musí proběhnout před nasazením kódu: christmas_gifts čte i Trenérská škola.
CREATE TABLE IF NOT EXISTS christmas_cards (
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  -- Klub, který hráč vedl, když přání poslal.
  team_id TEXT,
  wish TEXT,
  shown_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  wished_at TEXT,
  PRIMARY KEY (user_id, year)
);

-- Dárek od Ježíška pro klub. Řádek = dárek doručený na Štědrý den (SMS), opened_at = rozbalený.
-- Obsah se losuje až při rozbalení, do té doby je kind až effect NULL (christmas/gifts.ts).
CREATE TABLE IF NOT EXISTS christmas_gifts (
  team_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  delivered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  opened_at TEXT,
  -- cash | equipment | stadium | course
  kind TEXT,
  -- Klíč vybavení nebo stavby a úroveň, kterou klub dostal.
  item TEXT,
  level INTEGER,
  -- Kolik by to klub stálo v Kč. U kurzu NULL, cena záleží na tom, který si trenér vybere.
  value INTEGER,
  title TEXT,
  detail TEXT,
  effect TEXT,
  -- Kdy trenér kurz zdarma použil.
  used_at TEXT,
  PRIMARY KEY (team_id, year)
);
