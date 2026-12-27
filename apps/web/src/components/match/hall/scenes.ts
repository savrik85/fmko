/**
 * Halový zápas ve 2D: co se v minutě stalo → jak to hráči zahrají. Server ukládá jen události, pohyb si vymýšlí
 * stránka; náhoda je ze semínka zápasu a minuty, takže všichni vidí totéž.
 */
import {
  BENCH, clamp, COURT, direction, distance, FIELD_SLOTS, FIGURES, figureOf, formation, GOAL, goalX, HELD, lerp, lineUp, other, seededRandom, SIDES, sideOfFigure, slotOfFigure, Stage, WALL_Y,
  type Clip, type HallPerson, type HallStyle, type Point, type Side, type Slot, type Spot, type StageStart,
} from "./stage";
import { actFor, castOf, endsDown, isGiant, partOf, partyShouts, type Act, type Party } from "./party";
import { chooseSave, DIVING, meet, type Save, type SaveKind } from "./saves";
import { coachShout, crowdShout, kidShout, warmUpShout } from "./shouts";

export type HallEventType = "goal" | "empty_net" | "save" | "miss" | "post" | "slip" | "timeout" | "suspension" | "injury" | "flying_keeper" | "style";
export type MissSpot = "wide" | "buffet" | "clock" | "tree" | "salad" | "nativity" | "crowd" | "ceiling" | "hoop" | "wall_bars" | "wall" | "stage" | "stable";
export interface HallEvent {
  minute: number; type: HallEventType; side: Side; playerId: string | null; assistId: string | null; shooterId: string | null; style: HallStyle | null; text: string; spot: MissSpot | null;
}
export interface HallSquad { style: HallStyle; keeper: HallPerson; fours: HallPerson[][]; bench: HallPerson[] }
export interface HallCast { matchId: string; home: HallSquad; away: HallSquad }
export interface Kick { side: Side; playerId: string | null; goal: boolean }

export const MATCH_MINUTES = 20;
export const HALF_MINUTES = 10;

/** Kam letí míč mimo branku. Místa odpovídají věcem v kulise (hall-backdrop.tsx). */
export const PROPS: Record<Exclude<MissSpot, "wide">, Spot> = {
  tree: { x: 11, y: WALL_Y, h: 16 }, clock: { x: 80, y: WALL_Y, h: 26 }, salad: { x: 69, y: WALL_Y + 4, h: 6 }, nativity: { x: 91, y: WALL_Y + 4, h: 6 },
  crowd: { x: 45, y: WALL_Y + 3, h: 8 }, buffet: { x: 149, y: WALL_Y, h: 10 }, ceiling: { x: 62, y: WALL_Y, h: 34 }, hoop: { x: 118, y: WALL_Y, h: 19 },
  wall_bars: { x: 33, y: WALL_Y, h: 18 }, wall: { x: 108, y: WALL_Y, h: 22 }, stage: { x: 116, y: WALL_Y, h: 17 }, stable: { x: 126, y: WALL_Y, h: 13 },
};

/** O kolik je scéna gólu delší, aby se stihla společná oslava. Po střele přes celou halu se k ní sbíhá z větší dálky. */
const SHOW = { goal: 2.4, empty_net: 3.2 } as const;
/** Jak dlouho se scéna hraje, když je na ni čas (vteřiny). */
const SECONDS: Record<HallEventType, number> = {
  goal: 7.2 + SHOW.goal, empty_net: 6.6 + SHOW.empty_net, save: 5.4, miss: 5.6, post: 5.4, slip: 5, timeout: 4.6, suspension: 4.4, injury: 4.8, flying_keeper: 2.6, style: 2.2,
};
/** Začátek minuty, kdy se ještě nic neděje. */
const LEAD = 1.7;
const KICKOFF = 3.2;
/** Návrat do postavení, ze kterého začne další minuta. */
const TAIL = 1.4;
const FLIGHT = 0.42;
const QUIET = 6.7;
/** Od jak dlouhé pauzy se v ní stihne vystřídat celá čtveřice. */
const LINE_CHANGE = 5.5;

/** Stav týmů na začátku minuty, spočítaný z událostí před ní. */
interface Context {
  fours: Record<Side, HallPerson[][]>;
  bench: Record<Side, HallPerson[]>;
  styles: Record<Side, HallStyle>;
  score: Record<Side, number>;
  /** Do které minuty (včetně) hraje tým o jednoho míň. */
  shortUntil: Record<Side, number>;
  /** Kdo si trest odpykává. */
  sinner: Record<Side, string | null>;
  flying: Record<Side, boolean>;
}

/** Kolik vteřin má střela na to, aby doletěla: dřív než krátce po výstřelu se brankář nehne. */
const REACTION = 0.02;
const wayOf = (y: number): 1 | -1 => (y < COURT.midY ? -1 : 1);

/** Brankář, který střelu chytí nebo vyrazí. `out` je směr z branky do hřiště; `play` se zavolá, až je jasné, kdy co je. */
function savedBy(st: Stage, keeper: number, gx: number, out: number, way: 1 | -1, text: string): { stand: Point; spot: Spot; play: (shotAt: number, hit: number, back: number, to: number) => void } {
  const { kind, outcome, wish } = chooseSave(st, text, gx, out, way), { stand, spot } = meet(st.people[keeper], kind, out > 0 ? 0 : Math.PI, way, wish, outcome);
  return { stand, spot, play: (shotAt, hit, back, to) => {
    st.save({ figure: keeper, kind, from: shotAt + REACTION, hit, back, to, way, spot, outcome });
    // Co nechytil napoprvé, to si vyražené dochytí.
    st.fly(hit, back, keeper, outcome === "held" ? 0 : REBOUND[kind], spot);
  } };
}
/** Jak vysoko vyražený míč vyskočí, než si ho brankář stáhne. */
const REBOUND: Record<SaveKind, number> = { dive: 10, tip: 9, leg: 14, star: 12, chest: 6, face: 11, bum: 13, frozen: 0 };

/** Brankář, na kterého to bylo moc: skočí pozdě, na druhou stranu, nebo se jen ohlédne. */
function beatenBy(st: Stage, keeper: number, gx: number, out: number, net: Spot): { stand: Point; play: (shotAt: number, scoredAt: number, to: number) => void } {
  const aside = Math.abs(net.y - COURT.midY), luck = st.random(), short = st.between(2.6, 3.8), kind: Save["kind"] = luck < 0.16 ? "frozen" : "dive", late = luck > 0.45 && aside > 3.2;
  const way = late || kind === "frozen" ? wayOf(net.y) : (-wayOf(net.y) as 1 | -1);
  // Pozdě: natáhne se správným směrem, ale kousek mu chybí.
  const wish: Spot = { x: gx + out * (kind === "frozen" ? 5 : DIVING - 0.5), y: COURT.midY + way * (kind === "frozen" ? 0.5 : late ? aside - short : st.between(4, 6.5)), h: late ? Math.max(0.6, net.h * 0.8) : st.between(1, 5) };
  const { stand, spot } = meet(st.people[keeper], kind, out > 0 ? 0 : Math.PI, way, wish, "beaten");
  return { stand, play: (shotAt, scoredAt, to) => st.save({ figure: keeper, kind, from: shotAt + REACTION, hit: scoredAt, back: to, to, way, spot, outcome: "beaten" }) };
}

