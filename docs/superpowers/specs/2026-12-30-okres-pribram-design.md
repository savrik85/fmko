# Okres Příbram: návrh (2026-12-30)

O okres požádali dva hráči, první z nich bude zakladatel. 30. 12. 2026 padlo rozhodnutí okres otevřít.
Postup je stejný jako u České Lípy a Děčína (`2026-12-27-okres-ceska-lipa-design.md`, `2026-12-28-okres-decin-design.md`), tady je jen to, co je jiné.
Větev `feat/district-pribram`. Testing a produkce až na výslovný pokyn.

## Data (migrace `0371_district_pribram.sql`)
- 120 obcí, žádná v databázi ještě není. Zajímavosti jsou z článků na české Wikipedii (stažené po 40 titulech, víc naráz Wikipedie odmítá).
  Každé číslo a jméno je zpětně ověřené proti článku. Pivovary Fenik a Piviš jsou z firmy.cz.
- 500 nejčastějších příjmení z okresu (prijmeni.cz).
- 30 sponzorů, firmy podle ARES a hospody podle firmy.cz. Názvy do 14 znaků a bez města.
- Na produkci jdou data přes administraci (`seed-data`, potom `villages/facts`), ne migrací.

## Liga
- Vzor: Okresní přebor Strakonice (`d11cef84-63d2-402d-9c39-960809f5e099`), `seed=2027`.
- 14 obcí se skutečným klubem v sezóně 2026/27: Dobříš, Sedlčany, Březnice, Jince, Milín, Nový Knín, Bohutín, Stará Huť,
  Kosova Hora, Petrovice, Dublovice, Višňová, Obecnice, Podlesí.
- `villages=pb-dobris,pb-sedlcany,pb-breznice,pb-jince,pb-milin,pb-novy-knin,pb-bohutin,pb-stara-hut,pb-kosova-hora,pb-petrovice,pb-dublovice,pb-visnova,pb-obecnice,pb-podlesi`
- Město Příbram zůstává volné pro zakladatele.
- Dohnaná kola: sestavy skládá automat zápasu, ne model (stejná odchylka jako u předchozích okresů).
- Soupeři na trhu (`virtual-teams.ts`) jsou jen z okresů, které ve hře nejsou: Beroun, Benešov, Plzeň-jih, Rokycany, Praha-západ.
