/** Z pohybu na klouby: jak má hráč v danou chvíli nohy, ruce a trup. Bez kreslení, ať se to dá zkoušet testy. */
import type { Body, Celebration } from "./body";
import { clamp, lerp } from "./math";
import type { Part } from "./party";
import { savingFrame, STANDING, type Saving } from "./saves";
import type { Pose } from "./stage";
import { angleGap } from "./turn";

/**
 * Úhly jsou od svislice dolů, kladné míří dopředu. `knee` a `elbow` se přičítají k úhlu nad nimi, ruce se počítají vůči trupu.
 * `near` je pravá ruka a noha, `far` levá: komu je vidět pravý bok, tomu je pravá blíž k divákovi.
 */
export interface Frame {
  hipNear: number; kneeNear: number; hipFar: number; kneeFar: number;
  armNear: number; elbowNear: number; armFar: number; elbowFar: number;
  /** O kolik jde ruka a noha od těla do strany. Ohnutá ruka se předloktím vrací k tělu. */
  openNear: number; openFar: number; splayNear: number; splayFar: number;
  /** Předklon trupu a hlavy, výskok, naklonění celého těla a 1 = leží na zemi. */
  lean: number; nod: number; hop: number; tilt: number; lie: number;
  /** Naklonění k pravému boku (záporné k levému) a o kolik jsou ramena natočená jinak než boky. */
  roll: number; twist: number;
  /** Jak se zrovna zhoupne břicho, −1 až 1. */
  belly: number;
  /** O kolik je hlava natočená jinak než hrudník. */
  look: number;
  /** O kolik je celé tělo otočené jinak, než kam hráč běží, a nakolik se vytáčí k divákovi (1 = jako obvykle). */
  spin: number; cheat: number;
  /** Jak vlaje čepice. */
  flap: number;
}
const JOINTS = ["hipNear", "kneeNear", "hipFar", "kneeFar", "armNear", "elbowNear", "armFar", "elbowFar", "openNear", "openFar", "splayNear", "splayFar", "roll", "twist", "lean", "nod", "hop", "tilt", "lie", "belly", "look", "spin", "cheat", "flap"] as const satisfies readonly (keyof Frame)[];

export interface Motion {
  /** 0 = stojí, 1 = sprint. */
  run: number;
  /** Jak moc běží tam, kam kouká: 1 vpřed, 0 do strany, −1 couvá. */
  ahead: number;
  /** Zrychlení ve směru pohledu, −1 (brzdí) až 1 (vyráží). */
  push: number;
  /** Fáze kroku v radiánech. */
  phase: number;
  pose: Pose | null;
  /** Vteřiny od začátku pózy. */
  since: number;
  /** Čas klipu: při pauze stojí i hráči. */
  clock: number;
  /** Stálé číslo hráče 0 až 1, ať všichni nedělají totéž. */
  luck: number;
  party: Celebration;
  /** Vteřiny od kopu nebo hodu, před ním záporné; null = zrovna nekope. */
  strike: number | null;
  thrown: boolean;
  /** Síla kopu: 0.4 krátká přihrávka, 1 rána na branku. */
  power: number;
  /** Vteřiny od zpracování přihrávky a od skluzu po míči; null = nic takového. */
  trap: number | null; lunge: number | null;
  /** Vteřiny od chvíle, kdy se začal zvedat ze země. */
  rising: number | null;
  /** Náraz soupeře. `push` ho žene dopředu (1) nebo dozadu (−1), `side` k pravému boku nebo k levému. Kdo neustál, padá (`fall`). */
  shoved: { since: number; push: number; side: number; force: number; fall: boolean } | null;
  /** Brankář ve střehu a brankář s míčem v rukou. */
  guard: boolean; holding: boolean;
  /** Zákrok, který brankář zrovna dělá. */
  save: Saving | null;
  /** Role ve společné oslavě gólu; když ji hraje, neplatí `party`. */
  act: Pick<Part, "pose" | "loose" | "stiff"> | null;
}

/** Kop začíná nápřahem a končí došlápnutím (vteřiny kolem dotyku s míčem). */
export const STRIKE = { before: 0.2, after: 0.32 } as const;
export const TRAP = { before: 0.18, after: 0.14 } as const;
export const LUNGE = { before: 0.26, after: 0.3 } as const;

