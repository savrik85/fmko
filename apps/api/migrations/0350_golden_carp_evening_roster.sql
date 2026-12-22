-- O zlatého kapra: na každý zápas dne jiná sestava z celého kádru.
-- JSON {keeper, fours, bench}; NULL = večer nastoupí stejní hráči jako v poledne. Sloupec roster_locked_at se už nepoužívá.
ALTER TABLE golden_carp_entries ADD COLUMN evening_roster TEXT;
