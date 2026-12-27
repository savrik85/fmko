/** Zákroky brankáře: jaký to bude, kam se kvůli němu musí postavit a jak u něj vypadá. Míče se dotkne přesně v čase `hit`. */
import { bodyOf, type Body } from "./body";
import { blend, hipHeight, STAND, type Frame } from "./frame";
import { clamp, lerp } from "./math";
import { add, axesOf, chestOf, limb, upperOf, within, type Vec3 } from "./rig";
import { COURT, DEPTH, GOAL, sizeAt, type Point, type Spot, type Stage } from "./stage";
import type { HallPerson } from "./types";

/**
 * `dive` = skok do strany (po zemi i do vinglu), `tip` = konečky prstů nad břevno, `leg` = vytažená noha, `star` = rozprostře se
 * proti střele, `chest` = chytí do náruče, `face` a `bum` = trefí ho do obličeje a do zadku, `frozen` = jen se ohlédne.
 */
export type SaveKind = "dive" | "tip" | "leg" | "star" | "chest" | "face" | "bum" | "frozen";
export interface Save {
  figure: number; kind: SaveKind;
  /** Odkdy se k tomu chystá, kdy se dotkne míče, kdy má míč zase v rukou a kdy zase stojí. */
  from: number; hit: number; back: number; to: number;
  /** Na kterou stranu jde: 1 k divákovi, −1 od něj. */
  way: 1 | -1;
  /** Kde má v čase `hit` ruce, nohu nebo tělo. */
  spot: Spot;
  /** `held` = míč drží, `parried` = vyrazil ho a dochytí, `beaten` = nedosáhl na něj. */
  outcome: "held" | "parried" | "beaten";
}
/** Zákrok očima postavy: časy od dotyku s míčem, výška míče v jejích vlastních mírách. */
export interface Saving { kind: SaveKind; since: number; until: number; /** 1 = na svoji pravou stranu. */ side: 1 | -1; /** Skáče směrem k divákovi. */ close: boolean; ball: number; outcome: Save["outcome"] }

/** Kdy se začne chystat, kdy se odrazí a jak dlouho se zvedá ze země. */
const LOAD = 0.4, LAUNCH = 0.27, RISE = 0.52;
/** Délka ruky a trupu od kyčlí ke špičkám prstů (násobky trupu). */
const REACH = 1.6;
export const ease = (u: number) => { const s = clamp(u, 0, 1); return s * s * (3 - 2 * s); };
const quick = (u: number) => Math.sin((clamp(u, 0, 1) * Math.PI) / 2);
/** Náraz: za tři snímky naplno, pak odezní. */
export const pulse = (since: number, fade: number) => (since < 0 ? 0 : Math.min(1, since / 0.05) * Math.exp(-since * fade));

/** Výška míče v mírách postavy a zpátky: tělo se kreslí o kousek nad palubovkou a míč má střed o jedničku výš, než kde leží. */
const inBody = (h: number, scale: number) => (h + 1) / scale - 0.3;
const inHall = (up: number, scale: number) => (up + 0.3) * scale - 1;

type Limb = { arm: number; elbow: number; open: number; hip: number; knee: number; splay: number };
/** Póza zadaná podle strany, na kterou se jde: `lead` je ta blíž k míči. */
const sided = (side: 1 | -1, lead: Limb, trail: Limb, rest: Partial<Frame>): Frame => {
  const [near, far] = side > 0 ? [lead, trail] : [trail, lead];
  return { ...STAND, armNear: near.arm, elbowNear: near.elbow, openNear: near.open, hipNear: near.hip, kneeNear: near.knee, splayNear: near.splay, armFar: far.arm, elbowFar: far.elbow, openFar: far.open, hipFar: far.hip, kneeFar: far.knee, splayFar: far.splay, ...rest };
};
/** Podřep, ve kterém jsou kyčle v dané výšce a chodidla pod nimi. */
export const squat = (body: Body, height: number) => { const bend = Math.acos(clamp(height / body.leg, 0.35, 0.995)); return { hipNear: bend, kneeNear: -2 * bend, hipFar: bend * 0.96, kneeFar: -2 * bend }; };
const ready = (body: Body): Frame => ({ ...STAND, ...squat(body, body.leg * 0.82), armNear: 0.42, elbowNear: 0.62, openNear: 0.8, armFar: 0.42, elbowFar: 0.62, openFar: 0.8, splayNear: 0.3, splayFar: 0.3, lean: 0.3, nod: -0.2 });
/** Dá postavě kyčle přesně do výšky `height`, ať stojí, letí, nebo leží. */
export const lifted = (f: Frame, body: Body, height: number): Frame => ({ ...f, hop: height - hipHeight(f, body) });

