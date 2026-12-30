/**
 * Omluvenky mladých (do 19 let): taneční, prodloužená, diskotéka ve městě okresu, škola, rodiče.
 * Dospělé výmluvy (manželka, děti, práce) k šestnáctiletému nesedí.
 */
import type { Rng } from "../generators/rng";
import type { AbsenceTiming } from "./absence";

/** Do kolika let se hráč vymlouvá jako mladý. */
export const YOUTH_EXCUSE_MAX_AGE = 19;

/** Města okresu, kam mladí jezdí za zábavou, v 6. pádě i s předložkou. */
const TOWNS_BY_DISTRICT: Record<string, readonly string[]> = {
  Prachatice: ["v Prachaticích", "ve Vimperku", "v Netolicích", "ve Volarech"],
  "České Budějovice": ["v Budějovicích", "v Týně", "v Hluboké", "v Trhových Svinech"],
  Strakonice: ["ve Strakonicích", "v Blatné", "ve Volyni", "ve Vodňanech"],
  "Česká Lípa": ["v Lípě", "v Novém Boru", "v Mimoni", "v Doksech"],
  Děčín: ["v Děčíně", "ve Varnsdorfu", "v Rumburku", "ve Šluknově"],
  Příbram: ["v Příbrami", "v Dobříši", "v Sedlčanech", "v Březnici"],
  Praha: ["na Smíchově", "na Žižkově", "v Karlíně", "ve Vršovicích"],
};
const FALLBACK_TOWN = "ve městě";

export function youthTown(rng: Rng, district: string | undefined): string {
  const towns = district ? TOWNS_BY_DISTRICT[district] : undefined;
  return towns ? rng.pick(towns) : FALLBACK_TOWN;
}

export interface YouthExcuse { text: string; emoji: string; timing: AbsenceTiming; minAge: number; maxAge: number }

/** `{town}` se nahradí městem okresu. */
export const YOUTH_EXCUSES: readonly YouthExcuse[] = [
  { text: "Mám prodlouženou z tanečních {town}, máma by mě zabila", emoji: "\u{1F483}", timing: "day_before", minAge: 15, maxAge: 18 },
  { text: "Taneční končí věnečkem {town}, partnerka by mi to neodpustila", emoji: "\u{1F339}", timing: "day_before", minAge: 15, maxAge: 18 },
  { text: "Máma řekla, že dokud neopravím pětku z matiky, žádnej fotbal", emoji: "\u{1F4DA}", timing: "day_before", minAge: 13, maxAge: 18 },
  { text: "Jedeme se školou na výlet, vracíme se až večer", emoji: "\u{1F68C}", timing: "day_before", minAge: 13, maxAge: 19 },
  { text: "Jedu s našima na chalupu, nemám to jak ovlivnit", emoji: "\u{1F3E1}", timing: "day_before", minAge: 13, maxAge: 18 },
  { text: "Píšu maturitní slohovku a z povinný četby znám jen filmy", emoji: "\u{270D}", timing: "day_before", minAge: 18, maxAge: 19 },
  { text: "Včera byla diskotéka {town}, domů jsem se dostal až ráno", emoji: "\u{1FAA9}", timing: "match_day", minAge: 16, maxAge: 19 },
  { text: "Byl jsem na diskotéce {town}, ujel mi poslední bus a spím u kámoše", emoji: "\u{1F68F}", timing: "match_day", minAge: 16, maxAge: 19 },
  { text: "Kámoš slavil osmnáctiny {town}, dneska nejsem schopnej", emoji: "\u{1F389}", timing: "match_day", minAge: 17, maxAge: 19 },
  { text: "Táta mě nemá jak odvízt a řidičák ještě nemám", emoji: "\u{1F697}", timing: "match_day", minAge: 13, maxAge: 17 },
  { text: "Máma našla žákovskou. Víc psát nemůžu", emoji: "📕", timing: "day_before", minAge: 13, maxAge: 18 },
  { text: "Mám brigádu {town}, šetřím na novej telefon", emoji: "📱", timing: "day_before", minAge: 15, maxAge: 19 },
  { text: "Jdeme se třídou na divadlo {town}, je to povinný", emoji: "🎭", timing: "day_before", minAge: 13, maxAge: 19 },
  { text: "Mám první rande {town}, prosím, neříkejte to ostatním", emoji: "💘", timing: "day_before", minAge: 15, maxAge: 18 },
  { text: "Táta mě vzal na ryby, slíbil jsem mu to dřív než vám", emoji: "🎣", timing: "day_before", minAge: 13, maxAge: 17 },
  { text: "Hlídám malou ségru, naši jdou na ples", emoji: "👧", timing: "day_before", minAge: 14, maxAge: 18 },
  { text: "Mám domácí vězení. Kvůli tý věci, co o ní víte", emoji: "🚫", timing: "day_before", minAge: 13, maxAge: 17 },
  { text: "Jedu na kontrolu na rovnátka, objednaný to mám půl roku", emoji: "🦷", timing: "day_before", minAge: 13, maxAge: 17 },
  { text: "Mám zkoušky z řidičáku a potřebuju to ještě jednou projet", emoji: "🚗", timing: "day_before", minAge: 18, maxAge: 19 },
  { text: "Máme doma babičku a máma chce všechny u stolu", emoji: "👵", timing: "day_before", minAge: 13, maxAge: 19 },
  { text: "Táta řekl, že nejdřív složím dřevo, pak můžu kopat", emoji: "🪵", timing: "day_before", minAge: 13, maxAge: 18 },
  { text: "Slíbil jsem holce kino {town}, už jednou jsem to zrušil kvůli zápasu", emoji: "🍿", timing: "day_before", minAge: 15, maxAge: 19 },
  { text: "Ve škole máme den otevřených dveří a já provádím rodiče", emoji: "🏫", timing: "day_before", minAge: 14, maxAge: 19 },
  { text: "Zaspal jsem. Naši jsou pryč a nikdo mě nevzbudil", emoji: "⏰", timing: "match_day", minAge: 13, maxAge: 19 },
  { text: "Do rána jsme hráli na počítači, fakt nevidím", emoji: "🎮", timing: "match_day", minAge: 14, maxAge: 19 },
  { text: "Máma mi vyprala chrániče i s dresem, je to všechno mokrý", emoji: "🧺", timing: "match_day", minAge: 13, maxAge: 18 },
  { text: "Kolo mám píchlý a naši jsou na nákupu", emoji: "🚲", timing: "match_day", minAge: 13, maxAge: 17 },
  { text: "Včera byl koncert {town}, neslyším na jedno ucho", emoji: "🎸", timing: "match_day", minAge: 15, maxAge: 19 },
  { text: "Zabavili mi mobil, píšu z tátova. Doma nesmím ven", emoji: "📵", timing: "match_day", minAge: 13, maxAge: 17 },
  { text: "Rozešla se se mnou holka. Dneska fakt ne", emoji: "💔", timing: "match_day", minAge: 15, maxAge: 19 },
  { text: "Vyrostl jsem z kopaček, palec mám venku", emoji: "👟", timing: "match_day", minAge: 13, maxAge: 17 },
  { text: "Včera jsme slavili narozky, usnul jsem až v pět", emoji: "🎂", timing: "match_day", minAge: 16, maxAge: 19 },
  { text: "Přespal jsem u kámoše {town} a první bus jede až po výkopu", emoji: "🚌", timing: "match_day", minAge: 15, maxAge: 19 },
  { text: "Naši odjeli autem a na mě zapomněli", emoji: "🚗", timing: "match_day", minAge: 13, maxAge: 17 },
];

