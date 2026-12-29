# Závazný nákup s pozdějším příchodem hráče

Schváleno uživatelem 29. 12. 2026 („jo“ k návrhu a ke zkoušce na localhostu).

## Co to dělá

- **Nabídka:** volba „Hráč přijde“: hned, k vybranému datu (nejdřív za 7 dní, nejpozději do konce sezóny), nebo po sezóně. Druhá strana může v protinávrhu navrhnout jiný termín.
- **Peníze:** platí se hned po dohodě (celá cena, nebo záloha a týdenní splátky jako dnes). Hráč je od té chvíle kupcův.
- **Do termínu:** hráč trénuje a hraje u prodávajícího a mzdu platí prodávající. Může nastoupit i proti kupci.
- **Závaznost:** kupec ho nestáhne dřív, prodávající ho dřív nevrátí. Do termínu ho nikdo neprodá, nepůjčí, nevymění ani nepropustí.
- **Příchod:** v den termínu se ráno přesune sám, oběma klubům přijde SMS.
- **Riziko:** zraněný přijde zraněný. Když mezitím skončí s fotbalem nebo zmizí, kupci se vrátí všechno, co zaplatil.
- Jen mezi kluby, které vedou lidi. Navíc: hostujícího hráče (jakéhokoli) nejde vyhodit po průšvihu.

## Rozhodnutí při stavbě

- **Model:** hráč zůstane na soupisce prodávajícího s `loan_from_team_id` = kupec a `loan_until` = termín. Mzdy, sestavy, souboje na konci sezóny i zákazy pro hostující tak platí samy. Druh dohody nese `loan_agreements.deal_kind = 'delayed_transfer'`.
- **Smlouvy a kariéra** se mění až při příchodu. Do té doby platí smlouva prodávajícího, takže historie hráče ani „poslední přestupy“ netvrdí, že už je jinde.
- **Procenta a výchovné třetím klubům** a doplacení splátek prodávajícího za téhož hráče se vyřídí až při příchodu. Kdyby obchod padl, nemá se co vracet.
- **Poplatky soutěži** se platí hned jako u každého přestupu; když obchod padne, pokladna je vrátí.
- **Po sezóně** = den po konci sezóny prodávajícího. Termín se denně srovnává s kalendářem (posun rozpisu). Když mezitím začne nová sezóna, přijde hned další ráno.
- **Termín, který při přijetí už nastal**, znamená příchod hned.
- **Nejde spojit** s výměnou hráčů ani s odkupem z hostování.
- **Cena z dotazu** se s pozdějším termínem nepřijme sama, prodávající ji musí potvrdit.
- **Úklid:** denní krok `delayed-arrivals` vyřídí příchody i vrácení peněz. Pozná i hráče, který z klubu odešel jinou cestou.

## Databáze (0369, jen ADD COLUMN)

- `transfer_offers.arrival`, `transfer_offer_events.arrival`: NULL = hned, `season`, nebo `YYYY-MM-DD`.
- `loan_agreements.deal_kind` (`loan` | `delayed_transfer`), `arrives_after_season`, `buyer_fee`, `seller_levy` (odvedené poplatky pro případ vrácení).
