/**
 * Proč hráč chtěl odejít (2026-10-18). Ukládá se do `transferUnrest.reasons` při odmítnutí
 * nabídky, ze stejných faktorů, ze kterých se počítá jeho zájem (`computePlayerInterest`).
 * Podle důvodů se nabízejí dohody a podle nich hodnotí rozhovor i AI rozhodčí: dřív
 * dostal hráč, který chtěl peníze, stejnou nabídku jako ten, kdo chtěl hrát.
 */

import type { InterestFactor } from "./player-interest";

export type UnrestReason = "money" | "better_club" | "minutes" | "coach" | "morale"
  // Soupeř k nabídce přidal práci („práce na pile", transfers/job-lure.ts).
  | "job";

/**
 * Jak důvod zní v promptu („chtěl odejít kvůli …“). „Peníze“ znamenají, kolik za hráče
 * klub nabídl (faktor zájmu se počítá z odstupného), ne jeho výplatu: s „penězi“ si
 * hráč myslel, že odstupné by dostal on (2026-10-19).
 */
export const REASON_LABELS: Record<UnrestReason, string> = {
  money: "velkému zájmu klubu",
  better_club: "lepšímu klubu",
  minutes: "tomu, že málo hraje",
  coach: "vztahu s trenérem",
  morale: "špatné náladě v klubu",
  job: "slíbené práci",
};

/** Faktor zájmu → důvod. Faktory, které se dohodou řešit nedají (věk, patriotismus, dorost), chybí. */
const FACTOR_REASON: Record<string, UnrestReason> = {
  "Balík peněz": "money",
  "Lákavé peníze": "money",
  "Slušné peníze": "money",
  "Lepší klub": "better_club",
  "Fotbal v Německu": "better_club",
  "Jméno trenéra": "better_club",
  "Ambice": "better_club",
  "Skoro nehraje": "minutes",
  "Hraje málo": "minutes",
  "Vztah s trenérem": "coach",
  "Morálka": "morale",
  "Práce u nich": "job",
};

/** Od kolika bodů zájmu je důvod skutečný (menší faktory hráč sám nevnímá). */
const MIN_REASON_WEIGHT = 6;

/** Důvody od nejsilnějšího, nejvýš tři. */
export function unrestReasonsFromFactors(factors: readonly InterestFactor[]): UnrestReason[] {
  const weight = new Map<UnrestReason, number>();
  for (const f of factors) {
    const reason = FACTOR_REASON[f.label];
    if (!reason || f.delta <= 0) continue;
    weight.set(reason, (weight.get(reason) ?? 0) + f.delta);
  }
  return [...weight].filter(([, w]) => w >= MIN_REASON_WEIGHT).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r]) => r);
}

