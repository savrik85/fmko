-- 0353: Liga, která se právě zakládá. Než se vloží všech 14 klubů s hráči, trvá to desítky sekund
-- a další nováček by mezitím převzal rozestavěný klub. Do `setup_until` do ní proto nikdo nesmí;
-- hotové zakládání ho smaže, po spadlém zakládání prostě vyprší. Jen přidávací migrace.
ALTER TABLE leagues ADD COLUMN setup_until TEXT;