export const isGoal = (e: HallEvent) => e.type === "goal" || e.type === "empty_net";
/** V jaké hloubce haly se slaví: před tribunou, ale celí na palubovce. */
const PARTY_Y = 54;
/** Jak se slaví gól `index`: podle toho, kolikátý v zápase je a kdo ho dal. */
function celebrationFor(cast: HallCast, events: HallEvent[], index: number): Act {
  const before = events.slice(0, index).filter(isGoal);
  const scorerOf = ({ side, playerId }: HallEvent) => [...cast[side].fours.flat(), ...cast[side].bench, cast[side].keeper].find((p) => p.id === playerId) ?? null;
  return actFor(cast.matchId, before.length, scorerOf(events[index]), !before.some((e) => isGiant(scorerOf(e))));
}

export function contextAt(cast: HallCast, events: HallEvent[], minute: number): Context {
  const c: Context = {
    fours: { home: cast.home.fours.map((f) => [...f]), away: cast.away.fours.map((f) => [...f]) }, bench: { home: [...cast.home.bench], away: [...cast.away.bench] },
    styles: { home: cast.home.style, away: cast.away.style }, score: { home: 0, away: 0 }, shortUntil: { home: 0, away: 0 }, sinner: { home: null, away: null }, flying: { home: false, away: false },
  };
  for (const e of events) {
    if (e.minute >= minute) continue;
    if (isGoal(e)) {
      c.score[e.side]++;
      // Gól v přesilovce trest ukončí.
      if (c.shortUntil[other(e.side)] >= e.minute) c.shortUntil[other(e.side)] = e.minute - 1;
    }
    if (e.type === "style" && e.style) c.styles[e.side] = e.style;
    if (e.type === "suspension") { c.shortUntil[e.side] = e.minute + 2; c.sinner[e.side] = e.playerId; }
    if (e.type === "flying_keeper") c.flying[e.side] = true;
    if (e.type === "injury") replaceInjured(c, e.side, e.playerId);
  }
  // Brankář jde zpátky do branky, jakmile jeho tým neprohrává.
  for (const side of SIDES) if (c.score[side] >= c.score[other(side)]) c.flying[side] = false;
  return c;
}

function replaceInjured(c: Context, side: Side, playerId: string | null): HallPerson | null {
  const four = c.fours[side].find((f) => f.some((p) => p.id === playerId));
  if (!four) return null;
  const sub = c.bench[side].shift() ?? null;
  four.splice(four.findIndex((p) => p.id === playerId), 1, ...(sub ? [sub] : []));
  return sub;
}

const isKickoff = (minute: number) => minute === 1 || minute === HALF_MINUTES + 1;

/** Hráč z pole, kolem kterého se událost za tým `side` točí. */
const leadOf = (e: HallEvent, side: Side) => (e.type === "save" ? (e.side === side ? null : e.shooterId) : e.side === side ? e.playerId : null);
/** Čtveřice se střídají po pár minutách a každý tým jindy. */
const SHIFT_MINUTES = 3;

/**
 * Které čtveřice jsou na hřišti v dané minutě: ta, která v ní něco udělá, jinak se drží a po třech minutách jde další.
 * Oba týmy naráz střídají, jen když musí; na palubovce by se jinak míchalo osmnáct lidí.
 */
function linesAt(cast: HallCast, events: HallEvent[], minute: number): Record<Side, HallPerson[]> {
  const line = { home: 0, away: 0 }, since = { home: 1, away: 0 }, fours: Record<Side, HallPerson[]> = { home: [], away: [] };
  for (let m = 1; m <= minute; m++) {
    const all = contextAt(cast, events, m).fours, own = events.filter((e) => e.minute === m);
    const lines = { home: all.home.filter((f) => f.length > 0), away: all.away.filter((f) => f.length > 0) };
    const busy = (side: Side) => own.map((e) => lines[side].findIndex((f) => f.some((x) => x.id === leadOf(e, side)))).find((k) => k >= 0);
    const forced = SIDES.filter((side) => { const k = busy(side); return k !== undefined && k !== line[side]; });
    // Když by měly naráz oba, vymění čtveřici jeden a druhému naskočí jen ten, kdo je potřeba.
    const first = own.map((e) => e.side).find((side) => forced.includes(side)) ?? forced[0];
    let changed = first !== undefined;
    if (first) { line[first] = busy(first)!; since[first] = m; }
    for (const side of SIDES) {
      if (busy(side) === undefined && !changed && m > 1 && m - since[side] >= SHIFT_MINUTES) { line[side]++; since[side] = m; changed = true; }
      line[side] %= Math.max(1, lines[side].length);
      fours[side] = lines[side][line[side]] ?? [];
    }
  }
  return fours;
}

/** Kdo a kde stojí na začátku minuty. Závisí jen na minutě a stavu, takže na to konec té předchozí naváže. */
function opening(cast: HallCast, events: HallEvent[], c: Context, minute: number): StageStart {
  const random = seededRandom(`${cast.matchId}:opening:${minute}`);
  const kicking: Side = minute === 1 ? "home" : minute === HALF_MINUTES + 1 ? "away" : random() < 0.5 ? "home" : "away";
  const slot: Slot = isKickoff(minute) ? 4 : ([1, 2, 3] as const)[Math.floor(random() * 3)];
  const ball: Point = { x: COURT.midX - direction(kicking) * (4 + random() * 16), y: slot === 2 ? 55 : slot === 3 ? 82 : COURT.midY };
  const people: (HallPerson | null)[] = [], positions: Point[] = [], lines = linesAt(cast, events, minute);
  for (const side of SIDES) {
    const line = lines[side], short = c.shortUntil[side] >= minute;
    // Kdo sedí, na hřišti chybí; jeho místo na křídle zůstane prázdné.
    const free = short ? line.filter((p) => p.id !== c.sinner[side]) : line, four = short ? [free[0], undefined, free[1], free[2]] : free;
    for (const s of [0, ...FIELD_SLOTS] as Slot[]) {
      people.push(s === 0 ? cast[side].keeper : four[s - 1] ?? null);
      positions.push(isKickoff(minute) ? lineUp(side, s, kicking) : s === slot && side === kicking ? ball : formation(side, s, ball, kicking, c.styles[side], c.flying[side]));
    }
  }
  const owner = figureOf(kicking, slot);
  // V neúplné čtveřici může rozehrávající chybět, míč pak má první, kdo na hřišti je.
  return { people, positions, owner: people[owner] ? owner : people.findIndex((p, i) => p !== null && sideOfFigure(i) === kicking && i % 5 > 0) };
}

/** Režisér jedné minuty: ke stavbě klipu přidá, kdo k čemu patří. */
class Director {
  constructor(readonly st: Stage, private readonly c: Context, private readonly actOf: (index: number) => Act = () => "pile") {}

  private field(side: Side): number[] { return FIELD_SLOTS.map((s) => figureOf(side, s)).filter((f) => this.st.onCourt(f)); }
  private holder(): Side { return sideOfFigure(this.st.owner); }