export const STAND: Frame = { hipNear: -0.06, kneeNear: -0.06, hipFar: 0.12, kneeFar: -0.1, armNear: -0.12, elbowNear: 0.3, armFar: 0.16, elbowFar: 0.3, openNear: 0.16, openFar: 0.16, splayNear: 0.05, splayFar: 0.05, roll: 0, twist: 0, lean: 0.04, nod: 0, hop: 0, tilt: 0, lie: 0, belly: 0, look: 0, spin: 0, cheat: 1, flap: 0 };
/** Ruce v bok. */
const AKIMBO = { armNear: -0.22, elbowNear: 0.78, openNear: 0.86, armFar: -0.18, elbowFar: 0.78, openFar: 0.86 } as const;
const RIGHT_ANGLE = Math.PI / 2;

/** Hodnota na lomené čáře z bodů [čas, hodnota]. */
export function along(u: number, keys: readonly (readonly [number, number])[]): number {
  const n = keys.findIndex(([at]) => at > u);
  if (n < 0) return keys[keys.length - 1][1];
  if (n === 0) return keys[0][1];
  const [a, from] = keys[n - 1], [b, to] = keys[n];
  return lerp(from, to, (u - a) / (b - a));
}

/** Jak daleko od svislice se při běhu švihá nohou a proti ní rukou. */
const strideOf = (run: number, ahead: number) => (0.3 + 0.62 * run) * (ahead < -0.3 ? 0.72 : 1);

/** Trup a ruce v běhu. Nohy tu jsou jen pro pózy, které je mají ve vzduchu; jinak stojí tam, kde došláply (legs.ts). */
function running({ run, phase, ahead, push }: Motion, body: Body): Frame {
  const reach = strideOf(run, ahead), sin = Math.sin(phase), cos = Math.cos(phase);
  // Pozpátku se zvedá noha, která jde dozadu.
  const knee = (forward: number) => -(0.14 + 0.2 * run + 1.25 * run * Math.max(0, forward));
  const stride: Frame = {
    ...STAND, hipNear: sin * reach + 0.12 * run, kneeNear: knee(cos), hipFar: -sin * reach + 0.12 * run, kneeFar: knee(-cos),
    armNear: -sin * reach * 0.95, elbowNear: 0.35 + run * 1.05, armFar: sin * reach * 0.95, elbowFar: 0.35 + run * 1.05,
    lean: 0.05 + run * (0.2 - body.heavy * 0.12), nod: -run * 0.08,
    // Ramena jdou proti bokům. Těžký hráč se kolébá ze strany na stranu a břicho mu jde o krok pozadu.
    twist: sin * 0.24 * run, roll: sin * 0.1 * body.heavy * run, openNear: 0.2 + body.heavy * 0.14, openFar: 0.2 + body.heavy * 0.14, belly: 0,
  };
  // Couvá s rukama od těla a hrudníkem vzad, do strany jde úkroky.
  const backwards = clamp(-ahead * 1.6 - 0.2, 0, 1), sideways = clamp(1 - Math.abs(ahead) * 1.7, 0, 1) * (1 - run * 0.8);
  if (backwards > 0) Object.assign(stride, { lean: lerp(stride.lean, -0.1, backwards), armNear: lerp(stride.armNear, -0.5 + sin * 0.2, backwards), elbowNear: lerp(stride.elbowNear, 0.7, backwards), armFar: lerp(stride.armFar, 0.75 - sin * 0.2, backwards), elbowFar: lerp(stride.elbowFar, 0.6, backwards), openNear: lerp(stride.openNear, 0.6, backwards), openFar: lerp(stride.openFar, 0.6, backwards), nod: 0.05 });
  if (sideways > 0) {
    const open = 0.18 + 0.34 * Math.abs(sin);
    Object.assign(stride, { hipNear: lerp(stride.hipNear, open, sideways), kneeNear: lerp(stride.kneeNear, -0.45, sideways), hipFar: lerp(stride.hipFar, -open * 0.8, sideways), kneeFar: lerp(stride.kneeFar, -0.35, sideways), lean: lerp(stride.lean, 0.16, sideways), armNear: lerp(stride.armNear, -0.55, sideways), armFar: lerp(stride.armFar, 0.4, sideways), openNear: lerp(stride.openNear, 0.6, sideways), openFar: lerp(stride.openFar, 0.6, sideways) });
  }
  // Rozběh táhne tělo dopředu; při brzdění se zakloní a rukama vyrovnává.
  if (push > 0) stride.lean += push * 0.3;
  else if (push < -0.25 && ahead > 0.2) {
    const skid = clamp((-push - 0.25) * 1.5, 0, 1) * Math.min(1, run * 2);
    Object.assign(stride, { lean: stride.lean - skid * 0.36, armNear: lerp(stride.armNear, -1.05, skid), armFar: lerp(stride.armFar, 0.6, skid), openNear: lerp(stride.openNear, 0.9, skid), openFar: lerp(stride.openFar, 0.9, skid) });
  }
  return stride;
}