/** Skok do strany: přikrčí se, odrazí se jednou nohou, v letu se natáhne po míči, dopadne na bok, a co chytil, to si přitáhne k tělu. */
function dive({ since: s, until, side, close, ball, outcome }: Saving, body: Body): Frame {
  const high = clamp((ball - 2) / 7, 0, 1), low = 1 - clamp((ball - 1.8) / 2, 0, 1), turned = lerp(1.47, 0.78, high), ground = body.waist * 0.75;
  const contact = Math.max(ground + 0.1, ball - body.torso * REACH * Math.cos(turned)), landing = clamp(0.1 + Math.sqrt(contact - ground) * 0.09, 0.1, 0.3);
  const load = ease((s + LOAD) / 0.13), fly = ease((s + LAUNCH) / LAUNCH), fall = clamp(s / landing, 0, 1), lie = clamp((fall - 0.7) / 0.3, 0, 1), up = clamp((s - (until - RISE)) / RISE, 0, 1), settled = ease((s - landing) / 0.25);
  const air = sided(side,
    { arm: 2.95, elbow: 0.05, open: 0.12, hip: lerp(-0.18, 0.35, low), knee: lerp(-0.25, -1.45, low), splay: 0.08 },
    { arm: 2.8, elbow: 0.15, open: 0.06, hip: lerp(0.62, 0.15, low), knee: lerp(-1.05, -0.3, low), splay: lerp(0.32, 0.42, low) },
    { roll: side * turned, tilt: 0.06, lean: 0.02, nod: -0.15, look: side * (close ? -0.7 : 0.3) });
  const curl = outcome === "held"
    ? sided(side, { arm: 1.1, elbow: 0.9, open: 0.2, hip: 0.8, knee: -1.4, splay: 0 }, { arm: 1.1, elbow: 0.9, open: 0.2, hip: 1, knee: -1.55, splay: 0.12 }, { roll: side * 1.6, lean: 0.34, nod: 0.45, look: 0 })
    // Kdo ho nemá, zůstane natažený a pěstí praští do palubovky.
    : sided(side, { arm: 2.6 + (outcome === "beaten" && s > 0.45 ? Math.abs(Math.sin(s * 13)) * 0.5 : 0), elbow: 0.25, open: 0.1, hip: 0.1, knee: -0.5, splay: 0.05 }, { arm: 2, elbow: 0.7, open: 0.3, hip: 0.35, knee: -0.95, splay: 0.15 }, { roll: side * 1.6, lean: -0.08, nod: outcome === "beaten" ? 0.5 : -0.35 });
  let f = blend(blend(ready(body), sided(side, { arm: 0.2, elbow: 0.5, open: 0.7, hip: 0.95, knee: -1.5, splay: 0.35 }, { arm: 0.5, elbow: 0.4, open: 0.6, hip: 0.5, knee: -0.9, splay: 0.45 }, { roll: side * 0.3, lean: 0.42 }), load), air, fly);
  f = blend(f, curl, settled);
  if (s > 0) f = { ...f, roll: lerp(f.roll, side * 1.6, fall), lie };
  // Natočí se bokem k míči; kdo míč chytil směrem k divákovi, ten se s ním na zemi překulí, ať je vidět, že ho má.
  const over = close && outcome === "held" ? settled : 0;
  f = { ...f, spin: side * lerp(-0.5, -0.4, over) * fly, cheat: 1 - load, twist: close ? side * lerp(-0.65, 0.2, over) * fly : 0 };
  const height = s <= 0 ? lerp(body.leg * lerp(0.8, 0.68, load), contact, quick((s + LAUNCH) / LAUNCH)) : lerp(contact, ground, fall * fall) + 0.5 * high * Math.sin(Math.PI * clamp((s - landing) / 0.16, 0, 1));
  if (up <= 0) return lifted(f, body, height);
  const kneel: Frame = { ...STAND, hipNear: 1.4, kneeNear: -1.75, hipFar: 0.05, kneeFar: -1.6, lean: 0.42, nod: 0.1, armNear: 0.6, elbowNear: 0.6, armFar: 0.7, elbowFar: 0.6 };
  f = blend(blend(f, kneel, ease(up * 2)), { ...STAND, lean: 0.08 }, ease(up * 2 - 1));
  return lifted(f, body, lerp(height, hipHeight(f, body), ease(up * 2)));
}

