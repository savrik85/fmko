-- Smí registrace po zaplnění přeboru sama založit III. třídu? Výchozí ne, povoluje správce po okresech.
ALTER TABLE district_registrations ADD COLUMN lower_league_open INTEGER NOT NULL DEFAULT 0;
