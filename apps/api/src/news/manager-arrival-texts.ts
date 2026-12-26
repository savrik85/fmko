/**
 * Článek o novém trenérovi. Rod trenéra hra nezná, proto jen přítomný čas; klub a obec stojí
 * v 1. pádě (za slovem „tým“, v závorce nebo za dvojtečkou).
 */

const POSITION_NAMES: Record<string, string> = { GK: "brankář", DEF: "obránce", MID: "záložník", FWD: "útočník" };

const BACKSTORIES: Record<string, string> = {
  byvaly_hrac: "z hráčských kopaček rovnou na lavičku",
  mistni_nadsenec: "srdcem místní, na každém zápase od malička",
  ucitel_tv: "přes týden tělocvik, o víkendu taktika",
  hospodsky: "od výčepu k taktické tabuli",
};

export interface ManagerArrival {
  team: string;
  village: string;
  /** Bez jména vyjde krátká zpráva bez představení. */
  manager?: string | null;
  backstory?: string | null;
  squadSize: number;
  topPlayers: ReadonlyArray<{ first_name: unknown; last_name: unknown; position: unknown }>;
}

type NamedArrival = ManagerArrival & { manager: string };

const HEADLINES: ReadonlyArray<(a: NamedArrival) => string> = [
  (a) => `${a.team} má nového trenéra: ${a.manager}!`,
  (a) => `Nová tvář na lavičce (${a.team}): ${a.manager}`,
  (a) => `${a.manager} přebírá tým ${a.team}`,
  (a) => `Změna u kormidla: ${a.team} jde do nové éry`,
  (a) => `${a.team}: na lavičku usedá ${a.manager}`,
  (a) => `Kdo je ${a.manager}? Nová naděje týmu ${a.team}`,
];

const OPENINGS: ReadonlyArray<(a: NamedArrival) => string> = [
  (a) => `${a.manager} se ujímá týmu ${a.team} (${a.village}).`,
  (a) => `V obci ${a.village} je o čem mluvit, tým ${a.team} dostává nového trenéra. Jméno: ${a.manager}.`,
  (a) => `Okresní fotbal má novou kapitolu a píše ji ${a.manager}. Klub: ${a.team}, obec ${a.village}.`,
  (a) => `Klíče od kabiny má od dneška ${a.manager}. Tým ${a.team} začíná nanovo.`,
  (a) => `Na hřišti v obci ${a.village} se představuje nový trenér. Tým ${a.team} teď vede ${a.manager}.`,
];

const UNNAMED_HEADLINES: ReadonlyArray<(a: ManagerArrival) => string> = [
  (a) => `${a.team} má nového trenéra`,
  (a) => `Změna na lavičce: ${a.team}`,
  (a) => `Tým ${a.team} začíná nanovo`,
  (a) => `${a.team}: kabina má nového šéfa`,
  (a) => `Nový trenér, nová naděje (${a.team})`,
];

const UNNAMED_OPENINGS: ReadonlyArray<(a: ManagerArrival) => string> = [
  (a) => `Tým ${a.team} (${a.village}) dostává nového trenéra. Jméno si klub zatím nechává pro sebe.`,
  (a) => `V obci ${a.village} je o čem mluvit, tým ${a.team} má na lavičce změnu.`,
  (a) => `Klíče od kabiny mění majitele. Tým ${a.team} začíná nanovo.`,
  (a) => `Na hřišti v obci ${a.village} se představuje nový trenér týmu ${a.team}.`,
  (a) => `Okresní fotbal má novou kapitolu. Klub: ${a.team}, obec ${a.village}.`,
];

const SQUAD_LINES: ReadonlyArray<(count: number, top: string) => string> = [
  (n, top) => `Počet hráčů v kádru: ${n}. Opory: ${top}.`,
  (n, top) => `Kabina má na soupisce ${n} jmen a nejvíc se čeká od těchhle: ${top}.`,
  (n, top) => `Na první trénink je pozvaných ${n} hráčů. Tahouni podle papíru: ${top}.`,
  (n, top) => `K dispozici je ${n} hráčů. Komu se vyplatí stříhat dres? ${top}.`,
];

const CLOSINGS: readonly string[] = [
  "Fanoušci jsou zvědaví, co nová éra přinese.",
  "V hospodě už se uzavírají sázky, jak dlouho to vydrží.",
  "První zápas ukáže víc než tenhle článek.",
  "Předseda slibuje klid na práci. Uvidíme, jak dlouho.",
  "Soupeři v okrese zatím jen zvedají obočí.",
  "Kotel má jediné přání: ať se hraje dopředu.",
];

/** `pick` vybírá z poolu; volající dává náhodu, test pevný seed. */
export function managerArrivalNews(a: ManagerArrival, pick: <T>(pool: readonly T[]) => T): { headline: string; body: string } {
  const top = a.topPlayers
    .map((p) => `${p.first_name} ${p.last_name} (${POSITION_NAMES[String(p.position)] ?? "hráč"})`).join(", ");
  const backstory = a.backstory ? BACKSTORIES[a.backstory] : undefined;
  const named = a.manager ? { ...a, manager: a.manager } : null;
  return {
    headline: named ? pick(HEADLINES)(named) : pick(UNNAMED_HEADLINES)(a),
    body: [
      named ? pick(OPENINGS)(named) : pick(UNNAMED_OPENINGS)(a),
      backstory ? `Cesta k trénování: ${backstory}.` : "",
      top ? pick(SQUAD_LINES)(a.squadSize, top) : "",
      pick(CLOSINGS),
    ].filter(Boolean).join(" "),
  };
}
