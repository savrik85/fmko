/**
 * Oslavy gólu: scénky, které u postranní čáry zahraje celá čtveřice. Tady je, kdo v nich kdy kde stojí a co dělá.
 * Hraje se jen s tím, co mají hráči po ruce, tedy tělem a vlastním dresem: veslo ani prut na hřišti nikdo nemá, předvádí je.
 * Časy `s` jsou vteřiny od chvíle, kdy jsou všichni na místě.
 */
import { bodyOf, type Body } from "./body";
import { along, flopping, hipHeight, STAND, type Frame } from "./frame";
import { clamp, DEPTH, hashOf, lerp, type Point } from "./math";
import { ease, lifted, pulse, squat } from "./saves";
import { seededRandom } from "./stage";
import type { HallPerson } from "./types";

/**
 * `pile` = všichni na střelce, `bowling` = spoluhráči padají jako kuželky, `rowing` = osma s kormidelníkem, `angler` = vytáhne kapra,
 * `shoulders` = nesou ho na ramenou, `tree` = stojí jako stromeček a tančí kolem něj, `gymnast` = salto před porotou, `blind` = dres přes
 * hlavu, `shoeshine` = leštění kopačky, `choir` = koledníci, `bump` = obr odráží spoluhráče břichem.
 */
const DECK = ["pile", "bowling", "rowing", "angler", "shoulders", "tree", "gymnast", "blind", "shoeshine", "choir"] as const;
export type Act = (typeof DECK)[number] | "bump";
export const ACTS: readonly Act[] = [...DECK, "bump"];

export interface Party {
  act: Act;
  /** Kdy padl gól, kdy jsou všichni na místě a kdy scénka končí. */
  from: number; start: number; to: number;
  spot: Point;
  /** Kterým směrem se scénka hraje: 1 doprava, −1 doleva. */
  way: 1 | -1;
  /** Figury a lidé podle rolí; role 0 je hlavní. */
  cast: number[]; people: HallPerson[];
}

/** Co dělá jeden z účinkujících. `x` je po směru scénky, `yaw` 0 kouká po směru a π/2 k divákovi. */
export interface Part extends Point {
  yaw: number;
  /** Póza; `base` je běh nebo stoj, ze kterého se dá vyjít. */
  pose: (base: Frame) => Frame;
  /** Nohy vede póza, ne kroky po palubovce. */
  loose?: boolean;
  /** Jak rychle se do pózy dostane. */
  stiff?: number;
  /** Končí na zemi, bude se muset zvednout. */
  down?: boolean;
  /** Má dres přetažený přes hlavu. */
  hood?: boolean;
}

/** Kdo má takové břicho, ten slaví jím. */
export const isGiant = (p: HallPerson | null): boolean => p !== null && bodyOf(p).belly > 0.95;
/** Kolikátý gól zápasu, taková oslava: než se nějaká zopakuje, vystřídají se všechny. `first` = v zápase ještě žádný obr neskóroval. */
export function actFor(matchId: string, nth: number, scorer: HallPerson | null, first: boolean): Act {
  if (first && isGiant(scorer)) return "bump";
  const random = seededRandom(`${matchId}:party`), deck: Act[] = [...DECK];
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck[nth % deck.length];
}

/** Rozdělí role: střelec má hlavní, největší kus jde na hromadu poslední a na udici jako první. */
export function castOf(act: Act, scorer: number, friends: number[], people: (HallPerson | null)[]): number[] {
  const size = (f: number) => { const p = people[f]; return p ? bodyOf(p).mass : 0; }, light = [...friends].sort((a, b) => size(a) - size(b));
  return [scorer, ...(act === "angler" ? light.reverse() : light)];
}

const SHOUTS: Record<Act, string[]> = {
  pile: ["Nemůžu dejchat!", "Slezte ze mě!", "Hromada!"], bowling: ["Strike!", "Všech devět!"], rowing: ["A ráááz! A dvááá!", "Zaber, zaber!"],
  angler: ["Bere! Bere!", "Ten má aspoň metrák!"], shoulders: ["Hyjé, hyjé!", "Hlavně ho nepusť!"], tree: ["Kolem dokola!", "Letos máme živý stromeček!"],
  gymnast: ["Za dopad dolů!", "Olympiáda volá!"], blind: ["Kde je branka?", "Doleva! Ne, tvoje doleva!"],
  shoeshine: ["Ať se blejská!", "Ještě tkaničku!"], choir: ["Nesem vám noviny!", "Druhá sloka, chlapi!"], bump: ["Pozor, břicho!", "Další, prosím!"],
};
export const partyShouts = (act: Act): readonly string[] => SHOUTS[act];

