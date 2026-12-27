/** Co se v hale křičí: bubliny nad tribunou a u střídaček. Čistě pro zábavu, na zápas nemají vliv. */
import type { HallEvent } from "./scenes";
import type { Cue, HallStyle, Stage } from "./stage";

const CROWD = [
  "Kdo neskáče, je kapr!", "Purpura na plotnu, míč do sítě!", "Hněte zadkem, bylo dost svátků!", "Rozhodčí, chceš naše brýle?", "Na branku, ne na bufet!", "Tati, kdy bude Ježíšek?",
  "Vánoce, Vánoce, dejte gól!", "Já bych to dal i v papučích!", "Střílej, nebo to sním!", "Pusť tam babičku!", "Nebojte se míče, nekouše!", "Dva řízky za gól!",
];
const COACH: Record<HallStyle, string[]> = {
  passing: ["Po zemi! Jako po ledě!", "Ťuky, ťuky, ťuk!", "Přihraj, nejsi tu sám!", "Klid, balíme to jako dárek!"],
  counter: ["Zalízt a počkat jako na Ježíška!", "Teď! Běž, běž, běž!", "Dlouhou na hrot!", "Vzadu zamknout jako spíž!"],
  press: ["Vlítněte na ně jako na řízky!", "Nedat jim nadechnout!", "Napadat! Hned!", "Neutečou, dveře jsou zavřené!"],
};
const KIDS = [
  "Já jsem kanonýr!", "Já dostal nový kopačky!", "Mami, koukej!", "Branka je od stromečku ke kapru!", "To byl gól! Byl!", "Kdo prohraje, líbá kapra!", "Pozor na baňky!", "Já chci bejt gólman!",
];

const WARM_UP = [
  "Rozběhat ty řízky!", "Hlavně si nic nenatáhnout!", "Nohy mám ještě od cukroví!", "Kdy už to začne?", "Kdo snědl vánočku? Přiznat se!", "Dýchat, pánové, dýchat!", "Kapr už kouká!",
];

export const crowdShout = (st: Stage) => st.pick(CROWD);
export const coachShout = (st: Stage, style: HallStyle) => st.pick(COACH[style]);
export const kidShout = (st: Stage) => st.pick(KIDS);
export const warmUpShout = (st: Stage) => st.pick(WARM_UP);

const SAVES = ["NEPROŠLO!", "VYCHYTAL HO!", "ZAVŘENO!"], MISSES = ["VEDLE!", "VEDLE JAK JEDLE!", "MIMO!"], SLIPS = ["KIKS!", "NÁLEDÍ!"];
const GOAL_TAGS = ["Pod stromeček!", "Zabaleno a doručeno!", "Šťastné a veselé!", "Zlaté prasátko!", "Ježíšek nadělil!", "Kapr tleská!", "Sladší než cukroví!"];

export interface Banner { title: string; tag?: string; look: "goal" | "chance" | "good" | "missed" | "bad" | "gold" | "plain" }

/** Nápis přes obraz. Neutrální, ať sedí ke každé větě komentáře; `event` je událost, ke které patří. */
export function bannerOf(cue: Cue, event: HallEvent | null): Banner | null {
  const pick = (items: readonly string[]) => items[((cue.event ?? 0) * 7 + Math.floor(cue.at)) % items.length];
  switch (cue.kind) {
    case "kickoff": return { title: "VÝKOP", look: "plain" };
    case "chance": return { title: "ŠANCE!", look: "chance" };
    case "goal": return { title: event?.type === "empty_net" ? "DO PRÁZDNÉ!" : "GÓÓÓL!", tag: pick(GOAL_TAGS), look: "goal" };
    case "save": return { title: pick(SAVES), look: "good" };
    case "miss": return { title: pick(MISSES), look: "missed" };
    case "post": return { title: /BŘEVNO/i.test(event?.text ?? "") ? "BŘEVNO!" : "TYČ!", look: "gold" };
    case "slip": return { title: pick(SLIPS), look: "missed" };
    case "timeout": return { title: "ODDECHOVÝ ČAS", look: "plain" };
    case "suspension": return { title: "DVĚ MINUTY!", look: "bad" };
    case "injury": return { title: "ZRANĚNÍ!", look: "bad" };
    case "flying_keeper": return { title: "VABANK!", tag: "Brankář jde do pole", look: "gold" };
    case "scored": return { title: "DAL!", look: "good" };
    case "missed": return { title: "NEDAL!", look: "bad" };
    case "style": return null;
  }
}