/** Důvody absence na tréninku (večer ve všední den), jak je trenérovi řekne parta. */
export const YOUTH_TRAINING_REASONS: readonly { text: string; minAge: number; maxAge: number }[] = [
  { text: "Má taneční {town}, kurz je zrovna dneska", minAge: 15, maxAge: 18 },
  { text: "Píše zítra písemku, máma ho nepustila", minAge: 13, maxAge: 18 },
  { text: "Doučování z matiky, jinak propadne", minAge: 13, maxAge: 18 },
  { text: "Jel s partou {town} do kina", minAge: 14, maxAge: 19 },
  { text: "Autoškola, jízdy mu dali zrovna na dnešek", minAge: 17, maxAge: 19 },
  { text: "Zkouška se skupinou, prý mají v sobotu koncert {town}", minAge: 15, maxAge: 19 },
  { text: "Naši slaví výročí a hlídá bráchu", minAge: 14, maxAge: 18 },
  { text: "Dostal poznámku, má doma zaracha", minAge: 13, maxAge: 17 },
  { text: "Má trénink na ples ve škole, nacvičujou předtančení", minAge: 16, maxAge: 19 },
  { text: "Šel s holkou {town} do cukrárny a na trénink zapomněl", minAge: 15, maxAge: 18 },
  { text: "Má kroužek programování, prej z něj bude něco většího", minAge: 13, maxAge: 17 },
  { text: "Dopisuje referát, co měl odevzdat minulej týden", minAge: 13, maxAge: 18 },
  { text: "Ujel mu autobus ze školy", minAge: 13, maxAge: 18 },
  { text: "Má odpoledku a pak už nic nejede", minAge: 14, maxAge: 18 },
  { text: "Brigáda {town}, vybírá si peníze na motorku", minAge: 16, maxAge: 19 },
  { text: "Chytil v lavici chřipku, půlka třídy leží", minAge: 13, maxAge: 19 },
];

export function isYouthAge(age: number): boolean {
  return age <= YOUTH_EXCUSE_MAX_AGE;
}

/** Omluvenka mladého na zápas, nebo null, když pro jeho věk a čas žádná nesedí. */
export function pickYouthExcuse(rng: Rng, age: number, timing: AbsenceTiming, district: string | undefined, used: ReadonlySet<string>): { text: string; emoji: string; timing: AbsenceTiming } | null {
  const fits = YOUTH_EXCUSES.filter((e) => age >= e.minAge && age <= e.maxAge && (timing === "any" || e.timing === timing));
  if (fits.length === 0) return null;
  const fresh = fits.filter((e) => !used.has(e.text));
  const pick = rng.pick(fresh.length > 0 ? fresh : fits);
  return { text: pick.text.replace("{town}", youthTown(rng, district)), emoji: pick.emoji, timing: pick.timing };
}

/** Důvod absence mladého na tréninku, nebo null. */
export function pickYouthTrainingReason(rng: Rng, age: number, district: string | undefined): string | null {
  const fits = YOUTH_TRAINING_REASONS.filter((e) => age >= e.minAge && age <= e.maxAge);
  if (fits.length === 0) return null;
  return rng.pick(fits).text.replace("{town}", youthTown(rng, district));
}