  /** Postará se, aby `playerId` a `mateId` byli na hřišti. Kdo už tam je, hraje dál; kdo chybí, vystřídá někoho bez míče. Vrátí jejich figury. */
  private bring(side: Side, playerId: string | null, slot: Slot, mateId: string | null = null): { main: number; mate: number | null } {
    const { st, c } = this;
    const everyone = c.fours[side].flat(), visible = this.field(side), preferred = figureOf(side, slot);
    const seat = (id: string | null, taken: number | null): number | null => {
      const person = id ? everyone.find((p) => p.id === id) : undefined;
      if (!person) return null;
      const already = visible.find((f) => st.people[f]?.id === id);
      if (already !== undefined) return already;
      const free = visible.filter((f) => f !== taken), figure = free.includes(preferred) && preferred !== st.owner ? preferred : free.filter((f) => f !== st.owner).at(-1) ?? free.at(-1);
      if (figure === undefined) return null;
      st.swap(figure, person);
      return figure;
    };
    const main = seat(playerId, null) ?? (visible.includes(preferred) ? preferred : visible.at(-1) ?? preferred);
    return { main, mate: seat(mateId, main) ?? (playerId && mateId === null ? null : visible.filter((f) => f !== main).at(-1) ?? null) };
  }

  /** Přesune hráče z figury `from` na místo figury `to`; vymění si je. */
  private trade(from: number, to: number): void {
    const { st } = this, moving = st.people[from], staying = st.people[to];
    if (from === to) return;
    st.swap(to, moving);
    st.swap(from, staying);
    // Míč zůstane u toho, kdo ho má, ne u místa.
    if (st.owner === from) st.owner = to; else if (st.owner === to) st.owner = from;
  }

  /** Přihrávky ve středu hřiště: když se nic neděje nebo se čeká na další akci. */
  possess(seconds: number, talk = true): void {
    const { st } = this;
    const from = st.t, end = from + seconds;
    if (talk && seconds >= 2.6) {
      if (st.random() < 0.6) st.shout("crowd", crowdShout(st), from + 0.4);
      else { const side = st.pick(["home", "away"] as const); st.shout(side, coachShout(st, st.styles[side]), from + 0.4); }
    }
    while (end - st.t > 0.05) {
      const left = end - st.t;
      const dt = left < 1.7 ? left : st.between(0.95, 1.35);
      const start = st.t;
      const side = this.holder();
      // Na přihrávku není čas, jen si míč podrží.
      if (dt < 0.8) { st.move(dt, st.pos[st.owner], side, { still: new Set([st.owner]) }); st.hold(start); continue; }
      // Občas soupeř přihrávku přečte.
      const next = st.random() < 0.16 ? other(side) : side;
      const receivers = this.field(next).filter((f) => f !== st.owner);
      const to = receivers.length ? st.pick(receivers) : st.owner;
      const d = direction(next);
      const target = { x: clamp(st.pos[to].x + d * st.between(-10, 12), COURT.midX - 34, COURT.midX + 34), y: clamp(st.pos[to].y + st.between(-9, 9), COURT.top + 4, COURT.bottom - 3) };
      st.move(dt, target, next, { runs: new Map([[to, target]]) });
      st.passed(to, start);
    }
  }

  /** Letmé střídání: `fresh` naběhnou z lavičky jeden po druhém a staří odběhnou, hra se nezastaví. Vrací, jestli bylo koho střídat. */
  changeLine(side: Side, fresh: (HallPerson | null)[], seconds: number): boolean {
    const { st } = this;
    const changes = FIELD_SLOTS.map((s) => figureOf(side, s)).flatMap((f, i) => { const person = fresh[i]; return person && st.onCourt(f) && !fresh.some((p) => p?.id === st.people[f]?.id) && !st.people.some((p) => p?.id === person.id) ? [{ f, person }] : []; });
    if (changes.length === 0) return false;
    if (changes.length > 2) st.shout(side, st.pick(["Střídáme!", "Celá čtveřice ven!", "Další vlna, jdeme!", "Kdo může, ten běží. Střídání!"]), Math.max(0, st.t - 0.9), 2.4);
    changes.forEach(({ f, person }, i) => st.swap(f, person, st.t + (i / changes.length) * Math.min(1.6, seconds * 0.7)));
    return true;
  }

  /** Útok a střela. Vrací, kdo střílel a kam doběhl. */
  private attack(side: Side, seconds: number, shooterId: string | null, assistId: string | null, longShot: boolean): { shooter: number; d: number; gx: number } {
    const { st } = this;
    const slot = st.pick([4, 4, 3, 2] as const);
    const { main: shooter, mate } = this.bring(side, shooterId, slot, assistId);
    const d = direction(side), gx = goalX(side), style = st.styles[side];
    const reach = longShot ? st.between(52, 78) : style === "press" ? st.between(22, 33) : style === "counter" ? st.between(15, 24) : st.between(13, 21);
    const shot: Point = { x: gx - d * reach, y: clamp(COURT.midY + st.between(-15, 15), COURT.top + 6, COURT.bottom - 6) };
    // Klepaná si přihraje víckrát, zalezlí to vezmou jedním dlouhým míčem, nátlak míč nejdřív sebere.
    const wanted = longShot ? 1 : style === "passing" ? 5 : style === "press" ? 3 : 2;
    const passes = Math.max(1, Math.min(wanted, Math.floor(seconds / 0.62)));
    const feeders = this.field(side).filter((f) => f !== shooter);
    const chain: number[] = [shooter];
    for (let i = 1; i < passes; i++) {
      const options = feeders.filter((f) => f !== chain[0]);
      chain.unshift(i === 1 && mate !== null ? mate : options.length ? st.pick(options) : shooter);
    }
    const origin = { ...st.pos[st.owner] };
    chain.forEach((to, i) => {
      const last = i === chain.length - 1, start = st.t;
      const part = (i + 1) / chain.length;
      const carry = last ? shot : { x: lerp(origin.x, shot.x, part * (style === "counter" ? 0.45 : 0.85)) + st.between(-4, 4), y: st.between(COURT.top + 6, COURT.bottom - 6) };
      const runs = new Map<number, Point>([[to, carry]]);
      // Střelec si nabíhá už během poslední nahrávky.
      if (!last && i === chain.length - 2) runs.set(shooter, { x: lerp(st.pos[shooter].x, shot.x, 0.6), y: lerp(st.pos[shooter].y, shot.y, 0.6) });
      st.move(seconds / chain.length, carry, side, { runs });
      st.passed(to, start, style === "counter" && i > 0 ? 0.6 : 0.4);
    });
    return { shooter, d, gx };
  }

  play(e: HallEvent, index: number, seconds: number): void {
    switch (e.type) {
      case "goal": case "empty_net": return this.goal(e, index, seconds);
      case "save": case "miss": case "post": case "slip": return this.chance(e, index, seconds);
      case "timeout": return this.timeout(e, index, seconds);
      case "suspension": return this.suspension(e, index, seconds);
      case "injury": return this.injury(e, index, seconds);
      case "flying_keeper": return this.flyingKeeper(e, index, seconds);
      case "style": {
        if (e.style) this.st.styles[e.side] = e.style;
        this.st.cue("style", e.side, this.st.t + 0.2, seconds - 0.3, { event: index });
        this.st.shout(e.side, coachShout(this.st, e.style ?? "passing"), this.st.t + 0.2, seconds);
        return this.possess(seconds, false);
      }
    }
  }