/** Konečky prstů: vyskočí a jednou rukou míč zvedne nad břevno. */
function tip({ since: s, side, ball }: Saving, body: Body): Frame {
  const load = ease((s + LOAD) / 0.14), fly = ease((s + LAUNCH) / LAUNCH), lean = 0.5, contact = Math.max(body.leg, ball - body.torso * REACH * Math.cos(lean)), fall = clamp(s / 0.3, 0, 1), settle = ease((s - 0.3) / 0.4);
  const air = sided(side, { arm: 3, elbow: 0.06, open: 0.1, hip: -0.1, knee: -0.2, splay: 0.05 }, { arm: 0.3, elbow: 0.3, open: 1.2, hip: 0.75, knee: -1.25, splay: 0.2 }, { roll: side * lean, lean: -0.12, nod: -0.55 });
  const crouch = { ...ready(body), ...squat(body, body.leg * 0.72) };
  let f = blend(blend(ready(body), crouch, load), air, fly);
  f = blend(blend(f, crouch, ease((s - 0.1) / 0.22)), { ...STAND, nod: -0.35 }, settle);
  const height = s <= 0 ? lerp(hipHeight(crouch, body), contact, quick((s + LAUNCH) / LAUNCH)) : lerp(contact, hipHeight(crouch, body), fall * fall);
  return s < -LAUNCH || fall === 1 ? { ...f, hop: 0 } : lifted(f, body, height);
}

/** Vytažená noha: jedno koleno na zemi, druhá noha napjatá šikmo dopředu a ruce roztažené. */
function leg({ since: s, until, side, ball }: Saving, body: Body): Frame {
  const down = ease((s + 0.3) / 0.28) * (1 - ease((s - (until - RISE)) / RISE)), hips = body.leg * 0.5, splay = 0.62, hip = Math.acos(clamp((hips - Math.max(0.3, ball - 1)) / body.leg / Math.cos(splay), 0.05, 0.6)), after = ease(s / 0.25);
  const split = sided(side, { arm: 0.3, elbow: 0.15, open: 1.05, hip, knee: -0.04, splay }, { arm: 0.3, elbow: 0.2, open: 1.25, hip: 0.35, knee: -1.95, splay: 0.12 }, { roll: -side * 0.2, lean: -0.05, nod: lerp(0.3, -0.35, after), cheat: 0.5 });
  return blend(ready(body), split, down);
}

/** Rozprostře se: ruce i nohy od sebe, co největší. Napůl čelem k divákovi, ať je to vidět. */
function star({ since: s, until, side, close }: Saving, body: Body): Frame {
  const wide = ease((s + 0.28) / 0.26) * (1 - ease((s - 0.35) / (until - 0.35))), hit = pulse(s, 9), wave = Math.sin(s * 30) * hit * 0.2;
  const block: Frame = { ...STAND, armNear: 0.5 + wave, elbowNear: 0.08, openNear: 1.32, armFar: 0.5 - wave, elbowFar: 0.08, openFar: 1.32, hipNear: 0.22, kneeNear: -0.35, splayNear: 0.72, hipFar: 0.22, kneeFar: -0.35, splayFar: 0.72, lean: 0.05 - hit * 0.3, nod: -0.1 + hit * 0.4 - 0.3 * ease(s / 0.3), belly: -hit, spin: (close ? side : -side) * 0.55, hop: 1.1 * Math.sin(Math.PI * clamp((s + 0.24) / 0.42, 0, 1)) };
  return blend(ready(body), block, wide);
}