interface Moment { s: number; end: number; role: number; count: number; body: Body; bodies: Body[]; luck: number }
type Scene = (m: Moment) => Part;

const LAID = 1.5;
/** Obě ruce nad hlavou, mává s nimi. */
const cheering = (base: Frame, s: number, luck: number): Frame => { const wave = Math.sin(s * 11 + luck * 8) * 0.22; return { ...base, armNear: 2.85 + wave, elbowNear: 0.15, armFar: 3.15 - wave, elbowFar: 0.1, openNear: 0.42, openFar: 0.42, nod: -0.25, lean: -0.06 }; };
/** Skáče radostí; `since` je od prvního odrazu. */
const jumping = (base: Frame, since: number, luck: number): Frame => ({ ...cheering(base, since, luck), hop: Math.abs(Math.sin(since * (6.4 + luck))) * 2.2 });
const sitting = (over: Partial<Frame>): Frame => ({ ...STAND, lie: 1, hipNear: 1.5, kneeNear: -0.12, hipFar: 1.42, kneeFar: -0.16, ...over });
const onBelly = (over: Partial<Frame>): Frame => ({ ...STAND, tilt: LAID, lie: 1, lean: -0.12, nod: -0.4, armNear: 2.5, elbowNear: 0.4, armFar: 2.7, elbowFar: 0.3, openNear: 0.5, openFar: 0.5, hipNear: -0.05, kneeNear: -0.3, hipFar: 0.05, kneeFar: -0.2, ...over });
/** Na zádech s nohama nahoře; `kick` jimi zakope. */
const onBack = (kick: number): Frame => ({ ...STAND, tilt: -LAID, lie: 1, hipNear: 1.15 + kick, kneeNear: -0.5, hipFar: 1.4 - kick, kneeFar: -0.75, armNear: 1.25, elbowNear: 0.2, openNear: 1.1, armFar: 1.1, elbowFar: 0.2, openFar: 1.1, nod: 0.35 });
const KNEELING = { hipNear: 0.12, kneeNear: -1.68, hipFar: 0.12, kneeFar: -1.68 } as const;
/** Odletí dozadu a dopadne na záda: `u` je kolik z pádu už uběhlo, `above` jak vysoko byl, když to přišlo. */
const knocked = (body: Body, u: number, kick: number, height: number, above = 0): Frame => { const lying = onBack(kick), s = ease(u); return u >= 1 ? lying : lifted({ ...lying, tilt: -LAID * s, lie: 0 }, body, lerp(body.leg + above, hipHeight(lying, body), s) + Math.sin(u * Math.PI) * height); };

/** Kdy na hromadu dopadne kdo. */
const LANDINGS = [0, 0.5, 1.05, 1.6] as const;
const thick = (b: Body) => b.waist * 1.6 + b.belly * 0.5;
/** Kdy koule vyjede z ruky a kdy trefí první kuželku. */
const BOWL = { roll: 0.6, strike: 1.15 } as const;
const STROKE = 0.85;
/** Jak dlouho trvá jedno zatáhnutí za prut. */
const REEL = 0.6;
/** Kdy porota zvedne ruce s plným počtem. */
const VERDICT = 1.75;
const CRASH = 1.65;
/** Kdy se kdo odrazí od břicha. */
const BUMPS = [0, 0.72, 1.34, 1.96] as const;

/** Jak daleko loď od začátku dojela. */
const sailed = (s: number) => 5.4 * s - Math.sin((s / STROKE) * Math.PI * 2) * 0.45;
/** Jak silně rybář zrovna táhne, 0 až 1. */
const pullAt = (s: number) => Math.max(0, Math.sin((s / REEL) * Math.PI * 2 - 0.6));
/** Fáze záběru: 1 = předkloněný na začátku, −1 = zakloněný na konci. Poslední veslař to má vždycky naopak. */
const strokeAt = (s: number, role: number, count: number) => Math.cos((s / STROKE) * Math.PI * 2 + (role === count - 1 && count > 2 ? 2.6 : 0));