  private goal(e: HallEvent, index: number, seconds: number): void {
    const { st, c } = this;
    const type = e.type === "empty_net" ? "empty_net" : "goal", show = (seconds * SHOW[type]) / SECONDS[type], play = seconds - show, build = play * 0.46, defending = other(e.side), keeper = figureOf(defending, 0);
    const chanceAt = st.t + build * 0.45;
    const { shooter, d, gx } = this.attack(e.side, build, e.playerId, e.assistId, e.type === "empty_net");
    const shotAt = st.t, flight = e.type === "empty_net" ? Math.min(0.95, play * 0.16) : FLIGHT;
    const net: Spot = { x: gx + d * 3.2, y: COURT.midY + st.between(-GOAL.half + 2, GOAL.half - 2), h: e.type === "empty_net" ? 0.5 : st.between(0.5, 7.5) };
    st.cue("chance", e.side, chanceAt, shotAt - chanceAt + flight, { figure: shooter });
    // Při hře bez gólmana v brance nikdo není.
    const beaten = st.flying[defending] ? null : beatenBy(st, keeper, gx, -d, net);
    st.move(flight, st.pos[shooter], e.side, { still: new Set([shooter]), runs: new Map(beaten ? [[keeper, beaten.stand]] : []) });
    st.fly(shotAt, st.t, net, e.type === "empty_net" ? 3 : 0.6, shooter);
    const scoredAt = st.t, rest = seconds - build - flight;
    const upAgain = scoredAt + Math.min((rest - show) * 0.42, 1.7);
    beaten?.play(shotAt, scoredAt, upAgain);
    st.cue("goal", e.side, scoredAt, Math.max(1.4, (rest - show) * 0.62), { event: index, figure: shooter, spot: net });
    const friends = this.field(e.side).filter((f) => f !== shooter), near = gx - d * st.between(19, 25);
    // Kdo trefil prázdnou branku přes celou halu, ten slaví tam, kde je; scénka se ale musí vejít na hřiště.
    const middle = [shooter, ...friends].reduce((n, f) => n + st.pos[f].x, 0) / (friends.length + 1), ahead = clamp((near - middle) * d, 0, 40);
    const party = this.party(index, shooter, friends, scoredAt, rest, e.type === "empty_net" ? near - d * ahead : near, d);
    const celebrate = party ? party.to - scoredAt : rest * 0.55, back = rest - celebrate;
    const runs = new Map<number, Point>();
    // Soupeř jde se svěšenou hlavou na půlku a slavícím se vyhne.
    for (const f of this.field(defending)) { const home = lineUp(defending, slotOfFigure(f), defending); runs.set(f, party ? { x: home.x, y: Math.max(home.y, party.spot.y + 20) } : home); }
    if (party) {
      st.celebrate(party);
      const at = (t: number) => party.cast.map((f): [number, Point] => { const { x, y } = partOf(party, f, t); return [f, { x, y }]; });
      st.move(party.start - scoredAt, party.spot, e.side, { runs: new Map([...runs, ...at(party.start)]) });
      st.move(party.to - party.start, party.spot, e.side, { exact: true, runs: new Map(at(party.to)), still: new Set(Array.from({ length: FIGURES }, (_, f) => f).filter((f) => !party.cast.includes(f))) });
    } else {
      // Když na scénku není čas nebo lidi, slaví se u zdi pod tribunou a ostatní běží za střelcem.
      const wall: Point = { x: gx - d * st.between(16, 34), y: COURT.top - 2 };
      runs.set(shooter, wall);
      friends.forEach((f, i) => runs.set(f, { x: wall.x - d * (5 + i * 4.5), y: wall.y + 5 + (i % 2) * 3 }));
      st.move(celebrate, wall, e.side, { runs });
    }
    st.rest({ ...net, h: 0 }, scoredAt + 0.3, st.t);
    st.fly(scoredAt, scoredAt + 0.3, { ...net, h: 0 }, 0, net);
    // Kdo oslavu skončil na zemi, ten se nejdřív zvedá.
    const until = (f: number, more: number) => scoredAt + celebrate + (party && endsDown(party, f) ? 0 : back * more);
    st.pose(shooter, "cheer", scoredAt, until(shooter, 0.35));
    for (const f of friends) st.pose(f, "cheer", scoredAt + 0.25, until(f, 0.2));
    for (const f of this.field(defending)) st.pose(f, "sad", scoredAt + 0.1, scoredAt + celebrate + back * 0.4);
    if (beaten) st.pose(keeper, "sad", upAgain, scoredAt + celebrate + back * 0.4);
    if (party) st.shout("crowd", st.pick(partyShouts(party.act)), party.start + 0.25, party.to - party.start - 0.25);
    else st.shout("crowd", st.pick(GOAL_CHEERS), scoredAt + 0.5, 2.4);
    c.score[e.side]++;
    if (c.shortUntil[defending] > 0) this.returnFromBench(defending);
    if (c.score[defending] >= c.score[e.side]) st.flying[defending] = false;
    if (c.score[e.side] >= c.score[defending]) st.flying[e.side] = false;
    // Zpátky na výkop: rozehrává ten, kdo dostal gól.
    const kicker = st.onCourt(figureOf(defending, 4)) ? figureOf(defending, 4) : this.field(defending)[0];
    const start = st.t;
    const lines = new Map<number, Point>();
    for (let f = 0; f < FIGURES; f++) if (st.onCourt(f)) lines.set(f, lineUp(sideOfFigure(f), slotOfFigure(f), defending));
    lines.set(kicker, lineUp(defending, 4, defending));
    st.move(back, { x: COURT.midX, y: COURT.midY }, defending, { runs: lines });
    st.fly(start, Math.min(st.t, start + 0.9), kicker, 9, { ...net, h: 0 });
    st.owner = kicker;
    st.hold(Math.min(st.t, start + 0.9));
  }

  /** Společná oslava, když je na ni kdo a kdy: kde bude, kdo v ní co dělá a kdy jsou všichni na místě. */
  private party(index: number, shooter: number, friends: number[], scoredAt: number, rest: number, x: number, d: number): Party | null {
    if (friends.length < 2) return null;
    const { st } = this, act = this.actOf(index), cast = castOf(act, shooter, friends, st.people), people = cast.flatMap((f) => st.people[f] ?? []);
    const party: Party = { act, from: scoredAt, start: scoredAt, to: scoredAt + rest - Math.min(1.85, rest * 0.32), spot: { x, y: PARTY_Y }, way: d > 0 ? -1 : 1, cast, people };
    // Začne se, až doběhne i ten nejvzdálenější.
    party.start += clamp(Math.max(...cast.map((f) => distance(st.pos[f], partOf(party, f, scoredAt)))) / 23, 0.95, 1.6);
    return party.to - party.start < 2.3 ? null : party;
  }