/** Do náruče: přikrčí se tak, aby míč šel na hrudník, náraz ho zakloní a míč schová. Pupkáč ho nejdřív ztlumí břichem. */
function chest({ since: s, ball }: Saving, body: Body): Frame {
  const set = ease((s + 0.3) / 0.28), hit = pulse(s, 6), hug = ease((s - 0.05) / 0.3), round = body.belly > 0.95 ? 1 : 0, low = clamp(ball - body.torso * (round ? 0.3 : 0.52), body.leg * 0.55, body.leg * 0.97);
  const wait: Frame = { ...STAND, ...squat(body, low), splayNear: 0.24, splayFar: 0.24, armNear: 1, elbowNear: 0.35, openNear: 0.35 + round * 0.8, armFar: 1, elbowFar: 0.35, openFar: 0.35 + round * 0.8, lean: 0.12 - round * 0.3, nod: 0.1 };
  const caught: Frame = { ...STAND, ...squat(body, body.leg * 0.84), splayNear: 0.2, splayFar: 0.2, armNear: 0.8, elbowNear: 0.9, armFar: 0.8, elbowFar: 0.9, lean: 0.34, nod: 0.4 };
  const f = blend(blend(ready(body), wait, set), caught, hug);
  return { ...f, lean: f.lean - hit * 0.36, nod: f.nod + hit * 0.3, belly: Math.sin(s * 26) * hit * (s > 0 ? 1.6 : 0) };
}

/** Rána do obličeje: hlava odlétne, ruce taky, a chvíli se motá. */
function face({ since: s, until, side, ball }: Saving, body: Body): Frame {
  const set = ease((s + 0.3) / 0.28), hit = pulse(s, 3.2), low = clamp(ball - body.torso - body.head * 0.85, body.leg * 0.55, body.leg * 0.97), dizzy = clamp(s / 0.3, 0, 1) * clamp((until - s) / 0.4, 0, 1);
  const f = blend(ready(body), { ...ready(body), ...squat(body, low), lean: 0.02, nod: 0 }, set);
  return { ...f, lean: f.lean - hit * 0.62, nod: f.nod - hit * 0.95, armNear: lerp(f.armNear, 0.9, hit), openNear: lerp(f.openNear, 1.4, hit), elbowNear: lerp(f.elbowNear, 0.1, hit), armFar: lerp(f.armFar, 0.9, hit), openFar: lerp(f.openFar, 1.4, hit), elbowFar: lerp(f.elbowFar, 0.1, hit), roll: side * Math.sin(s * 6.5) * 0.16 * dizzy, look: Math.sin(s * 9) * 0.5 * dizzy };
}

/** Rána do zadku: otočí se, schová hlavu, a pak se za to místo chytí a poskočí. */
function bum({ since: s, until, side }: Saving, body: Body): Frame {
  const away = ease((s + 0.36) / 0.3) * (1 - ease((s - (until - 0.45)) / 0.45)), sting = ease(s / 0.12) * (1 - ease((s - (until - 0.5)) / 0.4)), jump = clamp(s / 0.32, 0, 1);
  const hide: Frame = { ...STAND, ...squat(body, body.leg * 0.8), splayNear: 0.22, splayFar: 0.22, armNear: 2.6, elbowNear: 1.2, openNear: 0.7, armFar: 2.6, elbowFar: 1.2, openFar: 0.7, lean: 0.72, nod: 0.5 };
  const ouch: Frame = { ...STAND, armNear: -0.62, elbowNear: 0.62, openNear: 0.42, armFar: -0.62, elbowFar: 0.62, openFar: 0.42, lean: -0.16, nod: -0.4, look: side * 0.9, hipNear: 0.1, kneeNear: -0.5, hipFar: 0.2, kneeFar: -0.3 };
  return { ...blend(blend(ready(body), hide, away), ouch, sting), spin: side * Math.PI * away, hop: 1.7 * Math.sin(jump * Math.PI), cheat: 1 };
}

