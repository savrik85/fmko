/** O zlatého kapra: komentář zápasu. Jména vždy v 1. pádě, stejná událost má vždy stejnou větu. */

import { createRng } from "../generators/rng";
import type { HallEvent, HallEventType, HallStyle, VenueKey } from "./engine";
import { seedOf } from "./store";

export const STYLE_NAMES: Record<HallStyle, string> = { passing: "Klepaná", counter: "Zalezlí", press: "Nátlak" };

type Line = (who: string, club: string) => string;
type SpokenEvent = Exclude<HallEventType, "style" | "miss">;

/** Co míč při střele mimo trefil. Animace ho tam opravdu pošle, ať obraz a věta říkají totéž. */
export type MissSpot = "wide" | "buffet" | "clock" | "tree" | "salad" | "nativity" | "crowd" | "ceiling" | "hoop" | "wall_bars" | "wall" | "stage" | "stable";
type Miss = [spot: MissSpot, line: Line];

const LINES: Record<SpokenEvent, Line[]> = {
  goal: [
    (w) => `GÓL! ${w} to napálil pod břevno.`,
    (w) => `GÓL! ${w} obešel gólmana a doklepl to do prázdné.`,
    (w) => `GÓL! ${w} trefil přesně k tyči.`,
    (w) => `GÓL! ${w} dorazil vyraženou střelu.`,
    (w) => `GÓL! ${w} střelil bez přípravy a gólman jen koukal.`,
    (w) => `GÓL! ${w} to poslal mezi nohy.`,
    (w) => `GÓL! ${w} si to srovnal na levačku a bum.`,
    (w) => `GÓL! ${w} to zabalil jako dárek a poslal pod stromeček.`,
    (w) => `GÓL! ${w} míč uklidil jako babička vánočku do spíže.`,
    (w) => `GÓL! Zvoneček zazvonil a ${w} rozbaloval první.`,
    (w) => `GÓL! ${w} nechal gólmana stát jako sněhuláka.`,
    (w) => `GÓL! Gólman sahal po míči jako po posledním lineckém. ${w} byl rychlejší.`,
    (w) => `GÓL! ${w} to tam nasypal jako cukr na vanilkové rohlíčky.`,
    (w) => `GÓL! Kapr ve vaně mrskl ocasem a ${w} zvedá ruce.`,
    (w) => `GÓL! ${w} trefil vinkl přesněji než strejda hřebík do stojanu na stromeček.`,
    (w) => `GÓL! ${w} to tam poslal rychleji, než mizí řízky ze štědrovečerního stolu.`,
    (w) => `GÓL! ${w} rozbalil tuhle šanci, ani papír neroztrhl.`,
  ],
  empty_net: [
    (w) => `GÓL do prázdné! ${w} to poslal přes celou halu.`,
    (w) => `GÓL! Branka zela prázdnotou a ${w} neodolal.`,
    (w) => `GÓL! ${w} poslal míč do prázdné jako dopis Ježíškovi. Došel.`,
    (w) => `GÓL do prázdné! ${w} měl čas vzít si i cukroví.`,
  ],
  // Zákrok patří brankáři: `who` je ten, kdo chytal, ne střelec.
  save: [
    (w) => `Zákrok! ${w} vyrazil střelu z dálky.`,
    (w) => `${w} byl u tyče včas dole.`,
    (w) => `${w} zůstal sám proti útočníkovi a chytil to!`,
    (w) => `${w} to chytil obličejem. Hala tleská.`,
    (w) => `Tutovka, ale ${w} vytáhl nohu a je po gólu.`,
    (w) => `${w} se rozplácl přes celou branku. Drží to.`,
    (w) => `Dělovka ze středu a ${w} ji srazil nad.`,
    (w) => `${w} četl střelu dřív, než letěla.`,
    (w) => `${w} tu střelu vylovil jako kapra z kádě.`,
    (w) => `${w} zavřel krám jako na Štědrý den odpoledne.`,
    (w) => `${w} natáhl ruku dál, než kam sahá na cukroví na skříni.`,
    (w) => `${w} to vyrazil zadkem. I to se počítá.`,
    (w) => `${w} skočil po míči jako pes po spadlém řízku.`,
    (w) => `${w} drží. Míč i bříško po svátcích.`,
    (w) => `Tohle měl být dárek, ale ${w} ho poslal zpátky odesílateli.`,
  ],
  post: [
    (w) => `TYČ! ${w} orazítkoval konstrukci.`,
    (w) => `BŘEVNO! ${w} se chytá za hlavu.`,
    (w) => `Zazvonilo to. ${w} a tyč.`,
    (w) => `TYČ! ${w} rozezněl halu jako rolničky.`,
    (w) => `Cink! ${w} trefil tyč a děti myslely, že přišel Ježíšek.`,
    (w) => `BŘEVNO! ${w} z něj sklepal prach i kus řetězu.`,
  ],
  slip: [
    (w) => `${w} uklouzl na parketách a šance je pryč.`,
    (w) => `${w} se rozjel jako na bruslích. Míč zůstal stát.`,
    (w) => `Kiks! ${w} trefil vosk místo míče.`,
    (w) => `${w} uklouzl a ztratil botu jako Popelka. Míč má gólman.`,
    (w) => `${w} předvedl krasojízdu. Za dojem šest nula, gól žádný.`,
  ],
  timeout: [
    (_, c) => `${c}: oddechový čas. Trenér kreslí prstem po lavičce.`,
    (_, c) => `${c}: oddechový čas, kolují lahve s čajem.`,
    (_, c) => `${c}: oddechový čas. Koluje termoska a nikdo neví, co v ní je.`,
    (_, c) => `${c}: oddechový čas. Taktika se kreslí do cukru na plechu.`,
  ],
  suspension: [
    (w) => `${w} jde na dvě minuty na lavičku. Soupeř má přesilovku.`,
    (w) => `Vyloučení na dvě minuty: ${w} řekl rozhodčímu, co si myslí.`,
    (w) => `${w} zlobil a Ježíšek to viděl. Dvě minuty na lavičce.`,
    (w) => `${w} chytil soupeře jako kapra do podběráku. Dvě minuty.`,
  ],
  injury: [
    (w) => `${w} zůstal ležet a kulhá pryč. Do turnaje už nezasáhne.`,
    (w) => `${w} si něco udělal s nohou, turnaj pro něj končí.`,
    (w) => `${w} dostal na kotník led z bufetu. Turnaj pro něj končí.`,
  ],
  flying_keeper: [
    (_, c) => `${c}: gólman letí do útoku, branka je prázdná!`,
    (_, c) => `${c} hraje vabank bez gólmana.`,
    (_, c) => `${c}: gólman vyráží dopředu jako strejda k vánočnímu stolu. Branka je prázdná!`,
  ],
};

