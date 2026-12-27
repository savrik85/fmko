/**
 * Texty vedoucího mužstva a hráčů, které obvolal. `{a}` = koncovka minulého času podle vedoucího
 * („volal mi“ / „volala mi“). Hráči píšou do kabiny, proto bez oslovení trenéra.
 */
import type { TeamManagerPhase } from "./team-manager";

/** Koncovka minulého času: vedoucí je v poolech často žena. */
export const withGender = (text: string, gender: "m" | "f"): string => text.replace(/\{a\}/g, gender === "f" ? "a" : "");

/** Co přemluvený napíše do kabiny, podle druhu výmluvy: den předem a ráno v den zápasu. */
export const CALLED_LINES: Record<TeamManagerPhase, Record<string, readonly string[]>> = {
  day_before: {
    absurd: [
      "Volal{a} mi vedoucí, nahlas to fakt znělo hloupě. Přijdu.",
      "Tak jo, beru to zpátky. Po telefonu se to nedalo uhrát.",
      "Vedoucí se smál{a} tak dlouho, až jsem to vzdal. Zítra jsem tam.",
      "Nechal{a} mě to říct dvakrát. Podruhé jsem to už nedořekl. Budu tam.",
      "Dobře, tuhle výmluvu si schovám na jindy. Dorazím.",
      "Prej to má v sešitě výmluv už zapsaný od někoho jinýho. Přijdu.",
    ],
    professional: [
      "Volal{a} mi vedoucí, šichtu jsem prohodil. Přijdu.",
      "Po tom telefonátu jsem si to v práci přehodil, budu tam.",
      "Kolega to vezme za mě, stojí mě to basu. Zítra hraju.",
      "Vedoucí mi zavolal{a} a pak ještě mistrovi. Mám volno, dorazím.",
      "Práci dodělám dneska večer a zítra jsem tam.",
      "Šéf mě pustí, ale v pondělí jdu o hodinu dřív. Přijdu.",
    ],
    personal: [
      "Volal{a} vedoucí, doma jsme to přehodili. Přijdu.",
      "Vedoucí mluvil{a} rovnou s mojí. Prej můžu. Budu tam.",
      "Doma mám propustku, ale jen do večeře. Dorazím.",
      "Přesunul jsem to na neděli, zítra se mnou počítejte.",
      "Tchyně pohlídá, já hraju. Přijdu.",
      "Slíbil jsem doma umýt okna a můžu jít. Budu tam.",
    ],
  },
  match_day: {
    absurd: [
      "Volal{a} mi vedoucí a já to po ránu neustál. Dorazím.",
      "Dobře, beru to zpátky. Vedoucí mi nevěřil{a} ani slovo.",
      "Vedoucí řekl{a}, že si pro mě dojede. Tak radši přijdu sám.",
      "Jsem vzhůru, oblečenej a beru to zpátky. Budu tam.",
      "Nemělo to hlavu ani patu, uznávám. Jdu hrát.",
      "Prej ať si to nechám pro vnoučata. Dorazím.",
    ],
    hangover: [
      "Vedoucí mě vyzvonil{a} z postele. Dám si kafe a přijdu.",
      "Zvonilo to, dokud jsem to nevzal. Jsem vzhůru, budu tam.",
      "Hlava jak střep, ale vedoucí nepřestal{a} volat. Dorazím.",
      "Vypil jsem litr vody a jdu se projít. Přijdu.",
      "Do večera to vyspím, mám to slíbený. Budu tam.",
      "Vývar, sprcha a jdu. Vedoucí mi volá znova za hodinu.",
    ],
    commute: [
      "Volal{a} mi vedoucí, jede pro mě cestou. Přijdu.",
      "Vedoucí mi sehnal{a} odvoz, budu tam.",
      "Vezme mě soused, vedoucí už to s ním domluvil{a}.",
      "Jedu s klukama, místo se našlo. Dorazím.",
      "Vyrazím dřív a zbytek dojdu pěšky. Budu tam.",
      "Auto nechám doma, vedoucí mě nabere u kostela.",
    ],
    personal: [
      "Volal{a} mi vedoucí, doma jsem to vyřídil. Přijdu.",
      "Doma to zvládnou beze mě, prej jim nebudu chybět. Dorazím.",
      "Vedoucí mě po telefonu přesvědčil{a}. Budu tam.",
      "Odložili jsme to na večer. Zápas stíhám.",
      "Dostal jsem svolení, ale mám přinýst body. Přijdu.",
      "Doma to přesuneme, jdu hrát.",
    ],
  },
};

/** Když v kabině dojdou věty podle druhu výmluvy. */
export const CALLED_ANY: readonly string[] = [
  "Po telefonátu od vedoucího beru omluvenku zpátky.",
  "Tak nakonec přijdu, vedoucí mě ukecal{a}.",
  "Změna, budu tam. Vedoucí má dar řeči.",
  "Počítejte se mnou, domluvil jsem se s vedoucím.",
  "Vedoucí volal{a} dvakrát, tak jsem to vzdal. Dorazím.",
  "Mám to zařízený, přijdu.",
  "Nakonec to vyjde, kluci. Budu tam.",
  "Beru zpátky, hraju.",
];

/** Úvod SMS trenérovi. */
export const REPORT_OPENINGS: Record<TeamManagerPhase, readonly string[]> = {
  day_before: [
    "Trenére, obvolal{a} jsem omluvené na zítřek.",
    "Trenére, mám za sebou telefonáty kvůli zítřku.",
    "Tak jsem je na zítřek obvolal{a}, trenére.",
    "Trenére, posílám, jak to vypadá s omluvenými na zítra.",
  ],
  match_day: [
    "Trenére, ráno se ještě pár lidí ozvalo, volal{a} jsem jim.",
    "Trenére, dneska ráno přišly další omluvenky, hned jsem to řešil{a}.",
    "Trenére, od rána jsem na telefonu kvůli dnešku.",
    "Trenére, ranní omluvenky na dnešek mám obvolané.",
  ],
};

/** První SMS po nástupu do role. */
export const HELLO_LINES: readonly string[] = [
  "Dobrý den, trenére, od dneška dělám vedoucího mužstva.",
  "Trenére, hlásím se jako nový vedoucí mužstva.",
  "Dobrý den, trenére, vedoucí mužstva se hlásí do služby.",
];

/** Úvod pondělního souhrnu pokut. */
export const MANAGER_SUMMARY_OPENINGS: readonly string[] = [
  "Trenére, pokuty za minulý týden.",
  "Trenére, sečetl{a} jsem kasu za minulý týden.",
  "Dobrý den, trenére, posílám, jak dopadly pokuty.",
  "Trenére, kasa za minulý týden je uzavřená.",
  "Trenére, vybral{a} jsem pokuty za minulý týden.",
  "Souhrn pokut za minulý týden, trenére.",
];
