-- 0342: Dotaz na cenu hráče (transfers/price-inquiry.ts) a reakce hráče na nabídku
-- (transfers/player-offer-reaction.ts).
--
-- Dotaz je nezávazná otázka „prodáš ho a za kolik?“. Prodávající odpoví „neprodám“, „prodám za X“
-- (cena platí 48 hodin: nabídka za ni projde hned) nebo „pošli nabídku“. AI kluby odpovídají samy.
-- Kluby jsou A-týmy (mateřský klub i u hráče z U21). Bez cizích klíčů a bez kaskády, jako kniha
-- nabídek: záznam přežije odchod hráče i smazání týmu.
CREATE TABLE IF NOT EXISTS transfer_inquiries (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  buyer_team_id TEXT NOT NULL,
  seller_team_id TEXT NOT NULL,
  -- pending | answered | expired | cancelled (hráč mezitím odešel)
  status TEXT NOT NULL DEFAULT 'pending',
  -- not_for_sale | price | make_offer
  answer TEXT,
  quoted_price INTEGER,
  quote_expires_at TEXT,
  -- Nabídka, která prošla za citovanou cenu.
  quote_offer_id TEXT,
  -- Zájem hráče o přestup 0–3 v době dotazu.
  player_interest INTEGER,
  -- Kdy odpoví AI klub (lidský klub odpovídá sám do expires_at).
  reply_due_at TEXT,
  -- Kdy se o dotazu hráč doslechne a napíše trenérovi; NULL = nedoslechne se.
  player_reaction_due_at TEXT,
  player_reacted INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  answered_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_transfer_inquiries_seller ON transfer_inquiries(seller_team_id, status);
CREATE INDEX IF NOT EXISTS idx_transfer_inquiries_buyer ON transfer_inquiries(buyer_team_id, created_at);
CREATE INDEX IF NOT EXISTS idx_transfer_inquiries_player ON transfer_inquiries(player_id, buyer_team_id, created_at);

-- Hráč se o nabídce na sebe dozví a sám napíše trenérovi (lidský klub). NULL = nepíše
-- (starší nabídky, hostování, AI klub).
ALTER TABLE transfer_offers ADD COLUMN player_reaction_due_at TEXT;
ALTER TABLE transfer_offers ADD COLUMN player_reacted INTEGER NOT NULL DEFAULT 0;

-- Pivo pro známého z jiného klubu (transfers/courting.ts): hráč z mého kádru vezme známého z cizího
-- klubu na pivo a přemlouvá ho. Na 14 dní pak víc stojí o nabídku mého klubu. Bez cizích klíčů.
CREATE TABLE IF NOT EXISTS player_courting (
  id TEXT PRIMARY KEY,
  -- Klub (A-tým), který pozval.
  team_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  -- Hráč z mého kádru, přes kterého se znají.
  via_player_id TEXT NOT NULL,
  boost_until TEXT NOT NULL,
  -- Doslechl se o tom jeho trenér.
  leaked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_player_courting_player ON player_courting(player_id, team_id, created_at);