/** „penězům a lepšímu klubu“ */
export function reasonsText(reasons: readonly UnrestReason[]): string {
  const labels = reasons.map((r) => REASON_LABELS[r]);
  return labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} a ${labels[labels.length - 1]}`;
}

/** Co dohoda znamená pro hráče (do promptu AI, ať ji bere jako hotovou věc, ne slib do větru). */
export const DEAL_TEXTS: Record<string, string> = {
  bonus: "trenér ti vyplatil prémii z klubové kasy",
  raise_wage: "trenér ti natrvalo zvedl odměny o třetinu",
  promise_minutes: "trenér ti slíbil místo v základu ve 2 ze 3 příštích zápasů",
  promise_transfer: "trenér ti dal slovo, že tě při další slušné nabídce do 30 dní pustí",
  captaincy: "trenér z tebe udělal kapitána týmu",
  personal_talk: "trenér tě pozval na pivo, sedli jste a vyříkali si to",
  appeal_loyalty: "trenér ti připomněl, co pro tebe klub znamená",
  tough_love: "trenér tě zpražil, ať přestaneš trucovat a makáš",
  release: "trenér volal do klubu, který tě chtěl, a slíbil přijmout jejich novou nabídku",
  find_job: "trenér ti přes sponzora klubu sehnal práci, šéf tě na zápasy pustí",
};

/** Truc hráče do promptu rozhovoru po zatrhnutém přestupu. */
export interface TransferTalk {
  reasons: string | null;
  offer: string | null;
  /** Jakou soutěž klub hraje proti hráčově, ať si ji model nevymýšlí. */
  league: string | null;
  deals: string[];
}

/** Z `life_context.transferUnrest` (null, když hráč netrucuje). */
export function transferTalkFrom(unrest: { reasons?: UnrestReason[]; teamName?: string; offer?: { amount: number }; leagueNote?: string; deals?: Array<{ id: string }> } | null | undefined): TransferTalk | undefined {
  if (!unrest) return undefined;
  return {
    reasons: unrest.reasons?.length ? reasonsText(unrest.reasons) : null,
    // Odstupné patří klubu; dřív „X nabízel 14 000 Kč“ a hráč tvrdil, že ty peníze nabízeli jemu.
    offer: unrest.offer?.amount
      ? `${unrest.teamName ?? "Klub"} za tebe nabídl tvému klubu ${unrest.offer.amount.toLocaleString("cs")} Kč odstupné. Ty peníze by dostal klub, ne ty. Jaký plat bys tam měl, nevíš, tak si ho nevymýšlej.`
      : null,
    league: unrest.leagueNote ?? null,
    deals: (unrest.deals ?? []).map((d) => DEAL_TEXTS[d.id]).filter(Boolean),
  };
}

/**
 * Kam by hráč přestupem šel (2026-10-19). Podle toho první SMS mluví o soutěži jen tam,
 * kde je opravdu vyšší: „pořádnou soutěž“ hráč z U21 psal i o klubu ze stejného přeboru.
 */
export type ClubStep = "higher_league" | "seniors" | "abroad" | "stronger_team";

const BETTER_CLUB_SMS: Record<ClubStep, string> = {
  higher_league: "Konečně jsem si mohl zahrát pořádnou soutěž.",
  seniors: "Konečně jsem mohl hrát mezi dospělými.",
  abroad: "Hrát v Německu, to se nenaskytne každý den.",
  stronger_team: "Mají prostě silnější tým než my.",
};

/** Věta o důvodu do první SMS; u lepšího klubu podle toho, kam by hráč šel. */
export function reasonSms(reason: UnrestReason, step: ClubStep | undefined): string {
  return reason === "better_club" ? BETTER_CLUB_SMS[step ?? "stronger_team"] : REASON_SMS[reason];
}

/** Další znění téže věty o důvodu: hráč ji po dalším odmítnutí neřekne doslova znovu. */
const BETTER_CLUB_SMS_MORE: Record<ClubStep, readonly string[]> = {
  higher_league: ["Vyšší soutěž, to se nenabízí každý den.", "Zahrát si o soutěž výš, to by bylo něco.", "O takový soutěži jsem doteď jen četl ve Zpravodaji.", "Jednou bych chtěl vědět, jestli na vyšší soutěž mám."],
  seniors: ["Mezi chlapama bych se naučil víc než tady.", "Mohl jsem konečně hrát s dospělýma.", "Na mladší už mi to přijde snadný, chtěl jsem mezi chlapy.", "V dospělým fotbale bych poznal, na co fakt mám."],
  abroad: ["Zahrát si v Německu, to by bylo něco.", "Takovou šanci za hranicema člověk hned tak nedostane.", "Už jsem si v hlavě balil kufr do Bavorska.", "Hrát v cizině, to bych vyprávěl ještě vnukům."],
  stronger_team: ["Tam mají mančaft o třídu lepší.", "S nima bych hrál o něco víc než tady.", "Vedle lepších hráčů bych se zlepšil i já.", "Jsou o kus před náma a já chtěl vědět, jaký to je."],
};
const REASON_SMS_MORE: Record<Exclude<UnrestReason, "better_club">, readonly string[]> = {
  money: ["Za takovou částku mě nechce každý, tak o mě vážně stáli.", "Když za mě někdo dá tolik, asi mě tam fakt potřebovali.", "Tolik peněz za mě ještě nikdo nedával, to se člověka dotkne.", "Podle tý částky se mnou počítali do základu."],
  minutes: ["Tam bych aspoň hrál, tady sedím.", "Tady se na hřiště skoro nedostanu.", "Lavičku tu znám líp než trávník.", "Chci hrát, ne nosit bundy střídajícím."],
  coach: ["Nějak si spolu poslední dobou nesedíme.", "Mezi náma to stejně moc neklape.", "My dva si moc nemáme co říct, trenére, a víte to taky.", "Poslední dobou mám pocit, že mluvíme každej o něčem jiným."],
  morale: ["Tady mě to teď fakt netáhne.", "Už mě to tady nějak přestalo bavit.", "Na trénink se poslední dobou musím nutit.", "Potřeboval bych změnu, tady jsem se zasekl."],
  job: ["Měli pro mě i práci, tady mi nikdo nepomůže.", "Tam by mi našli i práci, tady nic.", "S prací by mi tam pomohli, a ta mě teď pálí nejvíc.", "Fotbal je hezkej, ale já potřebuju i výplatu."],
};

/**
 * Všechna znění věty o důvodu, první je `reasonSms`. Za předem napsanou SMS po odmítnuté nabídce
 * jde to, které hráč ještě nenapsal (system-sms.ts): lokální E2E 22. 11. přišla tatáž věta
 * ve dvou SMS jednoho hráče čtyři minuty po sobě.
 */
export function reasonSmsVariants(reason: UnrestReason, step: ClubStep | undefined): string[] {
  const more = reason === "better_club" ? BETTER_CLUB_SMS_MORE[step ?? "stronger_team"] : REASON_SMS_MORE[reason];
  return [reasonSms(reason, step), ...more];
}

/**
 * Věta, kterou hráč v první SMS po odmítnutí řekne, proč chtěl pryč. Důvod se manažer
 * dozví od hráče, ne z panelu (přání 2026-10-18: „ať je to vše formou SMS“).
 */
export const REASON_SMS: Record<UnrestReason, string> = {
  money: "Dávali za mě takové peníze, že mě tam fakt chtěli.",
  better_club: BETTER_CLUB_SMS.stronger_team,
  minutes: "Tady stejně skoro nehraju.",
  coach: "S vámi si stejně moc nerozumíme.",
  morale: "Poslední dobou mě to tady vůbec nebaví.",
  job: "Sehnali by mi tam i práci, to tady nikdo neudělá.",
};
