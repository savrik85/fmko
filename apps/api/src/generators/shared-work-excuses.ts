/**
 * Pracovní výmluvy společné víc povoláním. Každé povolání má pár vlastních (occupations.ts),
 * jenže se stejným zedníkem v kádru by se po pár kolech opakovaly. Píšou se den před zápasem.
 */
import type { ProfExcuse } from "./occupations";

const CRAFT: readonly ProfExcuse[] = [
  { text: "Volal zákazník, že to chce hotový hned. Všichni to chtějí hned" },
  { text: "Mám tři rozdělaný zakázky a na žádnou nemám materiál" },
  { text: "Učeň něco udělal po svým a já to teď dělám znova" },
  { text: "Měl jsem to dodělat už minulej týden, tak musím aspoň teď" },
  { text: "Parťák si zvrtnul kotník a jsem na to sám" },
  { text: "Dělám to pro starostu, tam se termíny neposouvají" },
  { text: "Měřil jsem dvakrát a stejně je to o dva centimetry vedle" },
  { text: "Zákazník stojí za mnou a radí. Rychlejší to nebude" },
  { text: "Půjčil jsem nářadí a jedu si pro něj na druhej konec okresu" },
  { text: "Přivezou materiál, a kdo tam nestojí, tomu ho vysypou na silnici" },
  { text: "Beru fušku u známýho, kvůli tý kuchyni to jinak nedám" },
  { text: "Dodělávám zakázku, za kterou už jsem ty peníze utratil" },
];

const SHIFT: readonly ProfExcuse[] = [
  { text: "Napsali mi odpolední, prosil jsem marně" },
  { text: "Chtěl jsem si směnu vyměnit, ale všichni najednou neberou telefony" },
  { text: "Jdu z noční, na hřišti bych usnul ve stoje" },
  { text: "Mám dvanáctku a střídat mě nemá kdo" },
  { text: "Rozpis se zas změnil a já se to dozvěděl jako poslední" },
  { text: "Volno mi dali na úterý. V úterý se nehraje" },
  { text: "Vedoucí mi připomněl, kolikrát už jsem kvůli fotbalu chyběl" },
  { text: "Dva marodí, jeden dal výpověď a já to držím" },
  { text: "Beru víkendovku, je za ni příplatek a doma teče střecha" },
  { text: "Mám směnu s novým a toho tam samotnýho nechat nejde" },
];

const SERVICE: readonly ProfExcuse[] = [
  { text: "Máme velkou oslavu a šéf řekl jméno mý jako první" },
  { text: "Kolega je nemocnej, stojím to za dva" },
  { text: "Je plno a lidi mají hlad i žízeň. Hlavně žízeň" },
  { text: "Rezervace na čtyřicet lidí, volali včera večer" },
  { text: "Kvůli fotbalu mi šéf volno dal už dvakrát, potřetí prej ne" },
  { text: "Zůstal jsem na směně sám a zavírá se, až odejde poslední" },
];

const FARM: readonly ProfExcuse[] = [
  { text: "Práce na statku zápasy nezná, omlouvám se" },
  { text: "Rozbila se mi vlečka přímo uprostřed návsi" },
  { text: "Táta si zlomil ruku a statek zůstal na mně" },
  { text: "Mám domluvenej bagr a ten čekat nebude" },
  { text: "Opravuju ohradu, půlka stáda stojí u sousedů" },
  { text: "Přijede kontrola na dotace, hledám razítko" },
  { text: "Vypadla mi elektřina ve stáji, svítím si čelovkou" },
  { text: "Slíbil jsem sousedovi, že mu pomůžu s nakládkou" },
  { text: "Zamrzla voda ve stáji, tahám kýble z baráku", climate: "cold" },
  { text: "Je sucho, tak se dělá. Až zaprší, budu první na hřišti", climate: "warm" },
];

const FOREST: readonly ProfExcuse[] = [
  { text: "Po větru je v lese polom, řežeme, dokud je vidět", weather: ["wind"] },
  { text: "Jsem na druhým konci revíru a signál tu mám jen na pařezu" },
  { text: "Zapadl nám traktor s dřevem, taháme ho druhým a ten zapadl taky" },
  { text: "Odváží se dřevo, musím být u toho a počítat" },
  { text: "Kolega má pilu v servisu, beru to za něj" },
  { text: "Čekám na odběratele, jezdí, kdy se mu zachce" },
];

const OFFICE: readonly ProfExcuse[] = [
  { text: "Porada, která mohla být e-mail. A není" },
  { text: "Šéf jede na dovolenou a do odjezdu chce mít všechno hotový" },
  { text: "Seděl jsem nad tím celej tejden a včera mi to spadlo" },
  { text: "Mám školení a jeho součástí je i společná večeře" },
  { text: "Kolegyně je na mateřský a její práce taky, akorát že u mě" },
  { text: "Přijede ředitel a všichni musíme vypadat, že pracujem" },
  { text: "Přepisuju tabulku, kterou někdo smazal. Možná já" },
  { text: "Firemní akce, účast dobrovolná. Prezenčku dělá šéf" },
];

const GROUPS: readonly { ids: readonly string[]; excuses: readonly ProfExcuse[] }[] = [
  {
    excuses: CRAFT,
    ids: ["kovar", "zednik", "tesar", "truhlar", "instalater", "pokryvac", "automechanik", "svarac", "malir_pokoju", "opravarOS", "zahradnik", "stolar", "elektrikar"],
  },
  {
    excuses: SHIFT,
    ids: ["pekar", "prodavac", "postovni", "ridic_autobusu", "mistr_v_tovarne", "delnik_v_pile", "delnik_v_kamenolomu", "ridic_kamionu", "hasic", "policista", "skladnik",
      "zachranar", "revizor", "tramvajak", "kuryr", "vratny", "metar", "strojvedouci_metro", "hlidac_parkoviste", "ridic_mhd", "uklidova_firma", "sezonni_delnik"],
  },
  { excuses: SERVICE, ids: ["kuchar", "cisnik", "barman"] },
  { excuses: FARM, ids: ["zemedelec", "traktorista", "chovatel", "kombajner", "sadar"] },
  { excuses: FOREST, ids: ["lesni_delnik", "drevorubec", "hajny", "myslivec"] },
  { excuses: OFFICE, ids: ["obchodnik", "strojni_inzenyr", "podnikatel", "programator", "ucetni", "ucitel", "urednik"] },
];

export function sharedWorkExcuses(occupationId: string): readonly ProfExcuse[] {
  return GROUPS.find((g) => g.ids.includes(occupationId))?.excuses ?? [];
}