/** Jen se podíval, jak mu to letí kolem hlavy. */
function frozen({ since: s, side }: Saving, body: Body): Frame {
  const flinch = ease((s + 0.2) / 0.16) * (1 - ease((s - 0.25) / 0.3)), slump = ease((s - 0.3) / 0.4);
  return blend({ ...blend(ready(body), { ...ready(body), armNear: 1.6, elbowNear: 0.5, armFar: 1.5, elbowFar: 0.5, lean: -0.1, roll: -side * 0.16 }, flinch), look: side * 1.2 * ease((s + 0.12) / 0.14) }, { ...STAND, nod: 0.5, lean: 0.2 }, slump);
}

const MOVES: Record<SaveKind, (v: Saving, body: Body) => Frame> = { dive, tip, leg, star, chest, face, bum, frozen };
export const savingFrame = (v: Saving, body: Body): Frame => MOVES[v.kind](v, body);
/** Které zákroky drží nohy na zemi po celou dobu. */
export const STANDING: readonly SaveKind[] = ["chest", "face", "frozen"];
/** U kterých jde po míči rukama; `tip` jen tou bližší. */
const HANDS: readonly SaveKind[] = ["dive", "tip", "chest"];

/** Čím se zákrok dělá, měřeno od kyčlí ve chvíli dotyku. */
export function contactOf(v: Saving, f: Frame, body: Body, yaw: number): Vec3 {
  const upper = upperOf(f, body, yaw, null), front = body.shoulders * 0.84 + 1;
  switch (v.kind) {
    case "dive": return add(upper.near.hand, add(upper.far.hand, upper.near.hand, -1), 0.5);
    case "tip": return add(v.side > 0 ? upper.near.hand : upper.far.hand, [0, 0, 0.6]);
    case "leg": { const pelvis = axesOf(yaw + f.spin, f.tilt, f.roll), [hip, splay] = v.side > 0 ? [f.hipNear, f.splayNear] : [f.hipFar, f.splayFar]; return add(add(within(pelvis, 0.5, v.side * body.waist * 0.42, 0), limb(pelvis, hip, splay, v.side), body.leg * 0.95), [Math.cos(yaw) * 0.9, 0, 0.5]); }
    case "face": return within(upper.chest, body.head + 0.8, 0, body.torso + body.head * 0.85);
    case "bum": return [Math.cos(yaw) * (body.waist + 0.9), 0, 0.4];
    case "chest": return body.belly > 0.95 ? within(upper.chest, body.waist + body.belly * 0.8 + 0.7, 0, body.torso * 0.32) : within(upper.chest, front + 0.5, 0, body.torso * 0.55);
    default: return within(upper.chest, front, 0, body.torso * 0.5);
  }
}

/** Kam se brankář v čase dotyku postaví a kde přesně míč potká. `yaw` je směr z branky do hřiště, `wish` kudy střela letí. */
export function meet(person: HallPerson | null, kind: SaveKind, yaw: number, way: 1 | -1, wish: Spot, outcome: Save["outcome"]): { stand: Point; spot: Spot } {
  const body = bodyOf(person ?? { id: "", name: "" }), scale = sizeAt(wish.y), side = (way * Math.sign(Math.cos(yaw))) as 1 | -1;
  let h = wish.h, touch: Vec3 = [0, 0, 0];
  // Čahoun má ruce výš a prcek níž, než kam by střela letěla; po pár krocích se na výšce shodnou.
  for (let i = 0; i < 3; i++) {
    const v: Saving = { kind, since: 0, until: 1.2, side, close: way > 0, ball: inBody(h, scale), outcome }, f = savingFrame(v, body);
    touch = contactOf(v, f, body, yaw);
    h = Math.max(0, inHall(hipHeight(f, body) + f.hop + touch[2], scale));
  }
  return { stand: { x: wish.x - touch[0] * scale, y: wish.y - touch[1] * DEPTH * scale }, spot: { ...wish, h } };
}

// ─── Který zákrok to bude ───────────────────────────────────────────────────