const SCENES: Record<Act, Scene> = {
  // Střelec leží na břiše a ostatní po něm skáčou střídavě z obou stran, nejtěžší nakonec.
  pile({ s, end, role, count, body, bodies, luck }) {
    const side = role % 2 ? 1 : -1, landing = LANDINGS[role], off = ease((s - (end - 0.45)) / 0.45), yaw = role % 2 ? Math.PI : 0;
    const level = bodies.slice(0, role).reduce((h, b) => h + thick(b), 0), squash = LANDINGS.reduce<number>((sum, at, k) => (k > role && k < count ? sum + pulse(s - at, 7) * (0.35 + bodies[k].heavy * 0.9) : sum), 0);
    if (role === 0 || s >= landing) {
      const kick = Math.sin(s * 15 + role * 2), hurt = Math.min(1, squash * 1.4);
      return {
        x: (role ? side * 0.9 : 0) + off * side * (role ? 3.5 + role * 1.4 : 0.6), y: role * 0.14 + off * (role - 1) * 1.1, yaw, loose: true, stiff: 40, down: true,
        pose: () => onBelly({ hop: Math.max(-0.4, level * (1 - off) - squash), armNear: 2.4 + kick * 0.45, armFar: 2.7 - kick * 0.45, kneeNear: -0.75 - kick * 0.65, kneeFar: -0.75 + kick * 0.65, nod: -0.4 - hurt * 0.4, lean: -0.12 - hurt * 0.25 }),
      };
    }
    const lead = Math.min(0.75, landing), run = clamp((s - landing + lead) / lead, 0, 1) ** 1.7, flight = clamp((s - (landing - 0.3)) / 0.3, 0, 1), top = level + hipHeight(onBelly({}), body);
    return {
      x: side * lerp(9 + role * 2.5, 0.9, run), y: role * 0.14, yaw, loose: flight > 0, stiff: 50,
      pose: (base) => (flight <= 0 ? cheering(base, s, luck) : lifted({ ...onBelly({ armNear: 2.9, armFar: 3, elbowNear: 0.1, elbowFar: 0.1 }), tilt: lerp(0.3, LAID, flight), lie: 0 }, body, lerp(body.leg * 0.95, top, flight) + Math.sin(flight * Math.PI) * 2.6)),
    };
  },

  // Střelec se rozmáchne, jako že koulí. Poslední kuželka se ještě chvíli viklá.
  bowling({ s, role, count, body, luck }) {
    if (role === 0) return {
      x: along(s, [[0, -15], [0.5, -9.5], [0.95, -8.5]]), y: 0, yaw: 0, stiff: 40,
      pose: (base) => (s > BOWL.strike + 0.05 ? jumping(base, s - BOWL.strike - 0.05, luck) : { ...base, lean: along(s, [[0, 0.15], [0.35, 0.3], [0.6, 0.68], [1.05, 0.4]]), armNear: along(s, [[0, -0.2], [0.35, -1.5], [0.62, 1.3], [1, 1.9]]), elbowNear: 0.05, openNear: 0.1, armFar: -0.5, elbowFar: 0.2, openFar: 0.9, nod: -0.3 }),
    };
    const last = role === count - 1, falls = BOWL.strike + (last ? 0.8 : (role - 1) * 0.1), since = s - falls, side = role === 1 ? 0 : role === 2 ? -1 : 1, x = role === 1 ? 9.5 : 13.5, y = side * 3.4;
    if (since < 0) {
      const wobble = last && s > BOWL.strike ? Math.sin((s - BOWL.strike) * 17) * 0.24 * ease((s - BOWL.strike) / 0.3) : 0;
      return { x, y, yaw: 2.5, loose: true, stiff: 40, pose: () => ({ ...STAND, hipNear: 0, kneeNear: 0, hipFar: 0, kneeFar: 0, splayNear: 0, splayFar: 0, armNear: 0, elbowNear: 0.05, openNear: 0.05, armFar: 0, elbowFar: 0.05, openFar: 0.05, lean: 0, roll: wobble }) };
    }
    const u = clamp(since / 0.42, 0, 1);
    return { x: x + ease(u) * 5, y: y + side * u * 1.4, yaw: 2.5, loose: true, stiff: 60, down: true, pose: () => knocked(body, u, Math.sin(s * 9 + role) * 0.25, 2.8) };
  },

  // Osma bez vesel: kormidelník řve do dlaní, ostatní sedí zády po směru a zabírají.
  rowing({ s, role, count }) {
    if (role === 0) { const beat = Math.sin((s / STROKE) * Math.PI * 2); return { x: sailed(s), y: 0, yaw: 0, loose: true, stiff: 26, down: true, pose: () => sitting({ hipNear: 1.9, kneeNear: -1.1, hipFar: 1.8, kneeFar: -1, lean: 0.08 - beat * 0.16, armNear: 1.5, elbowNear: 1.3, openNear: 0.1, armFar: 1.45, elbowFar: 1.35, openFar: 0.1, nod: -0.15 }) }; }
    const c = strokeAt(s, role, count), bent = (c + 1) / 2;
    return {
      x: sailed(s) + 1 + role * 5.6, y: 0, yaw: Math.PI, loose: true, stiff: 30, down: true,
      pose: () => sitting({ hipNear: 1.5 + bent * 0.55, kneeNear: -0.1 - bent * 1.15, hipFar: 1.46 + bent * 0.55, kneeFar: -0.12 - bent * 1.15, lean: 0.02 + c * 0.42, armNear: lerp(-0.25, 1.35, bent), elbowNear: lerp(1.75, 0.05, bent), armFar: lerp(-0.25, 1.4, bent), elbowFar: lerp(1.75, 0.05, bent), openNear: 0.12, openFar: 0.12, nod: -c * 0.2 }),
    };
  },

  // Rybář tahá prut, který nemá, druhý ho drží, aby nespadl do vody, a kapr sebou mrská.
  angler({ s, end, role, body, luck }) {
    const pull = pullAt(s), since = s - (end - 0.5), landed = since > 0;
    if (role === 0) return { x: 0, y: 0, yaw: 0, loose: !landed, stiff: 24, pose: (base) => (landed ? jumping(base, since, luck) : { ...STAND, ...squat(body, body.leg * 0.86), hipNear: 0.75, kneeNear: -0.75, lean: -0.18 - pull * 0.3, armNear: 1.45 - pull * 0.55, elbowNear: 0.15 + pull * 1.35, openNear: 0, armFar: 1.3 - pull * 0.55, elbowFar: 0.2 + pull * 1.35, openFar: 0, nod: 0.1 - pull * 0.25 }) };
    if (role === 1) { const steps = end / REEL, k = s / REEL, whole = Math.floor(k); return { x: lerp(23, 8.5, clamp((whole + ease((k - whole) * 1.7)) / (steps - 0.6), 0, 1)), y: 0.4, yaw: Math.PI, loose: true, stiff: 40, down: true, pose: () => flopping(s) }; }
    if (role === 2) return { x: -3.6 - pull * 0.5, y: -0.4, yaw: 0, loose: !landed, stiff: 24, pose: (base) => (landed ? jumping(base, since, luck) : { ...STAND, ...squat(body, body.leg * 0.84), hipNear: 0.8, kneeNear: -0.8, lean: -0.2 - pull * 0.28, armNear: 1.35, elbowNear: 0.05, armFar: 1.4, elbowFar: 0.05, openNear: 0, openFar: 0 }) };
    return { x: lerp(6, 4.5, clamp(s / end, 0, 1)), y: 3.6, yaw: 0.15, loose: true, stiff: 24, pose: () => ({ ...STAND, ...squat(body, body.leg * 0.78), lean: 0.55 + Math.sin(s * 6) * 0.08, armNear: 1.1, elbowNear: 0.1, armFar: 1.2, elbowFar: 0.2, openNear: 0, openFar: 0, nod: -0.35 }) };
  },

  // Nejsilnější si střelce vysadí na ramena a nese ho podél lajny, ostatní běží s nimi.
  shoulders({ s, end, role, count, body, bodies, luck }) {
    const mount = bodies[count - 1], x = along(s, [[0, 0], [0.5, 0], [0.9, 2], [3.4, 22]]), on = ease(s / 0.5) * (1 - ease((s - end + 0.45) / 0.42)), bounce = Math.abs(Math.sin(s * 10));
    if (role === 0) {
      const wave = Math.sin(s * 12) * 0.28, seat = mount.leg + mount.torso * 0.98 + bounce * 0.35, up = Math.min(1, on * 1.25);
      return { x: x - lerp(4.6, 1.35, on), y: 0.15, yaw: 0, loose: true, stiff: 44, pose: () => lifted({ ...STAND, lean: 0.06 - wave * 0.25, hipNear: 1.35 * up, kneeNear: -1.3 * up, hipFar: 1.3 * up, kneeFar: -1.25 * up, splayNear: 0.25 * up, splayFar: 0.25 * up, armNear: 2.7 + wave, elbowNear: 0.1, openNear: 0.45, armFar: 2.9 - wave, elbowFar: 0.1, openFar: 0.45, nod: -0.2 }, body, lerp(body.leg * 0.98, seat, on)) };
    }
    // Drží ho za holeně, ať nespadne.
    if (role === count - 1) return { x, y: 0, yaw: 0, stiff: 34, pose: (base) => ({ ...base, lean: 0.1 + Math.sin(s * 5) * 0.05, armNear: lerp(0.4, 0.75, on), elbowNear: lerp(0.8, 1.75, on), openNear: 0.2, armFar: lerp(0.4, 0.75, on), elbowFar: lerp(0.8, 1.75, on), openFar: 0.2, nod: -0.05, hop: bounce * 0.35 * on }) };
    return { x: x + (role === 1 ? 8 : -9.5), y: role === 1 ? 2.4 : -1.6, yaw: 0, stiff: 28, pose: (base) => cheering(base, s, luck) };
  },

  // Stojí s rozpaženýma rukama jako stromeček a ostatní kolem něj tančí.
  tree({ s, role, count }) {
    if (role === 0) return { x: 0, y: 0, yaw: Math.PI / 2, loose: true, stiff: 16, pose: () => ({ ...STAND, hipNear: 0, kneeNear: 0, hipFar: 0, kneeFar: 0, splayNear: 0.04, splayFar: 0.04, armNear: 0.05, elbowNear: 0, openNear: 0.88, armFar: 0.05, elbowFar: 0, openFar: 0.88, roll: Math.sin(s * 3) * 0.05, nod: -0.12 }) };
    const angle = s * 2.1 + 0.5 + ((role - 1) / (count - 1)) * Math.PI * 2, wide = 11, deep = 5.6, vx = -Math.sin(angle) * wide, vy = (Math.cos(angle) * deep) / DEPTH;
    return { x: Math.cos(angle) * wide, y: Math.sin(angle) * deep, yaw: Math.atan2(vy, vx), stiff: 24, pose: (base) => ({ ...base, armNear: 0.2, elbowNear: 0.1, openNear: 1.5, armFar: 0.2, elbowFar: 0.1, openFar: 1.5, hop: Math.abs(Math.sin(s * 8 + role)) * 1.1, nod: -0.2 }) };
  },

  // Salto, dopad se zapotácením a pak na zadek. Porota mu na prstech ukáže plný počet.
  gymnast({ s, role, body, luck }) {
    if (role > 0) return { x: 5.5 + role * 5.9, y: -1.5 + (role % 2) * 1.2, yaw: 1.75, stiff: 22, pose: () => (s > VERDICT + role * 0.13 ? { ...STAND, armNear: 2.95, elbowNear: 0.1, openNear: 0.1, armFar: 2.95, elbowFar: 0.1, openFar: 0.1, nod: -0.1 } : { ...STAND, armNear: 0.75, elbowNear: 1.5, openNear: -0.2, armFar: 0.75, elbowFar: 1.4, openFar: -0.2, nod: 0.05 + Math.sin(s * 5 + role) * 0.08 }) };
    const flip = clamp((s - 0.5) / 0.55, 0, 1), sat = ease((s - 1.5) / 0.22), x = along(s, [[0, -15], [0.5, -6.5], [1.05, 1.5], [1.5, 2.6], [1.72, 1.6]]), wild = Math.sin(s * 21);
    if (s < 0.5) return { x, y: 1, yaw: 0, stiff: 40, pose: (base) => ({ ...cheering(base, s, luck), lean: 0.2 }) };
    if (flip < 1) return { x, y: 1, yaw: 0, loose: true, stiff: 90, pose: () => { const tuck = Math.sin(flip * Math.PI); return lifted({ ...STAND, tilt: flip * Math.PI * 2, hipNear: tuck * 1.9, kneeNear: -tuck * 2.1, hipFar: tuck * 1.8, kneeFar: -tuck * 2, armNear: lerp(2.9, 1.2, tuck), elbowNear: tuck * 0.7, armFar: lerp(2.9, 1.2, tuck), elbowFar: tuck * 0.7, nod: tuck * 0.5 }, body, body.leg + tuck * 4.6); } };
    if (sat <= 0) return { x, y: 1, yaw: 0, loose: true, stiff: 30, pose: () => ({ ...STAND, ...squat(body, body.leg * lerp(1, 0.86, ease((s - 1.05) / 0.12))), lean: -0.05 + wild * 0.22, armNear: 1.6 + wild * 1.2, armFar: 1.6 - wild * 1.2, openNear: 1, openFar: 1, elbowNear: 0.1, elbowFar: 0.1 }) };
    return { x, y: 1, yaw: 0.5, loose: true, stiff: 40, down: true, pose: () => lifted(sitting({ lie: sat, lean: -0.12, splayNear: 0.3, splayFar: 0.3, hipNear: lerp(0.6, 1.5, sat), hipFar: lerp(0.6, 1.46, sat), armNear: 2.7, armFar: 2.7, openNear: 0.5, openFar: 0.5, elbowNear: 0.1, elbowFar: 0.1, nod: -0.2 }), body, lerp(body.leg * 0.86, body.waist * 0.72, sat)) };
  },

  // S dresem přes hlavu kličkuje poslepu, až to do někoho napálí.
  blind({ s, role, body, luck }) {
    const swerve = Math.sin(s * 3.6) * 4.2 * clamp((CRASH - s) / 0.5, 0, 1), since = s - CRASH, u = clamp(since / 0.42, 0, 1);
    if (role === 0) {
      if (since >= 0) return { x: 5.6 - ease(u) * 3.4, y: 0.6, yaw: 0, loose: true, stiff: 60, down: true, hood: true, pose: () => knocked(body, u, Math.sin(s * 12) * 0.35, 1.6) };
      const vx = 11.5, vy = Math.cos(s * 3.6) * 15 * clamp((CRASH - s) / 0.5, 0, 1);
      return { x: 5.6 + since * vx, y: 0.6 + swerve, yaw: Math.atan2(vy, vx), stiff: 30, hood: true, pose: (base) => ({ ...base, armNear: 1.55 + Math.sin(s * 7) * 0.25, elbowNear: 0.1, openNear: 0.45, armFar: 1.55 - Math.sin(s * 7) * 0.25, elbowFar: 0.1, openFar: 0.45, lean: 0.12, roll: Math.sin(s * 7) * 0.12 }) };
    }
    if (role === 1) return since >= 0
      ? { x: 8.6 + ease(u) * 5, y: 0, yaw: 2.2, loose: true, stiff: 60, down: true, pose: () => knocked(body, u, Math.sin(s * 10) * 0.25, 2.2) }
      : { x: 8.6, y: 0, yaw: 1.5, stiff: 18, pose: () => ({ ...STAND, armNear: -0.22, elbowNear: 0.78, openNear: 0.86, armFar: -0.18, elbowFar: 0.78, openFar: 0.86, nod: 0.05 + Math.sin(s * 4) * 0.06 }) };
    // Ostatní uskočí a pak se popadají za břicho.
    const x = role === 2 ? -7 : 1.5, y = role === 2 ? -5 : -6.2, dodge = pulse(s - (role === 2 ? 0.35 : 0.9), 4);
    return { x, y: y - dodge * 1.2, yaw: along(s, [[0, 1.2], [1, 0.5]]), stiff: 24, pose: (base) => (since > 0.15 ? { ...STAND, ...squat(body, body.leg * 0.9), lean: 0.75 + Math.sin(s * 16) * 0.09, armNear: 0.75, elbowNear: 1.2, openNear: 0, armFar: 0.75, elbowFar: 1.2, openFar: 0, nod: -0.25 } : { ...base, armNear: 1.4, elbowNear: 0.05, armFar: 2.6, elbowFar: 0.3, openNear: 0.2, openFar: 0.4, hop: dodge * 2, nod: -0.1 + luck * 0.05 }) };
  },

  // Pán si nechá rukou vyleštit kopačku, zbytek se mu klaní.
  shoeshine({ s, role }) {
    if (role === 0) return { x: 0, y: 0, yaw: 0.35, loose: true, stiff: 16, pose: () => ({ ...STAND, hipFar: -0.04, kneeFar: -0.04, hipNear: 1.12, kneeNear: -0.72, armNear: -0.22, elbowNear: 0.78, openNear: 0.86, armFar: -0.18, elbowFar: 0.78, openFar: 0.86, lean: -0.14, nod: -0.32 + Math.sin(s * 2.4) * 0.08 }) };
    if (role === 1) { const rub = Math.sin(s * 22); return { x: 5.4, y: 0.5, yaw: Math.PI, loose: true, stiff: 40, down: true, pose: () => ({ ...STAND, hipNear: 0.1, kneeNear: -1.62, hipFar: 1.42, kneeFar: -1.46, lean: 0.42, armNear: 1.05 + rub * 0.22, elbowNear: 0.25 - rub * 0.2, armFar: 1.05 - rub * 0.22, elbowFar: 0.25 + rub * 0.2, openNear: 0, openFar: 0, nod: 0.1 }) }; }
    const bow = (1 - Math.cos(s * 5.2 + role)) / 2;
    return { x: role === 2 ? -7.5 : -11.5, y: role === 2 ? -1.8 : 1.8, yaw: 0, loose: true, stiff: 20, down: true, pose: () => ({ ...STAND, ...KNEELING, lean: lerp(-0.05, 1.3, bow), armNear: lerp(2.9, 2.6, bow), armFar: lerp(2.95, 2.65, bow), elbowNear: 0.1, elbowFar: 0.1, openNear: 0.2, openFar: 0.2, nod: lerp(-0.2, 0.3, bow) }) };
  },

  // Sbor se drží kolem ramen a kolébá se do rytmu, poslední zpívá sólo, o které nikdo nestál.
  choir({ s, role, count }) {
    const beat = s * 5;
    if (role === 0) return { x: 8.6, y: 2.6, yaw: Math.PI - 0.15, stiff: 26, pose: () => ({ ...STAND, armNear: 1.75 + Math.sin(beat * 2) * 0.55, elbowNear: 0.4, openNear: 0.35 + Math.cos(beat) * 0.3, armFar: 1.75 + Math.sin(beat * 2) * 0.55, elbowFar: 0.4, openFar: 0.35 + Math.cos(beat) * 0.3, lean: 0.12 + Math.sin(beat * 2) * 0.08, nod: Math.sin(beat * 2) * 0.12, hop: Math.max(0, Math.sin(beat)) * 0.5 }) };
    const solo = role === count - 1 && s > 1.1, x = 2.4 - (role - 1) * 4.5;
    return { x, y: solo ? 0.8 : -0.4, yaw: Math.PI / 2, stiff: 18, pose: () => ({ ...STAND, roll: Math.sin(beat) * 0.15, ...(solo ? { armNear: 1.3 + Math.sin(s * 6) * 0.15, elbowNear: 0.2, openNear: 1.15, armFar: 1.7 - Math.sin(s * 6) * 0.15, elbowFar: 0.2, openFar: 1.15, lean: -0.2, nod: -0.3 } : { armNear: 0.1, elbowNear: 0.1, openNear: 1.25, armFar: 0.1, elbowFar: 0.1, openFar: 1.25, nod: -0.2 + Math.sin(beat * 2) * 0.1 }) }) };
  },

  // Obr stojí jako skála a kdo na něj skočí, ten letí zpátky.
  bump({ s, role, count, body, bodies, luck }) {
    const next = BUMPS.findIndex((at, k) => k > 0 && k < count && s < at + 0.3), facing = next < 0 ? count - 1 : next, reach = bodies[0].waist + bodies[0].belly * 0.86;
    if (role === 0) {
      const hit = Math.max(...BUMPS.map((at, k) => (k > 0 && k < count ? pulse(s - at + 0.05, 6) : 0))), done = next < 0;
      return { x: 0, y: 0, yaw: done ? 1.3 : facing % 2 ? 0.15 : Math.PI - 0.15, stiff: 30, pose: (base) => (done ? { ...cheering(base, s, luck), belly: Math.sin(s * 15) } : { ...STAND, openNear: 1, openFar: 1, armNear: -0.3, armFar: -0.3, elbowNear: 0.5, elbowFar: 0.5, lean: -0.12 - hit * 0.3, hop: hit * 0.9, belly: hit * 2.2, nod: -0.05 }) };
    }
    const side = role % 2 ? 1 : -1, at = BUMPS[role], since = s - at, touch = reach + body.waist * 0.9, u = clamp(since / 0.48, 0, 1), yaw = side > 0 ? Math.PI : 0;
    if (since >= 0) return { x: side * (touch + ease(u) * 9), y: 0.3, yaw, loose: true, stiff: 60, down: true, pose: () => knocked(body, u, Math.sin(s * 9 + role) * 0.2, 3.6, 1.8) };
    const run = clamp((s - at + 0.7) / 0.7, 0, 1) ** 1.6, jump = clamp((since + 0.24) / 0.24, 0, 1);
    return { x: side * lerp(touch + 12, touch, run), y: 0.3, yaw, stiff: 40, pose: (base) => ({ ...cheering(base, s, luck), openNear: 0.9, openFar: 0.9, lean: -0.1 - jump * 0.25, hop: Math.sin((jump * Math.PI) / 2) * 1.8 }) };
  },
};

