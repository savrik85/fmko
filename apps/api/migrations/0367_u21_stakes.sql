-- O co se v sezóně v U21 hraje: postup a sestup podle její vlastní tabulky a odměny za umístění.
-- Zapíná to založení nové sezóny (season-rollover.ts). Rozehraná sezóna zůstane na nule a doběhne po starém:
-- U21 jde s áčkem a peníze za ni nikdo nedostane.
ALTER TABLE seasons ADD COLUMN u21_stakes INTEGER NOT NULL DEFAULT 0;