/** Co dělá hráč, když se zrovna nic neděje. Střídá se to po pár vteřinách. */
function waiting({ clock, luck }: Motion, body: Body): Frame {
  const breath = Math.sin(clock * 2.1 + luck * 20), habit = (Math.floor(clock / 3.4 + luck * 7) + Math.floor(luck * 5)) % 5;
  const calm: Frame = { ...STAND, lean: STAND.lean + breath * 0.018, belly: breath * 0.25 };
  if (habit === 1) return { ...calm, ...AKIMBO, lean: calm.lean - 0.04 };
  // Vydýchává se s rukama na kolenou: hlavně obři.
  if (habit === 2 && (body.heavy > 0.35 || luck > 0.7)) return { ...calm, hipNear: 0.38, kneeNear: -0.62, hipFar: 0.5, kneeFar: -0.62, lean: 0.72 + breath * 0.05, nod: -0.4, armNear: 0.95, elbowNear: -0.1, armFar: 1.05, elbowFar: -0.1 };
  // Volá si o míč.
  if (habit === 3 && luck < 0.45) return { ...calm, armNear: 2.7 + breath * 0.15, elbowNear: 0.15 };
  if (habit === 4) return { ...calm, hipNear: 0.18 + breath * 0.05, kneeNear: -0.35, hipFar: 0.3, kneeFar: -0.4, lean: 0.14 };
  return calm;
}

const guarding = ({ clock, luck }: Motion): Frame => {
  const sway = Math.sin(clock * 5 + luck * 9);
  return { ...STAND, hipNear: 0.5, kneeNear: -0.95, hipFar: 0.62, kneeFar: -0.95, lean: 0.3, nod: -0.2, hop: Math.max(0, sway) * 0.18, roll: sway * 0.05, armNear: 0.42 + sway * 0.06, elbowNear: 0.62, openNear: 0.8, armFar: 0.42 - sway * 0.06, elbowFar: 0.62, openFar: 0.8, splayNear: 0.3, splayFar: 0.3 };
};

/** Přihrávka je jen ťuknutí, rána na branku má nápřah, švih a hráče to nadzvedne. */
function striking(at: number, base: Frame, power: number): Frame {
  return blend(base, {
    ...base, tilt: 0, hop: along(at, [[0, 0], [0.14, 1.3 * power], [STRIKE.after, 0]]), nod: 0.22, hipNear: along(at, [[-STRIKE.before, -0.2], [-0.1, -1], [0, 0.35], [0.12, 1.35], [STRIKE.after, 0.1]]), kneeNear: along(at, [[-STRIKE.before, -0.3], [-0.1, -1.35], [0, -0.1], [0.12, -0.2], [STRIKE.after, -0.2]]),
    hipFar: along(at, [[-0.1, 0.25], [0.05, -0.1], [STRIKE.after, -0.15]]), kneeFar: -0.25,
    armNear: along(at, [[-0.1, 0.9], [0.1, -1.1], [STRIKE.after, -0.2]]), elbowNear: 0.4, armFar: along(at, [[-0.1, -0.8], [0.1, 1.3], [STRIKE.after, 0.2]]), elbowFar: 0.4, openNear: 0.35, openFar: 0.7, twist: along(at, [[-0.1, 0.3], [0.1, -0.35], [STRIKE.after, 0]]),
    lean: along(at, [[-0.1, -0.12], [0.02, 0.12], [0.14, -0.22], [STRIKE.after, 0]]),
  }, 0.42 + 0.58 * power);
}

