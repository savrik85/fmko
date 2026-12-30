/**
 * Věty zpráv o přestupech ve Zpravodaji.
 *
 * Jméno hráče stojí vždy v prvním pádě a klub jen za slovem „tým“ (z týmu X, do týmu X),
 * v závorce nebo jako podmět v přítomném čase. Šablony nemají skloňovadlo a dřív z nich
 * vycházelo „rozhodlo se uvolnit Jan Novák“ nebo „míří do Dynamo Blatná“.
 *
 * Titulek se objevuje i v souhrnu přestupů na zdi, musí proto dávat smysl i sám.
 */

import { ARRIVAL_AFTER_SEASON, dayInWords } from "@okresni-masina/shared";
import { districtPoolFor, type DistrictPool } from "../data/flavor/district-pool";
import { czechList } from "./swap-players";

export interface TransferNewsData {
  playerName: string;
  playerAge: number;
  playerPosition: string;
  teamName: string;
  fromTeamName?: string;
  toTeamName?: string;
  fee?: number;
  /** Hráči, kteří šli opačným směrem. U výměny je cena jen doplatek. */
  swapPlayerNames?: string[];
  reason?: string;
  isCrossDistrict?: boolean;
  /** Koupený hráč přijde později: "season", nebo den YYYY-MM-DD. Do té doby hraje za `fromTeamName`. */
  arrival?: string | null;
}

export interface NewsText { headline: string; body: string }

type Pick = <T>(arr: readonly T[]) => T;