  private chance(e: HallEvent, index: number, seconds: number): void {
    const { st } = this;
    // U zákroku je strana události ta, která chytala.
    const attacker = e.type === "save" ? other(e.side) : e.side, defending = other(attacker), keeper = figureOf(defending, 0);
    // Kdo chytil, ten v brance stál.
    if (e.type === "save") st.flying[defending] = false;
    const shooterId = e.type === "save" ? e.shooterId : e.playerId;
    const build = seconds * 0.56, chanceAt = st.t + build * 0.5;
    const { shooter, d, gx } = this.attack(attacker, build, shooterId, null, false);
    const shotAt = st.t, inGoal = !st.flying[defending], after = seconds - build;
    const guard = inGoal ? keeper : this.field(defending)[0] ?? keeper;
    st.cue("chance", attacker, chanceAt, shotAt - chanceAt + (e.type === "slip" ? 0 : FLIGHT), { figure: shooter });

    if (e.type === "slip") {
      st.pose(shooter, "slip", shotAt, shotAt + Math.min(1.7, after * 0.7));
      st.cue("slip", e.side, shotAt + 0.15, after * 0.7, { event: index, figure: shooter });
      const roll = Math.min(1, after * 0.45);
      st.move(roll, st.pos[shooter], defending, { still: new Set([shooter]), runs: new Map([[guard, { x: gx - d * 5, y: COURT.midY + 2 }]]) });
      st.fly(shotAt, st.t, guard, 0, shooter);
      return this.clear(guard, after - roll);
    }

    const side = st.random() < 0.5 ? -1 : 1;
    let end: Spot, arc = 0.8, flight = FLIGHT;
    const saving = e.type === "save" ? savedBy(st, keeper, gx, -d, side, e.text) : null;
    if (saving) end = saving.spot;
    else if (e.type === "post") end = /BŘEVNO/i.test(e.text) ? { x: gx, y: COURT.midY + st.between(-5, 5), h: GOAL.height } : { x: gx, y: COURT.midY + side * GOAL.half, h: st.between(2, 7) };
    else if (e.spot && e.spot !== "wide") { end = PROPS[e.spot]; arc = 7; flight = 0.75; }
    else end = { x: gx + d * 11, y: COURT.midY + side * st.between(GOAL.half + 4, GOAL.half + 9), h: st.between(2, 12) };
    st.move(flight, st.pos[shooter], attacker, { still: new Set([shooter]), runs: new Map(inGoal ? [[keeper, saving?.stand ?? { x: gx - d * 3, y: COURT.midY + side * 4 }]] : []) });
    st.fly(shotAt, st.t, end, arc, shooter);
    const hit = st.t, left = after - flight;
    st.cue(e.type as "save" | "miss" | "post", e.side, hit, Math.max(1.3, left * 0.85), { event: index, figure: e.type === "save" ? keeper : shooter, spot: end });
    st.pose(shooter, "sad", hit + 0.1, hit + Math.min(1.5, left * 0.7));
    if (saving) {
      const grab = Math.min(1, left * 0.5);
      st.move(grab, st.pos[keeper], defending, { still: new Set([keeper]) });
      saving.play(shotAt, hit, st.t, hit + Math.min(1.22, left * 0.62));
      return this.clear(keeper, left - grab);
    }
    // Odražený míč se vrátí na hřiště, ten z kulisy hodí divák gólmanovi.
    const bounce = Math.min(e.type === "post" ? 0.7 : 1.1, left * 0.5);
    st.move(bounce, st.pos[guard], defending, { runs: e.type === "post" ? new Map([[guard, { x: gx - d * 9, y: COURT.midY + side * 6 }]]) : new Map() });
    st.fly(hit, st.t, guard, e.type === "post" ? 1.5 : 6, end);
    this.clear(guard, left - bounce);
  }

  /** Po akci: kdo míč získal, rozehraje na volného. */
  private clear(owner: number, seconds: number): void {
    const { st } = this;
    st.owner = owner;
    if (seconds <= 0.05) return;
    const side = sideOfFigure(owner), start = st.t, to = this.field(side).find((f) => f !== owner) ?? owner;
    st.move(seconds, { x: COURT.midX - direction(side) * 26, y: COURT.midY }, side);
    st.hold(start);
    if (seconds > 0.9 && to !== owner) {
      const thrown = st.t - 0.55;
      st.fly(thrown, st.t, to, 2, owner);
      st.owner = to;
    }
  }

  private timeout(e: HallEvent, index: number, seconds: number): void {
    const { st } = this;
    const go = Math.min(1.5, seconds * 0.35), back = Math.min(1.3, seconds * 0.3), listen = seconds - go - back;
    const spot = { x: COURT.midX, y: COURT.midY };
    st.cue("timeout", e.side, st.t + 0.1, go + listen, { event: index });
    const huddle = new Map<number, Point>();
    for (const side of SIDES) this.field(side).forEach((f, i) => huddle.set(f, { x: BENCH[side] + (i - 1.5) * 6, y: 88 - (i % 2) * 4 }));
    const start = st.t;
    st.move(go, spot, e.side, { runs: huddle });
    st.fly(start, st.t, { ...spot, h: 0 }, 0);
    st.shout(e.side, st.pick(TIMEOUT_TALK), st.t, listen + 0.6);
    const from = st.t;
    st.move(listen, spot, e.side, { still: new Set(huddle.keys()) });
    for (const f of huddle.keys()) st.pose(f, "listen", from, st.t);
    const kicker = this.field(e.side)[0] ?? figureOf(e.side, 0);
    st.rest({ ...spot, h: 0 }, from, st.t);
    st.move(back, spot, e.side, { runs: new Map([[kicker, { x: spot.x - direction(e.side) * 2.6, y: spot.y - 0.5 }]]) });
    st.rest({ ...spot, h: 0 }, st.t - back, st.t);
    st.owner = kicker;
  }

  private suspension(e: HallEvent, index: number, seconds: number): void {
    const { st, c } = this;
    // Kdo sedí, chybí na levém křídle; tam ho čeká i začátek dalších minut.
    const seat = figureOf(e.side, 2);
    this.trade(this.bring(e.side, e.playerId, 2).main, seat);
    const sinner = seat;
    const victim = this.field(other(e.side)).at(-1) ?? figureOf(other(e.side), 0);
    const clash = { x: clamp(st.pos[victim].x, COURT.left + 20, COURT.right - 20), y: clamp(st.pos[victim].y, 56, 82) };
    const run = seconds * 0.22, scold = seconds * 0.38, walk = seconds - run - scold;
    let start = st.t;
    st.move(run, clash, other(e.side), { runs: new Map([[victim, clash], [sinner, { x: clash.x - 3.5, y: clash.y + 0.6 }]]) });
    st.passed(victim, start, run * 0.8);
    // Za řeči k rozhodčímu se nikdo neválí po zemi.
    if (!/rozhodčí/.test(e.text)) st.pose(victim, "down", st.t, st.t + scold + walk * 0.4);
    st.cue("suspension", e.side, st.t, scold + walk * 0.7, { event: index, figure: sinner });
    start = st.t;
    st.move(scold, clash, other(e.side), { still: new Set([victim, sinner]) });
    st.move(walk, clash, other(e.side), { still: new Set([victim]), runs: new Map([[sinner, { x: BENCH[e.side] + direction(e.side) * -15, y: BENCH.y - 1 }]]) });
    st.hold(start);
    st.swap(sinner, null);
    c.shortUntil[e.side] = e.minute + 2;
    c.sinner[e.side] = e.playerId;
  }

