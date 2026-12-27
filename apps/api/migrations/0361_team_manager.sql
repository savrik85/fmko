-- Vedoucí mužstva (role `team_manager`). Sloupec staff_members.role má CHECK s pevným výčtem rolí
-- a přestavba tabulky na produkci je zbytečné riziko (cizí klíče úkolů a skautů). Role, které výčet
-- nezná, proto leží v extra_role a `role` je u nich NULL. Čte se vždy přes staff/staff-role.ts.
ALTER TABLE staff_members ADD COLUMN extra_role TEXT;
CREATE UNIQUE INDEX idx_staff_extra_slot ON staff_members(team_id, extra_role) WHERE team_id IS NOT NULL AND extra_role IS NOT NULL;
