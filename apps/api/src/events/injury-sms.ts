/**
 * Co hráč napíše, když na zápas nemůže kvůli zranění nebo stopce (náhled sestavy i seznam
 * omluvených v zápase). Popis zranění stojí vždycky v 1. pádě za čárkou nebo dvojtečkou.
 */

import { seedFromString } from "../lib/seed";

/** Typ zranění z `injuries.type` lidsky. */
const INJURY_LABELS: Record<string, string> = {
  sval: "natažený sval",
  kotnik: "kotník",
  koleno: "koleno",
  zebra: "naražené žebro",
  obecne: "naraženina",
  drobne: "drobné zranění",
};

/** „den", „2 dny", „5 dní" */
export function daysPhrase(days: number): string {
  if (days === 1) return "den";
  return days >= 2 && days <= 4 ? `${days} dny` : `${days} dní`;
}

/** „1 zápas", „2 zápasy", „5 zápasů" */
export function matchesPhrase(n: number): string {
  if (n === 1) return "1 zápas";
  return n >= 2 && n <= 4 ? `${n} zápasy` : `${n} zápasů`;
}

/** Stabilní volba bez losu: stejný klíč dá vždycky stejný text. */
function variant<T>(key: string, variants: readonly T[]): T {
  return variants[seedFromString(key) % variants.length];
}

/** Zraněný hráč v náhledu sestavy. {injury} = zranění, {span} = „den“, „2 dny“, „5 dní“. */
const INJURY_LINES = [
  "Jsem zraněný ({injury}), potrvá to ještě {span}.",
  "Pořád to bolí, {injury}. Doktor říká ještě {span}.",
  "S tím, co mám ({injury}), nemám šanci. Počítej se mnou až za {span}.",
  "Zatím nic, trenére. {Injury}, ještě {span} klid.",
  "Zkoušel jsem se rozběhnout a nešlo to. {Injury}, vrátím se za {span}.",
  "Doktor mě nepustí ještě {span}. {Injury}, znáte to.",
  "{Injury} se lepší, ale pomalu. Tak za {span}.",
  "Ještě {span} marodím ({injury}), pak jsem váš.",
  "Leduju, mažu a nadávám. {Injury}, ještě {span}.",
  "Přijdu fandit, hrát ne. {Injury} chce ještě {span}.",
] as const;

const SUSPENSION_LINES = [
  "Mám stopku, nesmím hrát ještě {span}.",
  "Sedím za karty. Zbývá mi {span}.",
  "Stopka, ještě {span}. Já vím, moje blbost.",
  "Komise rozhodla, do hry nesmím ještě {span}.",
  "Trest si odsedím u plotu, chybí mi {span}.",
  "Mám distanc na {span}. Budu aspoň fandit.",
] as const;

/** Zraněný v seznamu omluvených u zápasu. {injury} = popis zranění malým písmenem. */
const INJURED_AT_MATCH_LINES = [
  "Jsem zraněný, {injury}.",
  "Pořád marodím, {injury}.",
  "Hrát nemůžu, {injury}. Přijdu fandit.",
  "Doktor mě ještě nepustil. {Injury}.",
  "Tentokrát beze mě, {injury}.",
  "Zkoušel jsem to rozběhat a nešlo to. {Injury}.",
  "Chtěl bych, ale tělo ne: {injury}.",
  "Léčím se, {injury}. Držím palce.",
  "Budu stát u plotu. {Injury}, víc nedám.",
  "{Injury}. Ještě to chce čas, kluci.",
  "Kopačky zůstaly doma, {injury}.",
  "Zatím jen fandím, {injury}.",
] as const;

const SUSPENDED_AT_MATCH_LINES = [
  "Mám stopku, nesmím hrát.",
  "Sedím za karty, přijdu fandit.",
  "Stopka. Sudí si to pamatoval, já teď taky.",
  "Mám distanc, dívám se od plotu.",
  "Komise mi dala volno, o které jsem nestál.",
  "Kvůli kartám dneska nehraju. Mrzí mě to.",
  "Odpykávám si trest, příště budu hodnější.",
  "Nesmím do zápisu, mám stopku za karty.",
] as const;

function fill(line: string, label: string, span = ""): string {
  const capitalized = label.charAt(0).toLocaleUpperCase("cs") + label.slice(1);
  return line.replace(/\{injury\}/g, () => label).replace(/\{Injury\}/g, () => capitalized).replace("{span}", span);
}

export function injurySms(playerId: string, type: string | null | undefined, days: number): string {
  return fill(variant(playerId, INJURY_LINES), INJURY_LABELS[type ?? ""] ?? "zranění", daysPhrase(days));
}

export function suspensionSms(playerId: string, matches: number): string {
  return fill(variant(playerId, SUSPENSION_LINES), "", matchesPhrase(matches));
}

/** Zraněný v seznamu omluvených. `matchKey` text mění zápas od zápasu. */
export function injuredAtMatchText(playerId: string, matchKey: string, description: string | null | undefined): string {
  const raw = (description ?? "").trim();
  if (!raw) return "Jsem zraněný, nemůžu hrát.";
  return fill(variant(playerId + matchKey, INJURED_AT_MATCH_LINES), raw.charAt(0).toLocaleLowerCase("cs") + raw.slice(1));
}

export function suspendedAtMatchText(playerId: string, matchKey: string): string {
  return variant(playerId + matchKey, SUSPENDED_AT_MATCH_LINES);
}