const MISSES: Miss[] = [
  ["buffet", (w) => `${w} přestřelil. Míč skončil v bufetu.`],
  ["wide", (w) => `${w} pálil vedle.`],
  ["clock", (w) => `${w} mířil do šibenice, trefil hodiny.`],
  ["wide", (w) => `Velká šance a ${w} minul o kus.`],
  ["tree", (w) => `${w} to napálil do stromečku. Dvě baňky dole.`],
  ["salad", (w) => `${w} minul branku, zato trefil mísu s bramborovým salátem.`],
  ["ceiling", (w) => `${w} vykopl míč jako Ivan kyje v Mrazíkovi. Spadne někdy na jaře.`],
  ["wide", (w) => `${w} pálil tak vedle, že se i kapr ve vaně otočil zády.`],
  ["nativity", (w) => `${w} sestřelil ovečku z betléma. Branka stojí o kus vedle.`],
  ["wide", (w) => `Vedle jak ta jedle. ${w} kroutí hlavou.`],
  ["crowd", (w) => `${w} poslal míč do první řady. Babička ho zapletla do šály.`],
  ["tree", (w) => `${w} sestřelil ze stromečku špičku. Náhradní není.`],
  ["buffet", (w) => `${w} trefil hrnec se svařákem. První řada voní hřebíčkem.`],
  ["wide", (w) => `${w} se rozmáchl jako na kapra a minul.`],
  ["crowd", (w) => `${w} sestřelil dědovi čepici. Děda dál louská ořechy.`],
  ["salad", (w) => `${w} poslal míč do salátu. Hraje se dál i s hráškem.`],
  ["ceiling", (w) => `${w} hledal betlémskou hvězdu a poslal míč ke stropu.`],
  ["wide", (w) => `Tyč se ani nehnula. ${w} minul o délku vánočky.`],
  ["nativity", (w) => `${w} probudil betlém. Ovečky si stěžují u rozhodčího.`],
];

/** Co se může stát jen v téhle hale: přidá se ke společným větám. */
const VENUE_MISSES: Record<VenueKey, Miss[]> = {
  sokol_hall: [["ceiling", (w) => `${w} trefil strop. Sokolovna je nízká a omítka není nejmladší.`]],
  school_gym: [["wall_bars", (w) => `${w} trefil žebřiny.`], ["hoop", (w) => `${w} dal koš. Škoda, že se hraje fotbal.`]],
  bubble: [["wall", (w) => `${w} napálil stěnu nafukovačky. Celá hala se zavlnila.`]],
  culture_house: [["stage", (w) => `${w} trefil oponu. Zezadu se ozval potlesk.`]],
  riding_hall: [["stable", (w) => `${w} přestřelil do boxu. Kůň míč vrátil.`]],
  main_hall: [["clock", (w) => `${w} trefil světelnou tabuli. Svítí dál.`]],
};
const VENUE_LINES: Record<VenueKey, Partial<Record<SpokenEvent, Line[]>>> = {
  sokol_hall: {
    goal: [(w) => `GÓL! ${w} se tužil, až to vytužil. Sokolovna bouří.`],
  },
  school_gym: {
    goal: [(w) => `GÓL! ${w} by za tohle dostal z tělocviku jedničku.`],
    save: [(w) => `${w} chytá, jako by za to byla známka.`],
  },
  bubble: {
    goal: [(w) => `GÓL! ${w} se konečně zahřál.`],
    save: [(w) => `${w} chytil střelu v rukavicích na lyže. Je tu osm stupňů.`],
  },
  culture_house: {
    goal: [(w) => `GÓL! ${w} si řekl o sólo na parketu.`],
  },
  riding_hall: {
    goal: [(w) => `GÓL! Kůň za ohradou zařehtal a ${w} salutuje.`],
    save: [(w) => `${w} stál v brance jako hřebec a chytil to.`],
  },
  main_hall: {
    goal: [(w) => `GÓL! Velká hala vstala a ${w} běží k tribuně.`],
  },
};