  private returnFromBench(side: Side): void {
    const { st, c } = this;
    c.shortUntil[side] = 0;
    const seat = figureOf(side, 2);
    if (st.onCourt(seat)) return;
    st.swap(seat, this.rested(side));
  }

  /** Někdo z týmu, kdo zrovna na hřišti není. */
  private rested(side: Side): HallPerson | null {
    const onCourt = new Set(this.st.people.map((p) => p?.id));
    return this.c.fours[side].flat().find((p) => !onCourt.has(p.id)) ?? null;
  }

  private injury(e: HallEvent, index: number, seconds: number): void {
    const { st, c } = this;
    const { main: hurt } = this.bring(e.side, e.playerId, 3);
    const lie = seconds * 0.45, limp = seconds * 0.35, fresh = seconds - lie - limp;
    const place = { ...st.pos[hurt] }, start = st.t, holder = this.holder();
    const keeps = st.owner !== hurt ? st.owner : this.field(e.side).find((f) => f !== hurt) ?? figureOf(e.side, 0);
    const helpers = this.field(e.side).filter((f) => f !== hurt && f !== keeps).slice(0, 2);
    st.pose(hurt, "down", start, start + lie);
    st.cue("injury", e.side, start + 0.2, lie + limp * 0.6, { event: index, figure: hurt });
    const around = (at: Point) => new Map(helpers.map((f, i): [number, Point] => [f, { x: at.x + (i ? 5 : -5), y: at.y - 1.5 }]));
    st.move(lie, place, holder, { still: new Set([hurt, keeps]), runs: around(place) });
    st.passed(keeps, start);
    const calm = st.t;
    const door = { x: BENCH[e.side], y: BENCH.y - 1 };
    st.pose(hurt, "limp", st.t, st.t + limp);
    st.move(limp, place, holder, { still: new Set([st.owner]), runs: new Map([[hurt, door], ...around(door)]) });
    const sub = replaceInjured(c, e.side, e.playerId);
    st.swap(hurt, sub);
    st.move(fresh, place, holder, { still: new Set([st.owner]) });
    st.hold(calm);
  }

  private flyingKeeper(e: HallEvent, index: number, seconds: number): void {
    const { st } = this;
    st.flying[e.side] = true;
    st.cue("flying_keeper", e.side, st.t + 0.2, seconds - 0.2, { event: index, figure: figureOf(e.side, 0) });
    const start = st.t, d = direction(e.side);
    const ball = { ...st.pos[st.owner] };
    st.move(seconds, ball, this.holder(), { still: new Set([st.owner]), runs: new Map([[figureOf(e.side, 0), { x: COURT.midX - d * 10, y: COURT.midY + 8 }]]) });
    st.hold(start);
  }

  /** Rozehrání po výkopu: chvíli se stojí, pak se míč rozběhne. */
  kickoff(seconds: number): void {
    const { st } = this;
    st.cue("kickoff", this.holder(), 0.1, 2.2);
    const all = new Set(Array.from({ length: FIGURES }, (_, i) => i));
    st.move(Math.min(1.9, seconds * 0.6), st.pos[st.owner], this.holder(), { still: all });
    st.hold(0);
    this.possess(seconds - st.t, false);
  }

  /** Všichni doběhnou tam, kde začíná další minuta. */
  settle(next: StageStart, seconds: number): void {
    const { st } = this;
    const start = st.t, place = st.owner, carrier = st.people[place];
    // Komu mezitím vypršel trest, vybíhá z lavičky.
    next.people.forEach((person, f) => { if (person && !st.onCourt(f)) st.swap(f, st.people.some((p) => p?.id === person.id) ? this.rested(sideOfFigure(f)) : person); });
    for (const side of SIDES) this.changeLine(side, FIELD_SLOTS.map((s) => next.people[figureOf(side, s)]), seconds);
    // Zbytek si jen prohodí místa, ať další minuta začne se stejnými lidmi na stejných místech.
    next.people.forEach((person, f) => {
      if (st.people[f]?.id === person?.id) return;
      const sits = person ? st.people.findIndex((p) => p?.id === person.id) : -1;
      if (sits >= 0) this.trade(sits, f); else st.swap(f, person, Math.max(start, st.lastSwap(f)));
    });
    st.move(seconds, next.positions[next.owner], sideOfFigure(next.owner), { exact: true, runs: new Map(next.positions.map((p, i) => [i, p])) });
    // Když ten s míčem odešel na lavičku, rozehraje se z místa, kde míč nechal.
    const stays = carrier ? st.people.findIndex((p) => p?.id === carrier.id) : -1;
    st.owner = stays < 0 ? place : stays;
    st.passed(next.owner, start, Math.min(0.6, seconds * 0.6), stays < 0);
  }
}

const GOAL_CHEERS = [
  "GÓÓÓL! Svařák pro všechny!", "Ježíšku, děkujem!", "Rozsviťte stromeček!", "To je dárek!", "Kapr tančí!", "Zvoňte na zvoneček!", "Ještě jeden! Ještě jeden!", "Rolničky, rolničky, další gól!",
];
const TIMEOUT_TALK = [
  "Pánové, cukroví až po zápase!", "Kdo mi snědl taktiku? Byla na perníku.", "Dýchat! Nosem, ne řízkem!", "Hrajte na nohu, ne na Ježíška!", "Napít, vydejchat a zpátky!",
];

const sceneSeconds = (events: HallEvent[]) => events.reduce((sum, e) => sum + SECONDS[e.type], 0);

/** Minuta s akcemi se nenatahuje: jen začátek, akce a návrat. V klidné si týmy vymění míč a vystřídají čtveřice. */
export function replaySeconds(events: HallEvent[], minute: number): number {
  const own = events.filter((e) => e.minute === minute);
  return (isKickoff(minute) ? KICKOFF : 0.9) + sceneSeconds(own) + 0.8 * own.length + TAIL + (own.length ? 0 : QUIET);
}

