-- 0347: Přestupové nabídky, které trenér už viděl. Dřív si to pamatoval jen prohlížeč (localStorage),
-- takže odznak svítil na každém zařízení znovu. Otisk = stav nabídky, po protinabídce se změní a odznak se vrátí.
-- Jen nová tabulka. Musí proběhnout před nasazením kódu: bez ní odznak nabídek vrací 500.
CREATE TABLE IF NOT EXISTS offers_seen (
  user_id TEXT NOT NULL,
  -- Nabídka (transfer_offers) nebo bid z trhu (transfer_bids), id se nepřekrývají.
  offer_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (user_id, offer_id)
);
