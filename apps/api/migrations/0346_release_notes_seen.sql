-- 0346: Co je nového: poslední přečtený záznam patří účtu, ne prohlížeči. Dřív to držel localStorage,
-- takže odznak „Nové“ svítil na každém zařízení znovu. Hodnota je otisk záznamu „datum|nadpis“.
-- Jen přidaný sloupec. Dokud migrace neproběhne, /api/me/release-notes-seen vrací 500 a odznak se neukáže.
ALTER TABLE users ADD COLUMN release_notes_seen TEXT;