/** Jedna minuta zápasu dlouhá `seconds`. `events` jsou všechny dosud známé události. */
export function minuteClip(cast: HallCast, events: HallEvent[], minute: number, seconds: number): Clip {
  const context = contextAt(cast, events, minute);
  const random = seededRandom(`${cast.matchId}:minute:${minute}`);
  const stage = new Stage(opening(cast, events, context, minute), random, context);
  const director = new Director(stage, context, (index) => celebrationFor(cast, events, index));
  const own = events.flatMap((e, index) => (e.minute === minute ? [{ e, index }] : []));

  const lead = isKickoff(minute) ? KICKOFF : Math.min(LEAD, seconds * 0.2);
  if (isKickoff(minute)) director.kickoff(lead); else director.possess(lead, false);
  const room = seconds - lead - TAIL, wanted = sceneSeconds(own.map((o) => o.e));
  // Nabitá minuta se zrychlí, klidná se vyplní přihrávkami.
  const pace = Math.min(1, room / Math.max(0.01, wanted));
  const spare = Math.max(0, room - wanted * pace);
  const weights = Array.from({ length: own.length + 1 }, () => 0.4 + random());
  const total = weights.reduce((a, b) => a + b, 0);
  // Po desáté a dvacáté minutě nic nenavazuje, tam se jen doběhne a na hřišti zůstane, kdo na něm je.
  const last = minute === MATCH_MINUTES || minute === HALF_MINUTES;
  const next = last ? null : opening(cast, events, contextAt(cast, events, minute + 1), minute + 1);
  const breathe = (share: number) => {
    const gap = spare * share;
    if (gap > LINE_CHANGE && own.length === 0 && next) {
      director.possess(gap * 0.35);
      for (const side of SIDES) director.changeLine(side, FIELD_SLOTS.map((s) => next.people[figureOf(side, s)]), gap * 0.4);
      director.possess(gap * 0.65, false);
    } else if (gap > 0.05) director.possess(gap);
  };
  own.forEach(({ e, index }, i) => {
    breathe(weights[i] / total);
    director.play(e, index, SECONDS[e.type] * pace);
  });
  breathe(weights[own.length] / total);
  // Přesně do konce minuty, i když se kvůli zaokrouhlení nějaká krátká pauza vynechala.
  director.settle(next ?? { people: [...stage.people], owner: stage.owner, positions: SIDES.flatMap((side) => ([0, 1, 2, 3, 4] as Slot[]).map((s) => lineUp(side, s, "home"))) }, seconds - stage.t);
  return stage.finish();
}

const KICK_SECONDS = 3;
/** Jak dlouho se po kopu kutálí míč zpátky na značku. */
const ROLL_BACK = 0.9;

/** Penaltový rozstřel: jeden kop po druhém na pravou branku. */
export function shootoutClip(cast: HallCast, events: HallEvent[], kicks: Kick[]): Clip {
  const context = contextAt(cast, events, MATCH_MINUTES + 1);
  const random = seededRandom(`${cast.matchId}:shootout`);
  const people = Object.fromEntries([...context.fours.home.flat(), ...context.fours.away.flat()].map((p) => [p.id, p]));
  const waiting = (f: number): Point => {
    const side = sideOfFigure(f), slot = slotOfFigure(f);
    // Kdo zrovna nechytá, čeká vedle branky, ať je na svůj kop včas.
    return slot === 0 ? { x: COURT.right - 13, y: side === "home" ? COURT.top + 3 : COURT.bottom - 1 } : { x: COURT.midX - 12 + slot * 4, y: side === "home" ? 56 + slot : 78 + slot };
  };
  const start: StageStart = {
    positions: Array.from({ length: FIGURES }, (_, f) => waiting(f)), owner: figureOf("home", 4),
    people: SIDES.flatMap((side) => [cast[side].keeper, ...FIELD_SLOTS.map((s) => context.fours[side][0]?.[s - 1] ?? null)]),
  };
  const st = new Stage(start, random, { styles: context.styles, flying: { home: false, away: false } });
  const gx = COURT.right, mark: Point = { x: gx - 21, y: COURT.midY };
  let ball: Spot | null = null;
  kicks.forEach((kick, i) => {
    const kicker = figureOf(kick.side, 4), keeper = figureOf(other(kick.side), 0), begin = st.t;
    const person = kick.playerId ? people[kick.playerId] : null;
    if (person) {
      // Čeká-li střelec mezi spoluhráči, vymění si místo s tím, kdo kopal před ním.
      const waitingAs = FIELD_SLOTS.map((s) => figureOf(kick.side, s)).find((f) => f !== kicker && st.people[f]?.id === person.id);
      if (waitingAs !== undefined) st.swap(waitingAs, st.people[kicker]);
      st.swap(kicker, person);
    }
    const places = new Map(Array.from({ length: FIGURES }, (_, f): [number, Point] => [f, waiting(f)]));
    places.set(kicker, { x: mark.x - 4, y: mark.y });
    places.set(keeper, { x: gx - 3, y: COURT.midY });
    st.move(1.4, mark, kick.side, { exact: true, runs: places });
    const ready = ball ? begin + ROLL_BACK : begin;
    if (ball) st.fly(begin, ready, { ...mark, h: 0 }, 0, ball);
    st.rest({ ...mark, h: 0 }, ready, st.t);
    const shotAt = st.t, way = random() < 0.5 ? -1 : 1;
    const outcome = kick.goal ? "scored" : "missed", saved = !kick.goal && random() < 0.6;
    const saving = saved ? savedBy(st, keeper, gx, -1, way, "") : null;
    const end: Spot = saving?.spot ?? (kick.goal ? { x: gx + 3.2, y: COURT.midY + way * st.between(2, 6), h: st.between(0.5, 7) } : { x: gx + 10, y: COURT.midY + way * st.between(11, 15), h: st.between(3, 11) });
    const beaten = saving ? null : beatenBy(st, keeper, gx, -1, end), stand = (saving ?? beaten!).stand;
    st.move(FLIGHT, mark, kick.side, { exact: true, still: new Set([...places.keys()].filter((f) => f !== keeper)), runs: new Map([[keeper, stand]]) });
    st.fly(shotAt, st.t, end, 0.4, { x: mark.x, y: mark.y, h: 0 });
    st.cue(outcome, kick.side, st.t, 1.1, { kick: i, figure: kicker, spot: end });
    st.pose(kicker, kick.goal ? "cheer" : "sad", st.t, st.t + 1.1);
    const rest = KICK_SECONDS - 1.4 - FLIGHT, from = st.t;
    st.move(rest, mark, kick.side, { still: new Set(places.keys()) });
    const caught = from + Math.min(0.9, rest * 0.7), up = from + Math.min(1.1, rest * 0.95);
    if (saving) {
      saving.play(shotAt, from, caught, up);
      st.owner = keeper; st.hold(caught);
      ball = { x: stand.x - 2.2, y: stand.y + 0.6, h: HELD };
    } else {
      beaten!.play(shotAt, from, up);
      ball = { ...end, h: 0 };
      st.rest(ball, from, st.t);
    }
  });
  return st.finish();
}

const TRAIN_SECONDS = 9;
/** Kudy jede mašinka: kolem středu hřiště, vagon `slot` jede kus za lokomotivou (místo 4). */
export function trainAt(t: number, slot: Slot): Point {
  const angle = (t / TRAIN_SECONDS) * Math.PI * 2 - (4 - slot) * 0.34;
  return { x: COURT.midX + Math.cos(angle) * 27, y: COURT.midY + 1 + Math.sin(angle) * 13 };
}