/** Totéž zrcadlově: hraje se doleva a k divákovi je druhý bok. */
const mirrored = (f: Frame): Frame => ({
  ...f, hipNear: f.hipFar, hipFar: f.hipNear, kneeNear: f.kneeFar, kneeFar: f.kneeNear, armNear: f.armFar, armFar: f.armNear, elbowNear: f.elbowFar, elbowFar: f.elbowNear,
  openNear: f.openFar, openFar: f.openNear, splayNear: f.splayFar, splayFar: f.splayNear, roll: -f.roll, twist: -f.twist, spin: -f.spin, look: -f.look,
});

/** Co v čase `t` ve scénce dělá figura; před začátkem je to místo, kam má doběhnout. */
export function partOf(party: Party, figure: number, t: number): Part {
  const { act, start, to, spot, way, cast, people } = party, role = cast.indexOf(figure), end = to - start, bodies = people.map(bodyOf);
  const part = SCENES[act]({ s: clamp(t - start, 0, end), end, role, count: cast.length, body: bodies[role], bodies, luck: hashOf(people[role].id) });
  return { ...part, x: spot.x + way * part.x, y: spot.y + part.y, yaw: way > 0 ? part.yaw : Math.PI - part.yaw, pose: way > 0 ? part.pose : (base) => mirrored(part.pose(mirrored(base))) };
}

