# Okres Děčín: návrh (2026-12-28)

O okres požádal 28. 12. 2026 nový hráč jako zakladatel. Tentýž den padlo rozhodnutí okres připravit.
Postup je stejný jako u České Lípy (`2026-12-27-okres-ceska-lipa-design.md`), tady je jen to, co je jiné.
Větev `feat/district-decin`, zatím jen localhost. Testing a produkce až na výslovný pokyn.

## Data (migrace `0366_district_decin.sql`)
- 52 obcí. Město Děčín už v databázi je od migrace 0002 (`8867d135-8280-5dbb-9888-2044adb02457`), proto ho migrace jen doplní přes `UPDATE`.
  Počet obyvatel a poloha zůstávají. Na produkci se zajímavosti doplní přes `POST /api/admin/villages/facts`, ostatních 51 obcí přes `seed-data/villages`.
- Zajímavosti obcí jsou z článků na české Wikipedii (obce a jejich památky). Každé číslo a jméno je zpětně ověřené proti článku.
- 500 nejčastějších příjmení z oblastí Děčín, Rumburk a Varnsdorf (prijmeni.cz).
- 30 sponzorů, firmy podle ARES a hospody podle firmy.cz. Názvy jsou krátké a bez města, protože jdou do názvu klubu:
  „FK TOS Varnsdorf Malšovice“ mělo města dvě, teď je to „FK TOS Malšovice“.

## Liga
- Vzor: Okresní přebor Strakonice (`d11cef84-63d2-402d-9c39-960809f5e099`), `seed=2027`.
- 14 obcí, všechny mají v sezóně 2026/27 skutečný fotbalový klub: Varnsdorf, Rumburk, Šluknov, Krásná Lípa, Česká Kamenice, Jílové,
  Jiříkov, Mikulášovice, Velký Šenov, Horní Podluží, Markvartice, Rybniště, Malšovice, Verneřice.
- `villages=dc-varnsdorf,dc-rumburk,dc-sluknov,dc-krasna-lipa,dc-ceska-kamenice,dc-jilove,dc-jirikov,dc-mikulasovice,dc-velky-senov,dc-horni-podluzi,dc-markvartice,dc-rybniste,dc-malsovice,dc-vernerice`
- Město Děčín zůstává volné pro zakladatele.
- Dohnaná kola: sestavy skládá automat zápasu, ne model (stejná odchylka jako u České Lípy).

## Zkouška na localhostu (28. 12., kopie produkce)
| | nejslabší | střed | nejsilnější |
|---|---|---|---|
| Děčín, áčka / U21 | 46 / 32 | 50,5 / 36,5 | 55,5 / 40,5 |
| Strakonice (vzor), áčka / U21 | 43 / 28,5 | 52 / 35 | 61 / 44 |

- Dohnáno 16 kol áčka i U21. Kondice v průměru 99 %, nikdo na nule, zraněných 28 (vzor 37), gólů na zápas 4,8 (ostatní ligy 4,5 až 5).
- Lidem z jiných okresů nic nepřišlo. V textech ligy není nic z jiného kraje.
- `weaken?shift=0&budgetCap=60000` srazil peníze klubů z dohnaných vstupenek.
- Zakladatel: žádost, schválení, účet, klub v Děčíně. Po narovnání síla 50,6, sedmé místo ze 14.
- Druhý hráč: registrace z `/okres/decin` a průvodce v prohlížeči, klub v Rumburku. Převzal nejslabší klub, po narovnání síla 50,5.

## Termín
Další kolo je 4. 1. 2027 v 18:00. Liga má běžet a být dohnaná nejpozději ten den dopoledne, jinak se dožene o kolo víc.

## Otevřené
- Okresní ples: `BALLS` v `ball/invite.ts` Děčín nemá, takže letos pozvánku nedostane. Rozhodne uživatel.