/** Zpracování: noha jde míči naproti a ztlumí ho. */
const trapping = (at: number, base: Frame): Frame => ({
  ...base, hipNear: along(at, [[-TRAP.before, 0.3], [-0.03, 0.85], [TRAP.after, 0.1]]), kneeNear: along(at, [[-TRAP.before, -0.6], [-0.03, -0.45], [TRAP.after, -0.35]]),
  armNear: -0.45, elbowNear: 0.4, armFar: 0.4, elbowFar: 0.4, openNear: 0.6, openFar: 0.6, lean: 0.02, nod: 0.3,
});

/** Skluz po míči: jedna noha natažená, druhá pokrčená pod tělem. */
const lunging = (at: number, base: Frame): Frame => {
  const down = along(at, [[-LUNGE.before, 0], [-0.08, 1], [0.12, 1], [LUNGE.after, 0]]);
  return blend(base, { ...base, hipNear: 1.32, kneeNear: -0.04, hipFar: -0.55, kneeFar: -1.55, lean: -0.42, nod: 0.3, armNear: -1, elbowNear: -0.2, armFar: 0.7, elbowFar: 0.3, openNear: 0.5, openFar: 0.9, hop: 0, tilt: 0 }, down);
};

/** Ze země se jde přes koleno a s rukou o palubovku; pupkáči to dá práci. */
function risingUp(since: number, base: Frame): Frame {
  const kneel: Frame = { ...STAND, hipNear: 1.4, kneeNear: -1.75, hipFar: 0.05, kneeFar: -1.6, lean: 0.72, nod: -0.35, armNear: 0.35, elbowNear: 0.15, armFar: 0.9, elbowFar: 0.5 };
  return blend(kneel, base, clamp((since - 0.36) / 0.34, 0, 1));
}

const throwing = (at: number, base: Frame): Frame => ({
  ...base, armNear: along(at, [[-STRIKE.before, 1], [-0.08, 3.4], [0.04, 2], [0.14, 0.9], [STRIKE.after, 0.4]]), elbowNear: along(at, [[-STRIKE.before, 0.8], [-0.08, 0.9], [0.04, 0.05], [STRIKE.after, 0.2]]),
  armFar: 0.9, elbowFar: 0.2, lean: along(at, [[-0.08, -0.22], [0.1, 0.4], [STRIKE.after, 0.1]]), hipNear: -0.35, kneeNear: -0.3, hipFar: 0.45, kneeFar: -0.35,
});

/** Podklouznutí: nohy vyletí, chvíli visí ve vzduchu a pak si lehne na záda. */
function slipping({ since, clock }: Motion): Frame {
  const fall = clamp(since / 0.36, 0, 1), flail = Math.sin(clock * 24) * 0.5 * (1 - clamp((since - 0.3) / 0.3, 0, 1));
  return {
    ...STAND, tilt: -RIGHT_ANGLE * 0.97 * fall, hop: Math.sin(fall * Math.PI) * 2.4, lie: clamp((since - 0.22) / 0.16, 0, 1),
    hipNear: 0.95 - flail * 0.5, kneeNear: -0.35, hipFar: 1.25 + flail * 0.5, kneeFar: -0.6, armNear: -0.9 + flail, elbowNear: 0.2, openNear: 1, armFar: 1.4 - flail, elbowFar: 0.2, openFar: 1, nod: 0.35,
  };
}