/** Scénka, ve které figura v čase `t` hraje, i s doběhem na místo. */
export const partyOf = (parties: readonly Party[], figure: number, t: number): Party | null => parties.find((p) => p.from <= t && t < p.to && p.cast.includes(figure)) ?? null;
/** Jestli scénka pro figuru končí na zemi. */
export const endsDown = (party: Party, figure: number): boolean => party.cast.includes(figure) && partOf(party, figure, party.to).down === true;

/** Kdy a u koho to v scénce zaduní. */
export function thudsOf({ act, start, cast, people }: Party): { figure: number; at: number; heavy: number }[] {
  const heavy = (role: number) => Math.max(0.25, bodyOf(people[role]).heavy);
  switch (act) {
    case "pile": return cast.slice(1).map((figure, i) => ({ figure, at: start + LANDINGS[i + 1], heavy: heavy(i + 1) }));
    case "bump": return cast.slice(1).map((figure, i) => ({ figure, at: start + BUMPS[i + 1] + 0.44, heavy: heavy(i + 1) }));
    case "blind": return cast.slice(0, 2).map((figure, i) => ({ figure, at: start + CRASH + 0.4, heavy: heavy(i) }));
    case "bowling": return cast.slice(1).map((figure, i) => ({ figure, at: start + BOWL.strike + (i === cast.length - 2 ? 0.8 : i * 0.1) + 0.4, heavy: heavy(i + 1) }));
    case "gymnast": return [{ figure: cast[0], at: start + 1.7, heavy: heavy(0) }];
    default: return [];
  }
}