/** Konec: vítěz jezdí mašinku kolem středu, poražení věší hlavu. Při remíze si týmy plácnou. */
export function finaleClip(cast: HallCast, events: HallEvent[], winner: Side | null): Clip {
  const context = contextAt(cast, events, MATCH_MINUTES + 1);
  const random = seededRandom(`${cast.matchId}:finale`);
  const positions = Array.from({ length: FIGURES }, (_, f): Point => {
    const side = sideOfFigure(f), slot = slotOfFigure(f), d = direction(side);
    if (!winner) return { x: COURT.midX - d * 4.5, y: 52 + slot * 8 };
    return side === winner ? trainAt(0, slot) : { x: COURT.midX - d * (42 + (slot % 2) * 6), y: 54 + slot * 7.5 };
  });
  const st = new Stage({
    positions, owner: figureOf(winner ?? "home", 4),
    people: SIDES.flatMap((side) => [cast[side].keeper, ...FIELD_SLOTS.map((s) => context.fours[side][0]?.[s - 1] ?? null)]),
  }, random, { styles: context.styles, flying: { home: false, away: false } });
  const all = Array.from({ length: FIGURES }, (_, f) => f), riders = all.filter((f) => sideOfFigure(f) === winner), STEPS = 24;
  for (let i = 1; i <= STEPS; i++) {
    const at = (i / STEPS) * TRAIN_SECONDS;
    st.move(TRAIN_SECONDS / STEPS, { x: COURT.midX, y: COURT.midY }, winner ?? "home", { exact: true, still: new Set(all.filter((f) => !riders.includes(f))), runs: new Map(riders.map((f) => [f, trainAt(at, slotOfFigure(f))])) });
  }
  st.rest({ x: COURT.midX, y: COURT.midY, h: 0 }, 0, TRAIN_SECONDS);
  for (const f of all) st.pose(f, !winner ? "shake" : sideOfFigure(f) === winner ? "train" : "sad", 0, TRAIN_SECONDS + 1);
  return st.finish({ loop: true, party: true });
}

/** O přestávce si na palubovce kopou děti, a dokud se neví, kdo nastoupí, i před zápasem. */
export function kidsClip(matchId: string): Clip {
  const random = seededRandom(`${matchId}:kids`);
  const kid = (i: number): HallPerson => ({ id: `kid-${i}`, name: "", hair: ["#C08A4E", "#584031", "#D9B26A", "#2A2523"][i % 4] });
  const c: Context = {
    fours: { home: [[1, 2, 3, 4].map(kid)], away: [[5, 6, 7, 8].map(kid)] }, bench: { home: [], away: [] }, styles: { home: "press", away: "press" }, score: { home: 0, away: 0 },
    shortUntil: { home: 0, away: 0 }, sinner: { home: null, away: null }, flying: { home: false, away: false },
  };
  const squad = (side: Side): HallSquad => ({ style: "press", keeper: kid(side === "home" ? 0 : 9), fours: c.fours[side], bench: [] });
  const cast: HallCast = { matchId: `${matchId}:kids`, home: squad("home"), away: squad("away") };
  const start = opening(cast, [], c, 5);
  const st = new Stage(start, random, c, true);
  const director = new Director(st, c);
  for (let i = 0; i < 4; i++) {
    st.shout("crowd", kidShout(st), st.t + 1, 3);
    director.possess(6.5, false);
  }
  director.settle(start, 1.6);
  return st.finish({ loop: true });
}

/** Rozcvička: jeden hráč z každého týmu si před výkopem střílí na svého brankáře, ostatní sedí na střídačce. */
export function warmUpClip(cast: HallCast): Clip {
  const home = shootingPractice(cast, "home", 0), away = shootingPractice(cast, "away", ROUND / 2);
  const both = <T,>(pick: (clip: Clip) => T[]) => pick(home).map((mine, f) => (sideOfFigure(f) === "home" ? mine : pick(away)[f]));
  return { ...home, tracks: both((c) => c.tracks), stints: both((c) => c.stints), poses: [...home.poses, ...away.poses], saves: [...home.saves, ...away.saves], secondBall: away.ball };
}

const ROUND = 6.4;
const RUN_UP = 0.9, WATCHING = 1, RETURNING = 1.2;

/** Rány jednoho hráče na vlastního brankáře. `delay` posouvá začátek, ať nestřílí obě strany naráz. */
function shootingPractice(cast: HallCast, side: Side, delay: number): Clip {
  const random = seededRandom(`${cast.matchId}:warm-up:${side}`);
  const keeper = figureOf(side, 0), shooter = figureOf(side, 4), into = direction(side), gx = goalX(other(side));
  const mark: Spot = { x: gx + into * 24, y: COURT.midY, h: 0 };
  const guard: Point = { x: gx + into * 3, y: COURT.midY }, waiting: Point = { x: mark.x + into * 7, y: mark.y + 1 }, strike: Point = { x: mark.x + into * 2, y: mark.y };
  const st = new Stage({
    positions: Array.from({ length: FIGURES }, (_, f) => (f === keeper ? guard : f === shooter ? waiting : { x: COURT.midX, y: COURT.midY })), owner: shooter,
    people: Array.from({ length: FIGURES }, (_, f) => (f === keeper ? cast[side].keeper : f === shooter ? cast[side].fours[0]?.[3] ?? cast[side].fours[0]?.[0] ?? null : null)),
  }, random, { styles: { home: "passing", away: "passing" }, flying: { home: false, away: false } });
  const beat = (seconds: number, ...runs: [number, Point][]) => st.move(seconds, mark, side, { exact: true, still: new Set([keeper, shooter].filter((f) => !runs.some(([g]) => g === f))), runs: new Map(runs) });
  for (let i = 0; i < 4; i++) {
    if (side === "home") st.shout("crowd", warmUpShout(st), st.t + 1.6, 3);
    const from = st.t;
    if (delay > 0) beat(delay);
    beat(RUN_UP, [shooter, strike]);
    st.rest(mark, from, st.t);
    const shotAt = st.t, way = random() < 0.5 ? -1 : 1, luck = random();
    const saved = luck < 0.45, wide = luck > 0.85;
    const saving = saved ? savedBy(st, keeper, gx, into, way, "") : null;
    const end: Spot = saving?.spot ?? (wide ? { x: gx - into * 8, y: COURT.midY + way * st.between(11, 14), h: st.between(3, 8) } : { x: gx - into * 3.2, y: COURT.midY + way * st.between(3, 6), h: st.between(0.5, 6) });
    const beaten = saving ? null : beatenBy(st, keeper, gx, into, end);
    beat(FLIGHT, [keeper, (saving ?? beaten!).stand]);
    st.fly(shotAt, st.t, end, 0.4, mark);
    const landed = st.t, floor: Spot = { ...end, h: 0 }, caught = landed + WATCHING * 0.9;
    beat(WATCHING);
    if (saving) { saving.play(shotAt, landed, caught, st.t); st.owner = keeper; st.hold(caught); st.owner = shooter; }
    else { beaten!.play(shotAt, landed, st.t); st.fly(landed, landed + 0.3, floor, 0, end); st.rest(floor, landed + 0.3, st.t); }
    const back = st.t;
    beat(RETURNING, [keeper, guard], [shooter, waiting]);
    st.fly(back, st.t, mark, saving ? 3 : 0, saving ? keeper : floor);
    const ready = st.t;
    beat(from + ROUND - st.t);
    st.rest(mark, ready, st.t);
  }
  return st.finish({ loop: true });
}