/** Neustál náraz: zezadu letí na ruce a na břicho, zepředu si sedne a převalí se na záda. */
function tumbling({ shoved, clock }: Motion): Frame {
  const { since, push, side } = shoved!, roll = side * 0.5 * clamp(since / 0.3, 0, 1), fall = clamp(since / 0.36, 0, 1) ** 1.5, down = clamp((since - 0.28) / 0.14, 0, 1), flail = Math.sin(clock * 22) * 0.4 * (1 - down);
  if (push > 0) return {
    ...STAND, roll, openNear: 0.4, openFar: 0.4, tilt: RIGHT_ANGLE * 0.97 * fall, hop: Math.sin(fall * Math.PI) * 0.9, lie: down, lean: -0.14 * down, nod: -0.45 * down,
    armNear: 1.9 + 0.7 * down + flail, elbowNear: 0.3 + 0.5 * down, armFar: 2.3 + 0.5 * down - flail, elbowFar: 0.3 + 0.4 * down, hipNear: lerp(0.5, -0.05, down), kneeNear: lerp(-1.1, -0.5, down), hipFar: lerp(-0.4, 0.1, down), kneeFar: lerp(-0.5, -0.12, down),
  };
  return {
    ...STAND, roll, openNear: 0.7, openFar: 0.7, tilt: -RIGHT_ANGLE * 0.9 * fall, hop: Math.sin(fall * Math.PI) * 0.7, lie: down, lean: 0.3 * (1 - down), nod: 0.45,
    armNear: lerp(-0.9, -1.7, down) + flail, elbowNear: 0.2, armFar: lerp(1.3, 1.9, down) - flail, elbowFar: 0.3, hipNear: lerp(0.8, 1.15, fall), kneeNear: -1.1, hipFar: lerp(0.5, 0.75, fall), kneeFar: -0.8,
  };
}

/** Náraz, který ustál: trup odletí po směru rány, hlava zůstane pozadu, ruce chytají rovnováhu a rychle se to srovná. */
function staggering({ shoved, clock }: Motion, base: Frame): Frame {
  const { since, push, side, force } = shoved!, strength = force * Math.min(1, since / 0.05) * Math.exp(-since * 4.2), sway = strength * Math.cos(since * 7.5), swayed = push * sway, balance = clamp(strength * 1.5, 0, 1), wave = Math.sin(clock * 19) * 0.35;
  return {
    ...base, lean: base.lean + swayed * 0.62, tilt: base.tilt + swayed * 0.24, roll: base.roll + side * sway * 0.55, twist: base.twist + side * sway * 0.4, nod: base.nod - swayed * 0.7, belly: base.belly + swayed,
    armNear: lerp(base.armNear, -0.4 + wave, balance), elbowNear: lerp(base.elbowNear, 0.1, balance), openNear: lerp(base.openNear, 1.3, balance), armFar: lerp(base.armFar, 0.4 - wave, balance), elbowFar: lerp(base.elbowFar, 0.1, balance), openFar: lerp(base.openFar, 1.3, balance),
  };
}

const lyingHurt = ({ clock }: Motion): Frame => ({
  ...STAND, tilt: -RIGHT_ANGLE * 0.95, lie: 1, hipNear: 1.35 + Math.sin(clock * 5) * 0.12, kneeNear: -1.9, hipFar: 0.2, kneeFar: -0.3,
  armNear: 0.95, elbowNear: 0.35, armFar: 0.8, elbowFar: 0.45, lean: 0.18 + Math.sin(clock * 5) * 0.05, nod: 0.3,
});

function sad({ luck, clock }: Motion, base: Frame): Frame {
  if (luck < 0.36) return { ...base, armNear: 2.7, elbowNear: 1.35, armFar: 2.6, elbowFar: 1.4, openNear: 0.78, openFar: 0.78, nod: 0.25, lean: base.lean + 0.02 };
  if (luck < 0.68) return { ...base, ...AKIMBO, nod: 0.5, lean: base.lean + 0.1 };
  return { ...base, armNear: -0.02 + Math.sin(clock * 1.7) * 0.05, elbowNear: 0.05, armFar: 0.1, elbowFar: 0.05, nod: 0.62, lean: base.lean + 0.2 };
}

/** Kapr na suchu: na břiše a mrská sebou. */
export function flopping(clock: number): Frame {
  const flop = Math.sin(clock * 13);
  return { ...STAND, tilt: RIGHT_ANGLE * 0.98, lie: 1, lean: -0.16 - flop * 0.24, nod: -0.3, hop: Math.max(0, Math.sin(clock * 13 + 1)) * 1.1, hipNear: -0.12 - flop * 0.38, kneeNear: -0.25 + flop * 0.2, hipFar: -0.1 - flop * 0.38, kneeFar: -0.25 + flop * 0.2, armNear: 0.15, elbowNear: 0.1, armFar: 0.2, elbowFar: 0.1, belly: flop };
}

