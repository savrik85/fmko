/** Jména výběrů: každá liga dostane při založení místní název a ten jí zůstane i do dalších sezón. */

/** Skutečná místa, řemesla a pověsti okresu. Okres, který tu není, dostane neutrální název, nikdy cizí kraj. */
export const SQUAD_NAMES: Record<string, readonly string[]> = {
  Prachatice: ["Zlatá stezka", "Šumavští soumaři", "Boubínský prales", "Lenorští skláři", "Lhenické třešně", "Pramen Vltavy"],
  Praha: ["Pražský orloj", "Chodovští kmeti", "Smíchovští sládci", "Žižkovští bohémové", "Podolští veslaři", "Pražští vodníci"],
  "České Budějovice": ["Koněspřežka", "Černá věž", "Zbudovští sedláci", "Lišovští truhláři", "Rudolfovští havíři", "Kopeckého loutky"],
  "Český Krumlov": ["Krumlovští medvědi", "Čertova stěna", "Pětilistá růže", "Rožmberští rytíři", "Vyšebrodští mniši", "Vltavští vodáci"],
  Strakonice: ["Strakoničtí dudáci", "Blatenské růže", "Vodňanští rybáři", "Strakonické fezy", "Švanda dudák"],
  Písek: ["Kamenný most", "Otavští zlatokopové", "Milevské maškary", "Putimští četníci", "Protivínští krokodýli", "Písecké hory"],
  Příbram: ["Březohorští havíři", "Jinečtí trilobiti", "Rukavičkáři z Dobříše", "Sedlčanští sýraři", "Český Meran", "Brdský Fabián"],
  "Česká Lípa": ["Kamenné varhany", "Novoborští skláři", "Vlkové z Kvítkova", "Strašní lesů páni", "Bezdězští rytíři", "Zákupští císaři"],
};

export const localNames = (district: string): readonly string[] => SQUAD_NAMES[district] ?? [`Stará garda ${district}`];

const isSameName = (a: string, b: string) => a.toLocaleLowerCase("cs") === b.toLocaleLowerCase("cs");

export interface NamedLeague {
  id: string;
  district: string;
  /** Pod jakým názvem výběr ligy hrál naposled. */
  last: string | null;
}

/** Název pro výběr každé ligy: ten z minula, jinak první volný z okresu. Ligy vybírají v pořadí, v jakém přijdou. */
export function assignNames(leagues: readonly NamedLeague[]): Map<string, string> {
  const names = new Map<string, string>();
  const isFree = (name: string) => ![...names.values()].some((taken) => isSameName(taken, name));
  for (const l of leagues) if (l.last && isFree(l.last)) names.set(l.id, l.last);
  for (const l of leagues) {
    if (names.has(l.id)) continue;
    const local = localNames(l.district);
    let name = local.find(isFree);
    for (let n = 2; !name; n++) name = [`${local[0]} ${n}`].find(isFree);
    names.set(l.id, name);
  }
  return names;
}