/** Co o zákroku říká komentář, to se musí stát. */
const TOLD: [RegExp, SaveKind, "low" | "high" | null, Save["outcome"] | null][] = [
  [/obličej/, "face", null, "parried"], [/zadkem/, "bum", null, "parried"], [/noh(u|ou|ama)/, "leg", null, "parried"], [/srazil nad|natáhl ruku/, "tip", null, "parried"],
  [/včas dole|vylovil|skočil po míči/, "dive", "low", "held"], [/rozplácl|chytil střelu|chytá/, "dive", "high", "held"], [/vyrazil|odesílateli/, "dive", "high", "parried"], [/zavřel/, "star", null, "parried"], [/sám proti|hřebec|četl|drží/, "chest", null, "held"],
];
const USUAL: readonly [SaveKind, "low" | "high" | null, Save["outcome"]][] = [["dive", "high", "held"], ["dive", "low", "held"], ["dive", "high", "parried"], ["chest", null, "held"], ["leg", null, "parried"], ["tip", null, "parried"], ["star", null, "parried"], ["dive", "low", "parried"]];

/** Jak daleko před brankou má ruce ten, kdo skočí: nohy mu přitom zůstanou na čáře. */
export const DIVING = 8;
/** Vybere zákrok a místo, kudy střela letí. `out` je směr z branky do hřiště (1 doprava). */
export function chooseSave(st: Stage, text: string, gx: number, out: number, way: 1 | -1): { kind: SaveKind; outcome: Save["outcome"]; wish: Spot } {
  const told = TOLD.find(([pattern]) => pattern.test(text)), usual = st.pick(USUAL), [kind, height] = told ? [told[1], told[2]] : usual, outcome = told?.[3] ?? usual[2], u = st.random(), v = st.random();
  const at = (far: number, aside: number, h: number): Spot => ({ x: gx + out * far, y: COURT.midY + way * aside, h });
  switch (kind) {
    case "dive": return { kind, outcome, wish: height === "low" ? at(DIVING, lerp(4.2, GOAL.half - 1, u), lerp(0.2, 1.1, v)) : at(DIVING, lerp(4.5, GOAL.half - 1.2, u), lerp(3, 7.6, v)) };
    case "tip": return { kind, outcome, wish: at(4, lerp(2, 5.5, u), lerp(10.2, 11.2, v)) };
    case "leg": return { kind, outcome, wish: at(5, lerp(3, 5.5, u), 1) };
    default: return { kind, outcome, wish: at(5.6, lerp(0, 2.6, u), kind === "face" ? 10 : lerp(4.4, 6, v)) };
  }
}

// ─── Ruce na míči ───────────────────────────────────────────────────────────

export interface Grasp { near: number; far: number; /** Nakolik míč drží: 0 = letí si po svém, 1 = je v rukavicích. */ carried: number; /** Nakolik si ho už přitáhl k tělu. */ tucked: number }
/** Jak pevně brankář v tu chvíli míč drží. `back` je, kdy ho podle rozpisu má zase v rukou. */
export function graspOf(v: Saving, back: number): Grasp {
  const { since: s, kind, outcome, side } = v, none: Grasp = { near: 0, far: 0, carried: 0, tucked: 0 }, regain = clamp((s - (back - 0.22)) / 0.2, 0, 1);
  if (outcome === "beaten") return none;
  if (!HANDS.includes(kind)) return { ...none, near: regain, far: regain };
  const meeting = ease((s + 0.2) / 0.18);
  if (outcome === "held") return { near: meeting, far: meeting, carried: s >= 0 ? 1 - ease((s - (back - 0.3)) / 0.3) : 0, tucked: ease(s / 0.32) };
  const firm = Math.max(s <= 0 ? meeting : 1 - clamp(s / 0.1, 0, 1), 0), other = kind === "tip" ? 0 : firm;
  return { near: Math.max(regain, side > 0 ? firm : other), far: Math.max(regain, side > 0 ? other : firm), carried: 0, tucked: 0 };
}
/** Kde má míč přitažený k tělu, měřeno od kyčlí. */
export const tuckedAt = (f: Frame, body: Body, yaw: number): Vec3 => within(chestOf(f, yaw), body.shoulders * 0.84 + 0.8 + body.belly * 0.55, 0, body.torso * 0.42);