function celebrating(m: Motion, body: Body, base: Frame): Frame {
  const { clock, since, luck, party } = m, beat = clock * 7 + luck * 6, bounce = Math.abs(Math.sin(beat));
  const wave = Math.sin(clock * 11 + luck * 8) * 0.22;
  const armsUp: Frame = { ...base, armNear: 2.85 + wave, elbowNear: 0.15, armFar: 3.15 - wave, elbowFar: 0.1, openNear: 0.42, openFar: 0.42, nod: -0.25, lean: -0.06 };
  switch (party) {
    case "plane": {
      const bank = Math.sin(clock * 3.2 + luck * 6) * 0.24;
      return { ...base, armNear: 0.1, elbowNear: 0.05, openNear: 1.42, armFar: 0.1, elbowFar: 0.05, openFar: 1.42, lean: 0.3, roll: bank, nod: -0.3 };
    }
    // Rozběhne se s rukama nahoře a dojede to po kolenou.
    case "knees": return since < 0.55 ? armsUp : { ...STAND, hipNear: 0.42, kneeNear: -2, hipFar: 0.2, kneeFar: -1.8, lean: -0.3, nod: -0.3, armNear: 2.1 + wave, elbowNear: 0.2, openNear: 0.95, armFar: 2.1 - wave, elbowFar: 0.2, openFar: 0.95, splayNear: 0.2, splayFar: 0.2 };
    // Vrhne se na břicho a mrská sebou jako kapr na suchu.
    case "carp": return since < 0.5 ? armsUp : flopping(clock);
    case "dance": {
      const side = Math.sin(clock * 5.5 + luck * 6), up = side > 0;
      return { ...base, roll: side * 0.2, twist: -side * 0.3, openNear: 0.5, openFar: 0.5, hop: bounce * 0.6, hipNear: 0.15 + side * 0.4, kneeNear: -0.5, hipFar: 0.15 - side * 0.4, kneeFar: -0.5, armNear: up ? 2.7 : 0.9, elbowNear: up ? 0.3 : 1.2, armFar: up ? 0.9 : 2.7, elbowFar: up ? 1.2 : 0.3, belly: side };
    }
    // Pupkáč si na břicho zabubnuje.
    case "belly": return { ...base, openNear: 0.35, openFar: 0.35, lean: -0.2 + Math.sin(beat * 2) * 0.05, hop: bounce * 0.8, armNear: 0.55, elbowNear: 0.95 + Math.sin(beat * 2) * 0.35, armFar: 0.5, elbowFar: 0.95 - Math.sin(beat * 2) * 0.35, nod: -0.2, belly: Math.sin(beat * 2) * (0.6 + body.heavy * 0.4) };
    default: return { ...armsUp, hop: bounce * (2.6 - body.heavy * 1.2), hipNear: armsUp.hipNear + bounce * 0.3, kneeNear: armsUp.kneeNear - bounce * 0.7, hipFar: armsUp.hipFar + bounce * 0.15, kneeFar: armsUp.kneeFar - bounce * 0.7, belly: Math.sin(beat * 2) * body.heavy };
  }
}

export function frameOf(m: Motion, body: Body): Frame {
  const moving = m.run > 0.07;
  const base = moving ? running(m, body) : m.guard && !m.pose ? guarding(m) : waiting(m.pose ? { ...m, clock: 0, luck: 0 } : m, body);
  if (m.act) return m.act.pose(base);
  switch (m.pose) {
    case "dive": return m.save ? savingFrame(m.save, body) : base;
    case "slip": return slipping(m);
    case "down": return lyingHurt(m);
    case "cheer": return celebrating(m, body, base);
    case "sad": return sad(m, base);
    case "listen": return { ...base, ...AKIMBO, nod: 0.12 + Math.sin(m.clock * 3 + m.luck * 9) * 0.08 };
    case "limp": return { ...base, hipNear: 0.1, kneeNear: -0.15, roll: Math.sin(m.phase) * 0.16, lean: 0.24, nod: 0.3, armNear: 0.55, elbowNear: 0.5 };
    case "shake": return { ...base, armNear: 1.35 + Math.sin(m.clock * 9) * 0.14, elbowNear: 0.1, lean: 0.12 };
    // Mašinka: ruce na ramenou toho před ním.
    case "train": return { ...base, armNear: 1.45, elbowNear: 0.1, armFar: 1.6, elbowFar: 0.05, lean: 0.06, hop: Math.abs(Math.sin(m.clock * 6)) * 0.9, nod: Math.sin(m.clock * 6) * 0.12, belly: Math.sin(m.clock * 12) * body.heavy };
  }
  if (m.shoved?.fall) return tumbling(m);
  if (m.rising !== null) return risingUp(m.rising, base);
  if (m.strike !== null) return m.thrown ? throwing(m.strike, base) : striking(m.strike, base, m.power);
  if (m.lunge !== null) return lunging(m.lunge, base);
  if (m.trap !== null && !m.guard) return trapping(m.trap, base);
  if (m.shoved) return staggering(m, base);
  if (m.holding) return { ...base, armNear: 0.8, elbowNear: 0.85, armFar: 0.7, elbowFar: 0.8, belly: 0 };
  return base;
}

