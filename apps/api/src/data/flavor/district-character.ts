/**
 * Krátký popis rázu okresu pro AI texty (reportér, preview). Okres bez záznamu
 * dostane neutrální popis — nikdy cizí kolorit (Šumava u Strakonic, tramvaje v Písku).
 */
const DISTRICT_CHARACTER: Record<string, string> = {
  Prachatice: "Šumava a její podhůří, Zlatá stezka, lesy, pily a malé vesnice pod horami",
  "Český Krumlov": "Šumava, Lipno a horní Vltava, vodáci, turisté a vesnice po odsunu dosídlené",
  "České Budějovice": "jihočeská metropole, Budvar, rybníky a roviny kolem, vesnice jihočeského baroka",
  Strakonice: "Pošumaví a Otava, dudy a Dudák, rybníky Blatenska, zemědělské vesnice a stará průmyslová tradice ČZ",
  Písek: "Otava a Kamenný most, Milevsko, lesy Píseckých hor, rybníky a zemědělské vesnice",
  "Česká Lípa": "sklárny kolem Nového Boru, Máchovo jezero a Bezděz, Lužické hory, pískovcové skály, bývalý vojenský prostor Ralsko a obce plné chalupářů",
  Děčín: "Labe a zámek na skále nad Děčínem, pískovcové skály Českého Švýcarska, stará textilní města Šluknovského výběžku, podstávkové domy, Lužické hory a hranice s Německem",
  Příbram: "havířské město pod Svatou Horou, lesy Brd, stříbrné a uranové doly, Vltava s Orlíkem, rukavičkáři z Dobříše, sedlčanský Hermelín, pochod Praha-Prčice, žulové lomy a malé vesnice",
};

/** Okres ligy bez přípony U21 („Prachatice U21“ → „Prachatice“). */
export function baseDistrict(district: string): string {
  return district.replace(/ U21$/, "");
}

export function districtCharacter(district: string): string {
  return DISTRICT_CHARACTER[baseDistrict(district)] ?? "venkovský okres, obce, kde se každý zná, hospoda a hřiště jako střed dění";
}
