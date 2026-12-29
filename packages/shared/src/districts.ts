// Okresy pro žádost o personalizaci; nezávislé na tom, zda už mají herní data.
export const REGISTRATION_DISTRICTS = [
  "Benešov",
  "Beroun",
  "Blansko",
  "Brno-město",
  "Brno-venkov",
  "Bruntál",
  "Břeclav",
  "Česká Lípa",
  "České Budějovice",
  "Český Krumlov",
  "Děčín",
  "Domažlice",
  "Frýdek-Místek",
  "Havlíčkův Brod",
  "Hodonín",
  "Hradec Králové",
  "Cheb",
  "Chomutov",
  "Chrudim",
  "Jablonec nad Nisou",
  "Jeseník",
  "Jičín",
  "Jihlava",
  "Jindřichův Hradec",
  "Karlovy Vary",
  "Karviná",
  "Kladno",
  "Klatovy",
  "Kolín",
  "Kroměříž",
  "Kutná Hora",
  "Liberec",
  "Litoměřice",
  "Louny",
  "Mělník",
  "Mladá Boleslav",
  "Most",
  "Náchod",
  "Nový Jičín",
  "Nymburk",
  "Olomouc",
  "Opava",
  "Ostrava-město",
  "Pardubice",
  "Pelhřimov",
  "Písek",
  "Plzeň-jih",
  "Plzeň-město",
  "Plzeň-sever",
  "Praha",
  "Praha-východ",
  "Praha-západ",
  "Prachatice",
  "Prostějov",
  "Přerov",
  "Příbram",
  "Rakovník",
  "Rokycany",
  "Rychnov nad Kněžnou",
  "Semily",
  "Sokolov",
  "Strakonice",
  "Svitavy",
  "Šumperk",
  "Tábor",
  "Tachov",
  "Teplice",
  "Trutnov",
  "Třebíč",
  "Uherské Hradiště",
  "Ústí nad Labem",
  "Ústí nad Orlicí",
  "Vsetín",
  "Vyškov",
  "Zlín",
  "Znojmo",
  "Žďár nad Sázavou"
] as const;

/** Co nový klub v okrese čeká. */
export interface DistrictStart {
  /** `join` = klub převezme místo v lize, která už je; ostatní = založí se nová. */
  mode: "join" | "new_league" | "new_league_preseason";
  /** Liga začne hrát až s novou sezónou: termín posledního kola té běžící (ISO). Null = hraje se hned. */
  startsAfter: string | null;
}

export interface RegistrationDistrict {
  name: string;
  status: "available" | "preparing" | "ready";
  /** Připravený okres bez zakladatele a bez lidských klubů: první hráč v něm povede ligu. */
  founderFree: boolean;
  /** Připravený okres, který nové kluby nepřijímá: liga je plná, nebo ho správce zavřel. */
  full?: boolean;
  /** Nové kluby nepřijímá, protože ho správce zavřel. Liga v něm být plná nemusí, okres může být i prázdný. */
  closed?: boolean;
  /** Kolik nových klubů se do okresu ještě vejde (null = neznámé nebo okres není připravený). */
  freeSlots?: number | null;
  /** Lidští manažeři v okrese. */
  managers?: number;
  /** Co nový klub v připraveném okrese čeká. Null = neví se, nebo okres nové kluby nepřijímá. */
  start?: DistrictStart | null;
}