/** Jak rychle se klouby dostanou do nové polohy: kop a skok jsou prudké, zbytek plynulý. */
export const stiffness = (m: Motion) => (m.act ? m.act.stiff ?? 20 : m.rising !== null && !m.pose ? 9 : m.strike !== null || m.pose === "dive" || m.pose === "slip" || m.lunge !== null || m.trap !== null || m.shoved !== null ? 60 : m.run > 0.07 && !m.pose ? 34 : 16);

/** Která noha stojí tam, kde došlápla (1), a kterou vede póza (0). */
export function gripOf(m: Motion): { near: number; far: number } {
  const loose = { near: 0, far: 0 }, firm = { near: 1, far: 1 }, support = { near: 0, far: 1 };
  if (m.act) return m.act.loose ? loose : firm;
  if (m.pose === "dive") return m.save && (STANDING.includes(m.save.kind) || m.save.since < -0.27) ? firm : loose;
  if (m.pose === "slip" || m.pose === "down") return loose;
  if (m.pose === "cheer") return (m.party === "knees" && m.since >= 0.55) || (m.party === "carp" && m.since >= 0.5) || (m.party === "dance" && m.run <= 0.07) ? loose : firm;
  if (m.pose !== null) return firm;
  if (m.shoved?.fall || m.rising !== null) return loose;
  if (m.strike !== null) return m.thrown ? firm : support;
  if (m.lunge !== null) return loose;
  return m.trap !== null && !m.guard ? support : firm;
}

/** Jak vysoko hráč při běhu nese kyčle. Mezi kroky ho to nadnese, nad stojnou nohou klesne. */
export function hipsOf(m: Motion, still: Frame, body: Body, share: number, contact: number): number {
  const run = clamp(m.run / 0.25, 0, 1), bounce = 0.055 * m.run * (1 - body.heavy * 0.4) * Math.cos(2 * Math.PI * (share - (1 + contact) / 2));
  return lerp(hipHeight(still, body), body.leg * (0.955 - 0.05 * m.run - 0.02 * body.heavy + bounce), run);
}

export function blend(from: Frame, to: Frame, share: number): Frame {
  const next = { ...to };
  for (const joint of JOINTS) next[joint] = lerp(from[joint], to[joint], share);
  // Po saltu je tělo zase rovně a zpátky se neodmotává.
  next.tilt = to.tilt - angleGap(from.tilt, to.tilt) * (1 - share);
  return next;
}

/** Výška kyčlí nad zemí: stojí se na té noze, která dosáhne níž, ať už chodidlem, nebo kolenem. */
export function hipHeight(f: Frame, body: Body): number {
  const half = body.leg / 2;
  const depth = (hip: number, knee: number, splay: number) => { const bend = half * Math.cos(hip); return Math.max(bend, bend + half * Math.cos(hip + knee)) * Math.cos(splay); };
  return lerp(Math.max(depth(f.hipNear, f.kneeNear, f.splayNear), depth(f.hipFar, f.kneeFar, f.splayFar)), body.waist * 0.72 + Math.max(0, Math.sin(f.tilt)) * body.belly * 0.8, clamp(f.lie, 0, 1));
}
