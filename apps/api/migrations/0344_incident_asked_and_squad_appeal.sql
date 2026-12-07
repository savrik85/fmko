-- Vyšetřování incidentů: koho se trenér už ptal a výzva v kabině.
-- asked_on: herní den, kdy se trenér hráče na incident poprvé zeptal (i hráče bez tajné role).
--   Z počtu tázaných pozná detail incidentu, že kádr o činu cizího pachatele nic neví.
-- squad_appeal_on: herní den první výzvy k přiznání ve skupinové konverzaci kabiny.
--   Výzva dá pachateli a svědkům jednu šanci ozvat se trenérovi soukromě.
ALTER TABLE club_incident_knowledge ADD COLUMN asked_on TEXT;
ALTER TABLE club_incidents ADD COLUMN squad_appeal_on TEXT;
