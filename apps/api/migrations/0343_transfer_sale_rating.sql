-- 0343: Hodnocení, věk a pozice hráče v den přestupu. Týdenní přepočet tržních cen (transfers/market-levels.ts)
-- porovnává zaplacenou cenu s hráčem, jaký byl při prodeji: zpětně to přesně zjistit nejde,
-- část růstu hráčů není v training_log.
ALTER TABLE transfer_offers ADD COLUMN rating_at_sale INTEGER;
ALTER TABLE transfer_offers ADD COLUMN age_at_sale INTEGER;
ALTER TABLE transfer_offers ADD COLUMN position_at_sale TEXT;