const HUMOR_POOL: DistrictPool<string> = {
  core: [
    "Prý mu slíbili, že bude kopat penalty.",
    "Přestupová bomba otřásla okresním fotbalem.",
    "V hospodě se o ničem jiném nemluví.",
    "Trenér si mne ruce.",
    "Fanoušci jsou nadšení, oba dva.",
    "Přestup století! No, alespoň tohoto měsíce.",
    "Dres mu šijou na míru. Tedy, svlékají ze starého hráče.",
    "Papíry podepsal, teď jen aby si zapamatoval jméno klubu.",
    "Údajně rozhodla nabídka lepšího čísla na dresu.",
    "Podpis se zdržel, protože nikdo neměl propisku.",
    "První otázka v nové kabině zněla, kdo tady vybírá na pivo.",
    "Kopačky si přivezl vlastní, tkaničky mu půjčili.",
    "Bývalí spoluhráči mu popřáli hodně štěstí a poprosili o vrácení dresu.",
    "Prý se nejdřív ptal na sprchy a až potom na prémie.",
    "Na prvním tréninku si spletl kabinu. Na druhém už ne.",
    "Maminka prý smlouvu četla třikrát.",
    "Obě strany mluví o spokojenosti, hospodský taky.",
    "Hráč slíbil, že nechá na hřišti všechno. Hlavně ať nenechá doma kopačky.",
    "Jednání trvalo tak dlouho, že mezitím vychladla káva i řízky.",
    "Tleskalo se vestoje. Židle totiž nestačily.",
  ],
  prachatice: [
    "Spoluhráči mu na rozloučenou koupili klobásu.",
    "Říká se, že rozhodla nabídka domácího guláše po zápase.",
    "Prý se rozhodoval mezi fotbalem a hasičema. Zvítězil míč.",
    "Slavnostní podpis proběhl v místní hospodě za přítomnosti výčepní.",
    "Přestupní papíry podepsal na kapotě traktoru.",
    "Ruku na to si plácli u pípy, zbytek dořešili na pivním tácku.",
    "Prý ho zlákala nabídka, že bude po zápase první u kotle s gulášem.",
    "Na rozloučenou mu myslivci nabalili zvěřinu na cestu.",
    "O přestupu věděli u pumpy v Netolicích dřív než hráč sám.",
    "Trenér si ho prý vyhlídl na pouti mezi kolotočem a střelnicí.",
    "Na první trénink ho dovezl autobus z Vimperka, zpátky už ho vezl kapitán.",
    "Podpis zapili pod Libínem a dolů šli opatrně.",
  ],
  praha: [
    "Podpis proběhl v kavárně na Vinohradech.",
    "Dojednalo se to prý cestou tramvají, mezi Andělem a Národní.",
    "Za ty peníze si v Praze koupíš tak měsíc nájmu.",
    "Fanoušci to řešili hlavně v komentářích pod příspěvkem klubu.",
    "Detaily doladili v metru na céčku, než jim ujela zastávka.",
    "Podpis stihli mezi dvěma zastávkami tramvaje na Smíchov.",
    "Smlouvu podepsal na mobilu ve frontě na kávu.",
    "Prý rozhodlo hlavně to, že to má blíž na metro.",
    "Na první trénink dorazil na sdílené koloběžce.",
    "Oslavilo se to na náplavce, dokud nezačalo foukat.",
    "Místo k parkování ve smlouvě není. Zkoušel to.",
  ],
  budejovice: [
    "Podepsalo se na náměstí u kašny a zapilo o dva domy dál.",
    "Prý rozhodlo, že to má na trénink po cyklostezce podél Malše.",
    "O přestupu se mluvilo i ve frontě na párek u nádraží.",
    "Detaily doladili na lavičce pod Černou věží.",
    "Na první trénink ho svezl trolejbus a hned druhý den chodil včas.",
    "Ruku na to si dali na soutoku. Nikdo do vody nespadl.",
  ],
  strakonice: [
    "Podepsalo se pod hradem a dudy k tomu nehrály, ale skoro.",
    "Prý rozhodlo, že nový klub má hřiště blíž k Otavě.",
    "Na první trénink přijel na staré čezetě a slyšeli ho všichni.",
    "Smlouvu si nesl v tašce s pstruhem. Papír to přežil.",
    "O přestupu se debatovalo na Velkém náměstí celé dopoledne.",
    "Ruku na to si plácli u piva, pivo bylo místní.",
  ],
  ceskaLipa: [
    "Podepsalo se u piva z Cvikova a přiťuklo se broušeným sklem.",
    "Prý rozhodlo, že to má na trénink blíž než na směnu v Dubicích.",
    "Na první trénink přijel rovnou z noční ve sklárně.",
    "Ruku na to si dali pod Bezdězem. Nahoru se nikomu nechtělo.",
    "Detaily doladili na tribuně mimoňského závodiště. Na koně si nikdo nevsadil.",
    "O přestupu se mluvilo i na náměstí v České Lípě, hlavně ve frontě na kávu.",
  ],
  decin: [
    "Podepsalo se na nábřeží v Děčíně a smlouvu jim málem vzal vítr.",
    "Prý rozhodlo, že to má na trénink blíž než do práce za hranice.",
    "Na první trénink přijel vlakem přes Jedlovou a jen o hodinu později.",
    "Ruku na to si plácli u piva z Varnsdorfu.",
    "Detaily doladili cestou na Sněžník. Nahoře už bylo hotovo.",
    "O přestupu se mluvilo i ve frontě na lodičky v Hřensku.",
  ],
  pribram: [
    "Podepsalo se pod Svatou Horou, kdyby to náhodou nevyšlo.",
    "Prý rozhodlo, že to má na trénink blíž než na autobus do Prahy.",
    "Na první trénink přišel pěšky. Bral to jako přípravu na pochod do Prčic.",
    "Ruku na to si plácli u piva z Podlesí.",
    "Detaily doladili na procházce v Brdech. Málem nenašli cestu zpátky.",
    "O přestupu se mluvilo i na náměstí v Sedlčanech, hlavně ve frontě na sýr.",
  ],
};

const HUMOR_YOUNG_POOL: readonly string[] = [
  "Mladá krev! Snad vydrží aspoň do konce sezóny.",
  "Prý ho doporučil učitel tělocviku.",
  "Spoluhráči se těší, konečně někdo, kdo poběží místo nich.",
  "Mládí vpřed! A hlavně na tréninky.",
  "Starší spoluhráči mu hned ukázali, kdo nosí míče.",
  "Na soupisce je nejmladší, v běhu první.",
  "Tátovi volal dřív než trenérovi.",
  "Energie má na rozdávání, brát si ji budou hlavně záložníci.",
];

