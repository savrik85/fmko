import { REGISTRATION_DISTRICTS } from "@okresni-masina/shared";

/** Obsah úvodní stránky, který potřebuje server (strukturovaná data) i prohlížeč. */

/** `full` = okres nové kluby nepřijímá, `closed` = je to proto, že ho správce zavřel. */
export type LandingDistrict = { name: string; managers: number; founderFree: boolean; full: boolean; closed: boolean };
export type LandingData = {
  districts: LandingDistrict[];
  results: Array<{ home: string; homeId?: string; away: string; awayId?: string; homeScore: number; awayScore: number; league: string; at: string }>;
  headlines: Array<{ headline: string; league: string }>;
};

export const LANDING_TITLE = "Prales: český fotbalový manažer z tvého okresu zdarma";
export const LANDING_DESCRIPTION = "Založ klub ve své obci a hraj okresní ligu proti sousedům. Online fotbalový manažer v češtině, zdarma, v mobilu i na počítači. Stačí pár minut denně.";

/** Popisek okresu ve výběru nad mapou. */
export function managersLabel(d: LandingDistrict): string {
  if (d.closed) return d.managers === 0 ? "zatím zavřeno" : "registrace zavřená";
  if (d.full) return "plno";
  if (d.managers === 0) return "zatím volný";
  return `${d.managers} ${d.managers === 1 ? "manažer" : d.managers < 5 ? "manažeři" : "manažerů"}`;
}

/** Okresy, kde se už hraje, jako věta. Zavřený okres bez lidí mezi ně nepatří. Bez dat (výpadek při sestavení webu) se obejde bez výčtu. */
function districtsAnswer(districts: readonly LandingDistrict[]): string {
  const rest = "Každý další okres v republice může otevřít ten, kdo se v něm přihlásí první.";
  if (districts.length === 0) return `Zatím hlavně na jihu Čech a v Praze. ${rest}`;
  const names = districts.filter((d) => !d.closed || d.managers > 0).map((d) => d.name).sort((a, b) => a.localeCompare(b, "cs"));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} a ${names[names.length - 1]}`;
  return `Otevřené okresy: ${list}. Zbylých ${REGISTRATION_DISTRICTS.length - names.length} čeká. ${rest}`;
}

export function landingQuestions(districts: readonly LandingDistrict[]): Array<readonly [string, string]> {
  return [
    ["Kolik to stojí?", "Nic. Hraje se v prohlížeči na mobilu i na počítači a nic se neinstaluje."],
    ["V čem je to jiné než jiní fotbaloví manažeři?", "Nevedeš slavný klub s miliony. Začínáš v okrese, kde hráči chodí do práce, omlouvají se ti přes SMS a po zápase sedí v hospodě. Soupeři jsou z obcí kolem tebe."],
    ["Kolik času to chce?", "Pár minut denně. Ligové kolo se hraje dvakrát týdně v 18:00. Být u toho nemusíš, sestavu nastavíš předem a záznam si pustíš, kdy se ti to hodí."],
    ["Můžu hrát sám?", "Ano. Volné kluby v lize vedou počítačoví trenéři. Kamarády pozveš, až se ti bude chtít, a každý dostane vlastní klub."],
    ["Ve kterých okresech se hraje?", districtsAnswer(districts)],
    ["Jsou ty kluby skutečné?", "Obce, příjmení i místní firmy jsou skutečné. Hráči, jejich povahy a výsledky vznikají až ve hře, nejsou to soupisky opravdových klubů."],
  ];
}