const STYLE_LINES: Record<HallStyle, string> = {
  passing: "přechází na klepanou.", counter: "zalézá dozadu a čeká na brejky.", press: "jde do nátlaku po celém hřišti.",
};

/** Koho se událost týká: `helper` je nahrávač u gólu a střelec u zákroku. */
interface Cast { player: string | null; helper: string | null; club: string }

/** Vybere `nth`. položku ze seznamu zamíchaného pro daný klíč: dokud se nevystřídají všechny, žádná se neopakuje. */
function takeTurns<T>(key: string, nth: number, items: readonly T[]): T {
  const rng = createRng(seedOf(key));
  const order = items.map((item) => ({ item, at: rng.random() })).sort((a, b) => a.at - b.at);
  return order[nth % order.length].item;
}

/** Věta k události a u střely mimo i to, co míč trefil. `nth` je kolikátá událost svého druhu v zápase (od nuly). */
export function describeEvent(matchId: string, nth: number, e: HallEvent, cast: Cast, venue: VenueKey): { text: string; spot: MissSpot | null } {
  if (e.type === "style") return { text: `${cast.club} ${STYLE_LINES[e.style ?? "passing"]}`, spot: null };
  const key = `${matchId}:${e.type}`;
  const who = cast.player ?? "Hráč";
  if (e.type === "miss") {
    const [spot, line] = takeTurns(key, nth, [...MISSES, ...VENUE_MISSES[venue]]);
    return { text: line(who, cast.club), spot };
  }
  const text = takeTurns(key, nth, [...LINES[e.type], ...(VENUE_LINES[venue][e.type] ?? [])])(who, cast.club);
  const helper = !cast.helper ? "" : e.type === "save" ? ` Střílel ${cast.helper}.` : ` Přihrával ${cast.helper}.`;
  return { text: text + helper, spot: null };
}

const CROWD = [
  "Někdo na tribuně krájí vánočku.", "Hlasatel hledá majitele stříbrné octavie.", "V bufetu došel salát.", "Děti za lajnou hrají vlastní zápas.",
  "Babička v první řadě plete šálu ve vašich barvách.", "Bubeník ztratil paličku.", "Voní párek v rohlíku.",
  "V bufetu došel svařák. Hala ztichla víc než po gólu.", "Děda v první řadě louská ořechy do rytmu bubnu.",
  "Kapr ve vaně má zatím nejlepší fyzičku v hale.", "Hlasatel hledá tři oříšky. Kdo je našel, ať je vrátí do bufetu.",
  "Dvě tety si nahlas vyměňují recept na linecké.", "Z bufetu voní purpura a trochu připálený párek.",
  "Na lavičce už zmizelo cukroví, které mělo být za výhru.", "Rozhodčí má píšťalku od Ježíška a je to slyšet.",
  "Někdo si na tribunu přinesl vlastní stromeček i se stojanem.", "Teta z třetí řady nabízí rozhodčímu brýle. Prý je dostala dvoje.",
];
const VENUE_CROWD: Record<VenueKey, string[]> = {
  sokol_hall: ["Ze stropu Sokolovny se sype omítka. Vypadá to jako sníh."],
  school_gym: ["Školník zakázal chodit na žebřiny. Visí na nich šest dětí."],
  bubble: ["V nafukovačce je osm stupňů. Fanoušci tleskají, aby nezmrzli."],
  culture_house: ["Na pódiu kulturáku už někdo zkouší mikrofon na silvestra."],
  riding_hall: ["Kůň v boxu sleduje zápas pozorněji než rozhodčí."],
  main_hall: ["Velká hala zkouší mexickou vlnu. Zasekla se u bufetu."],
};

/** Hala slyší: co se děje na tribuně, když je na hřišti klid (mění se po minutách, jen pro oživení). */
export function crowdLine(matchId: string, minute: number, venue: VenueKey): string {
  return takeTurns(`${matchId}:crowd`, minute, [...CROWD, ...VENUE_CROWD[venue]]);
}