const HUMOR_OLD_POOL: readonly string[] = [
  "Zkušenosti k nezaplacení. Tedy, zaplatilo se trochu.",
  "Říká se mu okresní Maldini.",
  "Kolena sice vrzou, ale hlava to pořád má.",
  "Veterán, který viděl víc kabin než většina správců.",
  "Přišel s vlastní masážní emulzí.",
  "Rozcvičku začíná o deset minut dřív než ostatní. Potřebuje ji.",
  "Pamatuje i trenéry, na které se už zapomnělo.",
  "Běhá míň, zato vždycky tam, kam má.",
];

function humorFor(age: number, district: string | undefined, pick: Pick): string {
  const core = districtPoolFor(HUMOR_POOL, district);
  if (age > 0 && age <= 22) return pick([...core, ...HUMOR_YOUNG_POOL]);
  if (age >= 33) return pick([...core, ...HUMOR_OLD_POOL]);
  return pick(core);
}

const POSITION_LABEL: Record<string, string> = { GK: "brankář", DEF: "obránce", MID: "záložník", FWD: "útočník" };

/** „ (24, záložník)“. Návrat z hostování věk ani post nemá, tam se závorka vynechá. */
function about(d: TransferNewsData): string {
  const parts = [d.playerAge > 0 ? String(d.playerAge) : "", POSITION_LABEL[d.playerPosition] ?? d.playerPosition].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

const crowns = (amount: number): string => `${amount.toLocaleString("cs")} Kč`;

function released(d: TransferNewsData, pick: Pick): NewsText {
  const p = d.playerName, t = d.teamName, who = `${p}${about(d)}`;
  const reason = d.reason ?? pick([
    "Důvody klub neuvedl.",
    "Obě strany mluví o dohodě a víc neřeknou.",
    "V kabině se o tom mluví potichu.",
    "Klíče od skříňky už vrátil.",
    "Dres nechal vyprat a složený na lavičce.",
    "Rozloučení proběhlo rychle a bez projevů.",
    "Na rozloučenou zaplatil rundu. Nebo ji aspoň slíbil.",
  ]);
  return {
    headline: pick([
      `${p} je volný hráč`,
      `${p} končí v týmu ${t}`,
      `${t}: v kádru už není ${p}`,
      `Rozloučení v kabině, odchází ${p}`,
      `${p} si balí kopačky (${t})`,
      `Smlouva ukončena: ${p}`,
    ]),
    body: `${pick([
      `V týmu ${t} skončil ${who}.`,
      `${who} už do kádru týmu ${t} nepatří.`,
      `Kabinu týmu ${t} opouští ${who}.`,
      `Soupiska týmu ${t} je kratší o jedno jméno. Odchází ${who}.`,
      `${who} a jeho klub jdou od sebe. Naposledy nosil dres týmu ${t}.`,
    ])} ${reason} ${pick([
      "Je teď volný hráč.", "Kdo ho chce, může volat, je volný.", "Nový klub zatím nemá.", "Teď je volný a čeká, kdo se ozve.",
    ])}`,
  };
}

function signed(d: TransferNewsData, humor: string, pick: Pick): NewsText {
  const p = d.playerName, t = d.teamName, who = `${p}${about(d)}`;
  return {
    headline: pick([
      `${p} podepsal, nový klub je ${t}`,
      `${t} má posilu: ${p}`,
      `Nová tvář v kabině: ${p} (${t})`,
      `${p} jde do týmu ${t}`,
      `${p} už není volný, bere ho ${t}`,
      `Z volných hráčů do sestavy? ${p} míří do týmu ${t}`,
    ]),
    body: `${pick([
      `Smlouvu s týmem ${t} podepsal ${who}.`,
      `${who} byl bez klubu, teď patří do týmu ${t}.`,
      `Kádr týmu ${t} se rozšiřuje. Přichází ${who}.`,
      `${who} si vybral, nový dres dostane v týmu ${t}.`,
      `Na soupisce týmu ${t} přibylo jméno: ${who}.`,
    ])} ${humor}`,
  };
}

function quit(d: TransferNewsData, pick: Pick): NewsText {
  const p = d.playerName, t = d.teamName;
  const age = d.playerAge > 0 ? ` (${d.playerAge})` : "";
  return {
    headline: pick([
      `${p} přestal chodit na tréninky`,
      `${p} s fotbalem končí`,
      `${p} pověsil kopačky na hřebík`,
      `Skříňka je prázdná, ${p} už nepřijde`,
      `${t} přichází o hráče: ${p}`,
    ]),
    body: `${pick([
      `Kádr týmu ${t} je o jednoho menší. ${p}${age} přestal docházet a na zprávy neodpovídá.`,
      `${p}${age} se v kabině týmu ${t} už neukáže.`,
      `Nejdřív jeden trénink, pak druhý a pak už nic. ${p}${age} v týmu ${t} skončil.`,
      `Trenér čekal, spoluhráči volali. ${p}${age} se rozhodl, že za tým ${t} už hrát nebude.`,
    ])} ${d.reason ?? pick(QUIT_REASONS)}`,
  };
}

/** Proč hráč s nízkou morálkou a bez vztahu ke klubu skončil sám od sebe. */
export const QUIT_REASONS: readonly string[] = [
  "Prý ho to nebaví.",
  "Spoluhráči říkají, že má jiné priority.",
  "Dres vrátil v igelitce na klice kabiny.",
  "Důvod řekl jen hospodskému a ten mlčí.",
  "Podle kamarádů už to v sobě nosil delší dobu.",
  "V kabině to prý čekali všichni kromě trenéra.",
  "Na otázku proč jen pokrčil rameny.",
];

/** Dohodnutý přestup, ale hráč přijde až později: do té doby dál hraje za starý klub. */
function boughtForLater(d: TransferNewsData, arrival: string, price: string, pick: Pick): NewsText {
  const p = d.playerName, who = `${p}${about(d)}`;
  const from = d.fromTeamName ?? d.teamName, to = d.toTeamName ?? d.teamName;
  const afterSeason = arrival === ARRIVAL_AFTER_SEASON;
  const day = afterSeason ? "" : dayInWords(arrival);
  return {
    headline: afterSeason
      ? pick([`${p} mění klub, ale až po sezóně`, `Dohodnuto dopředu: ${p} jde po sezóně do týmu ${to}`, `${to} má posilu na příští sezónu: ${p}`])
      : pick([`${p} mění klub, ale ještě ne hned`, `Dohodnuto dopředu: ${p} jde do týmu ${to}`, `${to} má posilu, musí si na ni ale počkat: ${p}`]),
    body: `${pick([
      `${who} je hráčem týmu ${to}, sezónu ale ${afterSeason ? "dohraje" : "zatím hraje dál"} za tým ${from}.`,
      `Kluby ${from} a ${to} se dohodly, stěhovat se ale zatím nebude. ${who} hraje dál za tým ${from}.`,
      `Smlouva je podepsaná, dres zatím zůstává. ${who} patří týmu ${to} a hraje za tým ${from}.`,
    ])}${price} ${afterSeason
      ? pick(["Stěhování přijde na řadu po poslední sezónní děkovačce.", "Nový dres si oblékne po sezóně.", "Do nové kabiny vejde po sezóně."])
      : pick([`Do nové kabiny vejde ${day}.`, `Nový dres si oblékne ${day}.`, `Stěhování má v kalendáři na ${day}.`])} ${pick([
      "Jestli se do té doby potkají na hřišti, bude na co koukat.",
      "V kabině si z něj dělají legraci, že hraje sám proti sobě.",
      "Na rozloučenou má slíbenou rundu, jen se zatím neví kdo komu.",
      "Kopačky si zatím nechává u staré lavičky.",
    ])}`,
  };
}

function completed(d: TransferNewsData, humor: string, pick: Pick): NewsText {
  const p = d.playerName, who = `${p}${about(d)}`;
  const from = d.fromTeamName ?? d.teamName, to = d.toTeamName ?? d.teamName;
  const swap = d.swapPlayerNames ?? [];

  // U výměny je částka jen doplatek, ne cena hráče. Napsat „za 10 Kč“ by
  // z vyrovnaného obchodu udělalo výprodej.
  const swapLine = swap.length > 0
    ? ` Opačným směrem ${swap.length > 1 ? "jdou" : "jde"} ${czechList(swap)}${d.fee ? `, k tomu doplatek ${crowns(d.fee)}` : ""}.`
    : "";
  const price = swap.length === 0 && d.fee ? ` ${pick([`Cena: ${crowns(d.fee)}.`, `Kluby si plácly na ${crowns(d.fee)}.`, `Z účtu na účet šlo ${crowns(d.fee)}.`, `Stál ${crowns(d.fee)}.`])}` : "";

  if (d.arrival) return boughtForLater(d, d.arrival, price, pick);
  if (d.isCrossDistrict) {
    return {
      headline: pick([
        `Posila z jiného okresu: ${p} jde do týmu ${to}`,
        `${p} mění okres, nově hraje za ${to}`,
        `${to} loví za hranicemi okresu: ${p}`,
        `Přes hranice okresu: ${p} míří do týmu ${to}`,
      ]),
      body: `${pick([
        `Z týmu ${from} přichází až z jiného okresu ${who}. Nový klub: ${to}.`,
        `${who} opouští tým ${from} i celý okres. Čeká ho tým ${to}.`,
        `Skauti týmu ${to} nezůstali doma a přivezli jméno odjinud: ${who}, dosud ${from}.`,
      ])}${price}${swapLine} ${pick([
        "Uvidíme, jestli si v novém prostředí zvykne.",
        "Na trénink to bude mít dál, na zápasy taky.",
        "Místní zatím zkoušejí, jestli mluví stejně.",
        "V hospodě se ptají, jaké pivo se pije tam u nich.",
        "První zápas ukáže, jak daleko od sebe ty dva okresy jsou.",
      ])}`,
    };
  }
  if (swap.length > 0) {
    return {
      headline: pick([
        `Výměna hráčů: ${p} jde do týmu ${to}`,
        `Kus za kus: ${p} míří do týmu ${to}`,
        `${from} a ${to} si vyměňují hráče`,
        `Výměnný obchod, ${p} má nový klub: ${to}`,
      ]),
      body: `${pick([
        `${from} a ${to} si vyměňují hráče. Do týmu ${to} míří ${who}.`,
        `Peníze šly stranou, vyměňovali se lidi. ${who} odchází z týmu ${from} a obléká dres týmu ${to}.`,
        `Trenéři si sedli a dohodli výměnu. ${who} jde z týmu ${from} do týmu ${to}.`,
      ])}${swapLine} ${humor}`,
    };
  }
  return {
    headline: pick([
      `Přestup! ${p} míří do týmu ${to}`,
      `Přestup! ${p} jde z týmu ${from} do týmu ${to}`,
      `${to} má novou posilu: ${p}`,
      `Hotovo, ${p} hraje za ${to}`,
      `${p} mění dres, nově ${to}`,
      `${p} opouští tým ${from}, bere ho ${to}`,
      `Ruka plácla: ${p} do týmu ${to}`,
    ]),
    body: `${pick([
      `${who} přestupuje z týmu ${from} do týmu ${to}.`,
      `Z týmu ${from} odchází ${who}, novým působištěm je ${to}.`,
      `Kluby ${from} a ${to} se dohodly. Stěhuje se ${who}.`,
      `${who} si přebral dres týmu ${to}. Ten starý nechal v týmu ${from}.`,
      `Kabina týmu ${to} má nového člena. Je to ${who}, naposledy ${from}.`,
      `Dohadovalo se to pár dní a je hotovo. ${who} mění tým ${from} za ${to}.`,
    ])}${price} ${humor}`,
  };
}

function loaned(d: TransferNewsData, pick: Pick): NewsText {
  const p = d.playerName, who = `${p}${about(d)}`;
  const from = d.fromTeamName ?? d.teamName, to = d.toTeamName ?? d.teamName;
  return {
    headline: pick([
      `Hostování: ${p} jde do týmu ${to}`,
      `${p} bude hostovat, nový dres má od týmu ${to}`,
      `${to} si půjčuje posilu: ${p}`,
      `Na půjčku: ${p} míří do týmu ${to}`,
      `${p} se rozehraje jinde, hostuje v týmu ${to}`,
    ]),
    body: `${pick([
      `${who} odchází z týmu ${from} na hostování do týmu ${to}.`,
      `Tým ${from} pouští hráče na hostování. ${who} bude oblékat dres týmu ${to}.`,
      `${who} zůstává hráčem týmu ${from}, kopat ale teď bude za ${to}.`,
      `Půjčka je domluvená. ${who} jde z týmu ${from} do týmu ${to}.`,
    ])}${d.fee ? ` Poplatek: ${crowns(d.fee)}.` : ""} ${pick([
      "Uvidíme, jestli se vrátí jako lepší hráč.",
      "Hlavně ať ho vrátí v celku.",
      "Skříňku mu doma nechávají, zatím.",
      "Potřebuje minuty a tady je má dostat.",
      "Spoluhráči mu slíbili, že se přijdou podívat.",
      "Dres se vrací vypraný, to je v dohodě první bod.",
    ])}`,
  };
}

function loanReturned(d: TransferNewsData, pick: Pick): NewsText {
  const p = d.playerName, t = d.teamName, who = `${p}${about(d)}`, away = d.fromTeamName;
  return {
    headline: pick([
      `${p} je zpátky z hostování (${t})`,
      `Hostování skončilo, ${p} se vrací do týmu ${t}`,
      `${t} má zpátky svého hráče: ${p}`,
      `${p} se vrátil domů, hostování má za sebou`,
    ]),
    body: `${pick([
      `${who} skončil na hostování${away ? ` v týmu ${away}` : ""} a znovu patří do kádru týmu ${t}.`,
      `Půjčka je u konce. ${who} se vrací do týmu ${t}${away ? `, naposledy hrál za ${away}` : ""}.`,
      `V kabině týmu ${t} se zase otevřela stará skříňka. ${who} je zpátky${away ? `, hostoval v týmu ${away}` : ""}.`,
    ])} ${pick([
      "Trenér má o jednu starost s nominací víc.",
      "Spoluhráči se hned ptali, jaké tam měli pivo.",
      "Prý mu tu chyběly hlavně ty řeči v kabině.",
      "Teď se ukáže, co se jinde naučil.",
      "Místo v sestavě mu ale nikdo nedržel.",
    ])}`,
  };
}

function listed(d: TransferNewsData, pick: Pick): NewsText {
  const p = d.playerName, t = d.teamName, who = `${p}${about(d)}`, fee = crowns(d.fee ?? 0);
  return {
    headline: pick([
      `Na prodej: ${p} (${t})`,
      `${t} nabízí hráče: ${p}`,
      `${p} je na přestupové listině`,
      `${p} je k mání za ${fee}`,
      `${t} poslouchá nabídky, na prodej je ${p}`,
      `Kdo chce posilu? ${p} hledá nový klub`,
      `Cedulka s cenou: ${p}, ${fee}`,
    ]),
    body: `${pick([
      `Na přestupové listině je ${who}. Nabízí ho ${t}.`,
      `${who} může z týmu ${t} odejít, když někdo zaplatí.`,
      `Tým ${t} dal na trh dalšího hráče. Je to ${who}.`,
      `V týmu ${t} počítají s tím, že půjde o dům dál ${who}.`,
      `${who} zatím trénuje dál, ale tým ${t} pro něj hledá kupce.`,
      `Kdo shání posilu, může zavolat do týmu ${t}. Na prodej je ${who}.`,
    ])} ${pick([
      `Požadovaná cena: ${fee}.`,
      `Klub za něj chce ${fee}.`,
      `Cedulka říká ${fee}.`,
      `Cena je ${fee} a smlouvat se prý dá. Trochu.`,
      `Začíná se na částce ${fee}.`,
    ])}`,
  };
}

/** Titulek a text zprávy. `null` = druh zprávy, o kterém se nepíše. */
export function transferNewsText(type: string, d: TransferNewsData, district: string | undefined, pick: Pick): NewsText | null {
  const humor = (): string => humorFor(d.playerAge, district, pick);
  switch (type) {
    case "player_released": return released(d, pick);
    case "player_signed": return signed(d, humor(), pick);
    case "player_quit": return quit(d, pick);
    case "transfer_completed":
    case "player_sold": return completed(d, humor(), pick);
    case "loan_completed": return loaned(d, pick);
    case "loan_return": return loanReturned(d, pick);
    case "player_listed": return listed(d, pick);
    default: return null;
  }
}
