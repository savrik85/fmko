/** Čím se hráč U21 áčku vyrovná a co mu na něj chybí nejvíc. Trenér U21 to říká slovy, bez čísel. */
import { ratingWeightsFor } from "@okresni-masina/shared";

/** Zkušenost mezi nimi není, té má v U21 málo každý. */
const FIELD_TRAITS = ["speed", "technique", "shooting", "passing", "heading", "defense", "stamina", "strength", "vision", "creativity"] as const;
/** U brankáře znamená obrana postavení, rychlost vybíhání, hlavičky centry a kreativita domluvu s obranou. */
const KEEPER_TRAITS = ["goalkeeping", "defense", "speed", "heading", "creativity"] as const;

type FieldTrait = (typeof FIELD_TRAITS)[number];
type KeeperTrait = (typeof KEEPER_TRAITS)[number];

/** Pochválit jde každou vlastnost, kterou na svém postu využije, vytknout jen takovou, kterou tam potřebuje. */
const MIN_WEIGHT = { strong: 1, weak: 2 } as const;
/** Do pěti bodů pod laťkou základu to slabina není. */
const CLEARLY_BEHIND = 5;
const MAX_STRONG = 2;

/** Dvě znění: první po jméně i po spojce „a“, při dalším dotazu se vystřídají. */
interface Phrase { strong: readonly [string, string]; weak: readonly [string, string] }

const FIELD: Record<FieldTrait, Phrase> = {
  speed: { strong: ["uteče skoro každému", "je hodně rychlý"], weak: ["chybí mu rychlost", "je na to pomalý"] },
  technique: { strong: ["umí s míčem", "má dobrou techniku"], weak: ["s míčem si moc neporadí", "míč mu odskakuje"] },
  shooting: { strong: ["umí vystřelit", "má pořádnou ránu"], weak: ["před bránou se trápí", "střela mu moc nejde"] },
  passing: { strong: ["umí přesně přihrát", "má přesnou přihrávku"], weak: ["přihrávky mu utíkají", "kazí moc přihrávek"] },
  heading: { strong: ["vyhraje skoro každou hlavičku", "je silný ve vzduchu"], weak: ["hlavičky většinou prohraje", "ve vzduchu ho soupeři přeskočí"] },
  defense: { strong: ["umí dobře bránit", "je jistý v obraně"], weak: ["v obraně ho soupeři snadno obejdou", "v obraně dělá chyby"] },
  stamina: { strong: ["vydrží běhat až do konce", "má výdrž na celý zápas"], weak: ["ke konci mu dochází dech", "celý zápas neuběhá"] },
  strength: { strong: ["v souboji odstrčí skoro každého", "je silný v soubojích"], weak: ["v soubojích ho odstrčí", "na souboje s dospělými je slabý"] },
  vision: { strong: ["ví, kam míč poslat", "má výborný přehled"], weak: ["neví včas, kam s míčem", "chybí mu přehled"] },
  creativity: { strong: ["umí vymyslet šanci", "vždycky něco vymyslí"], weak: ["šanci si sám nevymyslí", "hraje moc jednoduše"] },
};
const KEEPER: Record<KeeperTrait, Phrase> = {
  goalkeeping: { strong: ["chytá výborně", "je jistý v bráně"], weak: ["v bráně dělá chyby", "občas pustí i lehkou střelu"] },
  defense: { strong: ["umí si v bráně dobře stoupnout", "má dobré postavení"], weak: ["v bráně si špatně stoupá", "chybí mu postavení"] },
  speed: { strong: ["vyběhne z brány včas", "je rychlý při vybíhání"], weak: ["z brány vybíhá pozdě", "na vybíhání je pomalý"] },
  heading: { strong: ["pochytá skoro každý centr", "je silný ve vzduchu"], weak: ["centry mu dělají potíže", "na centry nedosáhne"] },
  creativity: { strong: ["umí si srovnat obranu", "má dobrou domluvu s obranou"], weak: ["obranu si nesrovná", "s obranou se nedomluví"] },
};

export interface Traits { keeper: boolean; strong: string[]; weak: string | null }

/** `eleventh` = hodnocení, od kterého se v áčku hraje v základu. */
export function traitsOf(position: string, skills: Record<string, number | undefined>, eleventh: number): Traits {
  const keeper = position === "GK";
  const weights = ratingWeightsFor(position);
  const known = (keeper ? KEEPER_TRAITS : FIELD_TRAITS).flatMap((key: string) => {
    const [value, weight] = [skills[key], weights[key] ?? 0];
    return typeof value === "number" ? [{ key, ahead: value - eleventh, weight }] : [];
  });
  const strong = known.filter((t) => t.weight >= MIN_WEIGHT.strong && t.ahead >= 0).sort((a, b) => b.ahead - a.ahead || b.weight - a.weight).slice(0, MAX_STRONG);
  const [weakest] = known.filter((t) => t.weight >= MIN_WEIGHT.weak && t.ahead < -CLEARLY_BEHIND).sort((a, b) => a.ahead * a.weight - b.ahead * b.weight);
  return { keeper, strong: strong.map((t) => t.key), weak: weakest?.key ?? null };
}

const phraseOf = (key: string, keeper: boolean): Phrase => (keeper ? KEEPER[key as KeeperTrait] : FIELD[key as FieldTrait]);
/** Které ze dvou znění. Na tutéž otázku přijde jiné, i když mezi tím odpověděl na jinou. */
const variant = (pick: number): 0 | 1 => ((pick + Math.floor(pick / 2)) % 2 === 0 ? 0 : 1);

/** Co následuje po jméně: „umí s míčem a má pořádnou ránu“. */
export function strongText({ keeper, strong }: Traits, pick: number, max: number = MAX_STRONG): string {
  if (strong.length === 0) return keeper ? "chytá slušně" : "umí od všeho trochu";
  return strong.slice(0, max).map((key, i) => phraseOf(key, keeper).strong[(variant(pick) + i) % 2]).join(" a ");
}

/** Přednosti tak, aby se nezačínalo tou, kterou trenér právě řekl o někom jiném. */
export const without = (traits: Traits, said: string | undefined): Traits => ({ ...traits, strong: [...traits.strong].sort((a, b) => Number(a === said) - Number(b === said)) });

/** Celá věta bez velkého písmene: „přihrávky mu utíkají“. */
export const weakText = ({ keeper, weak }: Traits, pick: number): string => (weak ? phraseOf(weak, keeper).weak[variant(pick)] : "chybějí mu zkušenosti");
