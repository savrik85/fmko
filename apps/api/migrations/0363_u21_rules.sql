-- 0363: Peníze U21 v sazebníku soutěže (2026-12-28). Jen přidává.
-- Sloupce musí být v databázi DŘÍV než kód: buildRules skládá INSERT z klíčů DEFAULT_RULES.
--   u21_reward_pct        podíl odměn za umístění U21 z odměn dospělých, v procentech
--   u21_minutes_pot       prémie za minuty hráčů do 18 let na ligu a sezónu, v Kč
--   u21_cup_win_bonus     prémie za výhru v poháru U21, v Kč (použije ji až pohár U21)
--   u21_district_coaches  počet okresních trenérů U21 (použijí ho až okresní trenéři)
ALTER TABLE competition_rules ADD COLUMN u21_reward_pct INTEGER NOT NULL DEFAULT 10;
ALTER TABLE competition_rules ADD COLUMN u21_minutes_pot INTEGER NOT NULL DEFAULT 0;
ALTER TABLE competition_rules ADD COLUMN u21_cup_win_bonus INTEGER NOT NULL DEFAULT 0;
ALTER TABLE competition_rules ADD COLUMN u21_district_coaches INTEGER NOT NULL DEFAULT 1;
