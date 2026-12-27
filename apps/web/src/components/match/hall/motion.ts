/**
 * Z rozestavení po beatech (stage.ts) udělá běh živých lidí. Každý má vlastní reakci, rozbíhá se a brzdí podle váhy,
 * k míči se otáčí, na místě přešlapuje a do spoluhráče nevběhne. Beaty říkají, kde má kdo kdy být, tady se řeší, jak
 * se tam dostane. Počítá se jednou pro celý klip, kreslení pak jen čte.
 */
import { bodyOf } from "./body";
import { clamp, distance, hashOf, lerp, type Point } from "./math";
import { endsDown, partOf, partyOf } from "./party";
import { faceOf, rotate, yawOf } from "./turn";
import { ballOn, BENCH, COURT, DEPTH, direction, routeAt, sideOfFigure, slotOfFigure, type Clip, type CueKind, type HallPerson, type Key, type Side } from "./stage";

/** Stav hráče: kde je, jak rychle běží, jak je natočený (turn.ts) a na kterou stranu tím kouká (−1 doleva až 1 doprava). */
export interface Runner extends Point { vx: number; vy: number; yaw: number; face: number }
/** `cuts` = mezi kterými kroky na místo figury přešel někdo odjinud a kdy přesně. */
interface Track { cuts: Map<number, number>; x: Float32Array; y: Float32Array; vx: Float32Array; vy: Float32Array; yaw: Float32Array }
interface Baked { steps: number; /** Délka kroku ve vteřinách. */ step: number; tracks: Track[]; /** Srážky každé figury. */ hits: Hit[][]; substitutes: Substitute[] }

/** Srážka se soupeřem z pohledu jednoho z nich. */
export interface Hit extends Point {
  by: number; at: number;
  /** `x`, `y` je směr, kterým ho to odhodilo, `speed` o kolik mu to změnilo rychlost a `force` totéž od 0 do 1. */
  speed: number; force: number;
  /** Neustál to a do `until` leží; jinak do té doby jen vrávorá. */
  fall: boolean; until: number;
}

/** Kdo přibíhá z lavičky nebo na ni odbíhá, zatímco jeho místo na hřišti drží někdo jiný. */
export interface Substitute { person: HallPerson; side: Side; from: number; to: number; start: Runner; end: Runner }

/** Kolikrát za vteřinu se pohyb počítá. Krok se u každého klipu trochu upraví, ať vyjde přesně na jeho konec. */
const RATE = 40;
const stepsOf = (clip: Clip) => Math.max(2, Math.ceil(clip.seconds * RATE - 1e-6) + 1);
/** Nejvyšší rychlost a zrychlení (jednotky za vteřinu); hráč měří asi jedenáct jednotek. */
const TOP_SPEED = 38, PUSH = 62;
/** Tempo, kterým se běží do postavení, když na to je času dost. */
const CRUISE = 13;
/** Jak daleko od sebe se dva hráči udrží; při oslavě se objímají. */
const ROOM = 4.8, HUG = 2.6;
/** Než se kdo zvedne ze země. */
export const RISE_SECONDS = 0.7;
/** Na jakou vzdálenost do sebe dva narazí, jak rychle se k sobě musí blížit a kolik rychlosti jim odraz vrátí. */
const CONTACT = 4.6, CLASH_SPEED = 7, BOUNCE = 0.25;
/** Změna rychlosti, kterou už nikdo neustojí, a kolik ze síly nárazu hráče nejvýš odhodí. */
const KNOCKDOWN = 12, MAX_SHOVE = 11;
/** Jak dlouho náraz trvá a po jaké době může přijít další. */
const SHOVE_SECONDS = 0.08, CALM_SECONDS = 1.1;
/** Kde za spodním okrajem obrazu střídající mizí. */
const OFF_SCREEN = 113;
const SUB_SPEED = 25;

const neighbours = new WeakMap<Clip, { before?: Clip; after?: Clip }>();
export const clipBefore = (clip: Clip): Clip | undefined => neighbours.get(clip)?.before;
export const clipAfter = (clip: Clip): Clip | undefined => neighbours.get(clip)?.after;
/** Druhý klip plynule naváže na první: hráči na přelomu minuty nezastaví a střídající doběhnou. */
export function connect(first: Clip, second: Clip): void {
  neighbours.set(first, { ...neighbours.get(first), after: second });
  neighbours.set(second, { ...neighbours.get(second), before: first });
}

const known = new WeakMap<Clip, Baked>();
function bakedOf(clip: Clip): Baked {
  const ready = known.get(clip);
  if (ready) return ready;
  const steps = stepsOf(clip), step = clip.seconds / (steps - 1), { tracks, hits } = clip.party ? { tracks: along(clip, steps, step), hits: clip.tracks.map(() => []) } : simulate(clip, steps, step);
  const baked: Baked = { steps, step, tracks, hits, substitutes: [] };
  known.set(clip, baked);
  exchange(clip, baked);
  baked.substitutes = substitutesOf(clip, baked);
  return baked;
}

function read({ steps, step, tracks }: Baked, figure: number, t: number): Runner {
  const { x, y, vx, vy, yaw, cuts } = tracks[figure], at = clamp(t / step, 0, steps - 1), i = Math.min(steps - 2, Math.floor(at)), cut = cuts.get(i), s = cut === undefined ? at - i : t < cut ? 0 : 1, mix = (a: Float32Array) => lerp(a[i], a[i + 1], s);
  const turned = mix(yaw);
  return { x: mix(x), y: mix(y), vx: mix(vx), vy: mix(vy), yaw: turned, face: faceOf(turned) };
}
export const runnerAt = (clip: Clip, figure: number, t: number): Runner => read(bakedOf(clip), figure, t);

export const hitsOf = (clip: Clip, figure: number): readonly Hit[] => bakedOf(clip).hits[figure];
/** Srážka, ze které se hráč v čase `t` zrovna vzpamatovává. */
export const hitAt = (clip: Clip, figure: number, t: number): Hit | null => hitsOf(clip, figure).findLast((h) => h.at <= t && t < h.until) ?? null;

const emptyTrack = (n: number): Track => ({ cuts: new Map(), x: new Float32Array(n), y: new Float32Array(n), vx: new Float32Array(n), vy: new Float32Array(n), yaw: new Float32Array(n) });

/** Rychlost se vždycky dopočítá z výsledné dráhy, ať nohy sedí k tomu, co je vidět. */
function measure(track: Track, step: number, from = 0, to = track.x.length - 1) {
  const last = track.x.length - 1;
  for (let i = from; i <= to; i++) {
    const a = i === 0 || track.cuts.has(i - 1) ? i : i - 1, b = i === last || track.cuts.has(i) ? i : i + 1, dt = Math.max(1, b - a) * step;
    track.vx[i] = (track.x[b] - track.x[a]) / dt; track.vy[i] = (track.y[b] - track.y[a]) / dt;
  }
}

/** Mašinka po zápase jede přesně po své dráze. */
function along(clip: Clip, n: number, step: number): Track[] {
  return clip.tracks.map((_, f) => {
    const track = emptyTrack(n);
    for (let i = 0; i < n; i++) { const p = routeAt(clip, f, i * step); track.x[i] = p.x; track.y[i] = p.y; }
    measure(track, step);
    for (let i = 0; i < n; i++) {
      const moving = Math.hypot(track.vx[i], track.vy[i]) > 1, yaw = moving ? yawOf(track.vx[i], track.vy[i] / DEPTH) : sideways(direction(sideOfFigure(f)), 0);
      track.yaw[i] = i === 0 ? yaw : track.yaw[i - 1] + Math.atan2(Math.sin(yaw - track.yaw[i - 1]), Math.cos(yaw - track.yaw[i - 1]));
    }
    return track;
  });
}

/** Z haly se nevybíhá: za branku nejvýš do sítě, dole k lavičce. */
const insideX = (x: number) => clamp(x, COURT.left - 5.8, COURT.right + 5.8), insideY = (y: number) => clamp(y, COURT.top - 5, 97.5);

/** Míče na hřišti. Před zápasem má každá strana svůj, při hře je jeden pro všechny. */
function ballsAt(clip: Clip, t: number): Record<Side, Point> {
  const ball = ballOn(clip, t, clip.ball, routeAt);
  return { home: ball, away: clip.secondBall ? ballOn(clip, t, clip.secondBall, routeAt) : ball };
}

/** Kdy se hra nehraje: do nikoho se nevráží. */
const STOPPED: CueKind[] = ["goal", "timeout", "suspension", "injury", "scored", "missed"];
const inPlay = (clip: Clip, t: number) => !clip.kids && !clip.secondBall && ballOwner(clip, t) !== null && !clip.cues.some((c) => STOPPED.includes(c.kind) && t > c.at - 0.1 && t < c.until + 0.5);
/** Jestli se bez hráče akce od `from` do `to` obejde: nemá míč ani ho nedostane, nikam nemusí doběhnout a nestřídá. */
const spare = (clip: Clip, f: number, from: number, to: number) => from > 0.3 && to < clip.seconds - 0.5
  && !clip.ball.some((p) => p.from < to && p.to > from && (p.kind === "hold" ? p.figure === f : p.start === f || p.end === f))
  && !clip.tracks[f].some((k, i, keys) => k.mode !== "drift" && k.t > from && (keys[i - 1]?.t ?? 0) < to)
  && !clip.poses.some((p) => p.figure === f && p.from < to && p.to > from) && !clip.stints[f].some((s) => s.from > from - 0.3 && s.from < to + 0.3)
  && !clip.cues.some((c) => STOPPED.includes(c.kind) && c.at < to && c.until > from);

/** Kdy hráč neběží po svém: leží, nebo je brankář v zákroku. `meet` je, kdy a kde se má dotknout míče. */
interface Lying { from: number; to: number; pose: "down" | "slip" | "dive"; meet?: Key }

/** Za jak dlouho se hráč dostane na rychlost, kterou chce mít. */
const BRISK = 0.085;
/** Jak prudce se rozbíhá a brzdí, kdo má být na čas na svém místě ve společné oslavě, a jak rychle se v ní nejvýš pohne. */
const EAGER = 170, SHOW_SPEED = 48;
function simulate(clip: Clip, n: number, step: number): Pick<Baked, "tracks" | "hits"> {
  const before = neighbours.get(clip)?.before, last = before ? bakedOf(before) : null;
  const tracks = clip.tracks.map(() => emptyTrack(n)), hits = clip.tracks.map((): Hit[] => []);
  const atStart = ballsAt(clip, 0);
  const runners = clip.tracks.map((keys, f) => {
    const person = clip.stints[f][0].person ?? clip.stints[f].find((s) => s.person)?.person ?? null, luck = person ? hashOf(person.id) : 0.5, { heavy, mass } = person ? bodyOf(person) : { heavy: 0, mass: 76 };
    const old = last ? read(last, f, Infinity) : null, ahead = atStart[sideOfFigure(f)].x - keys[0].x;
    return {
      f, keys, luck, heavy, mass, slot: slotOfFigure(f), next: 1, x: keys[0].x, y: keys[0].y, vx: old?.vx ?? 0, vy: old?.vy ?? 0, yaw: old?.yaw ?? sideways(Math.abs(ahead) > 2.7 ? Math.sign(ahead) : direction(sideOfFigure(f)), 0), spin: 0,
      // Někdo hru čte a vyběhne dřív, jiný kouká a vyrazí pozdě.
      lead: 0.2 - luck * 0.24 - heavy * 0.06, push: PUSH * (1 - heavy * 0.34),
      lying: [...clip.parties.filter((p) => endsDown(p, f)).map((p): Lying => ({ from: p.to, to: p.to, pose: "down" })), ...clip.saves.filter((s) => s.figure === f).map((s): Lying => ({ from: s.from, to: s.to, pose: "dive", meet: keys.find((k) => Math.abs(k.t - s.hit) < 1e-6) })), ...clip.poses.flatMap((p): Lying[] => (p.figure === f && (p.pose === "down" || p.pose === "slip") ? [{ from: p.from, to: p.to, pose: p.pose }] : []))],
      shows: clip.parties.filter((p) => p.cast.includes(f)),
      kicks: clip.ball.flatMap((p) => (p.kind !== "hold" && p.start === f && p.end !== f ? [p] : [])),
      hugs: clip.poses.filter((p) => p.figure === f && p.pose === "cheer"),
      /** Kam ho právě strká náraz, do kdy se pak nemůže pořádně opřít a do kdy ho nikdo další nesrazí. */
      shove: { x: 0, y: 0, until: 0 }, unsteady: 0, calm: 0.2,
    };
  });
  const stint = clip.stints.map(() => 0), present = clip.stints.map((stints) => stints[0].person !== null);
  for (let i = 0; i < n; i++) {
    const t = i * step, balls = ballsAt(clip, t), owner = ballOwner(clip, t);
    clip.stints.forEach((stints, f) => {
      const was = present[f];
      while (stints[stint[f] + 1]?.from <= t) present[f] = stints[++stint[f]].person !== null;
      // Kdo přišel na prázdné místo, začíná tam, kam doběhl z lavičky.
      if (present[f] && !was && i > 0) { const { x, y } = routeAt(clip, f, t); runners[f].x = x; runners[f].y = y; tracks[f].cuts.set(i - 1, stints[stint[f]].from); }
    });
    const carrier = owner === null ? null : runners[owner];
    const pressed = carrier !== null && runners.some((o) => present[o.f] && sideOfFigure(o.f) !== sideOfFigure(carrier.f) && distance(o, carrier) < 13);
    for (const r of runners) { const k = tracks[r.f]; k.x[i] = r.x; k.y[i] = r.y; k.yaw[i] = r.yaw; }
    if (inPlay(clip, t)) clash(clip, t, runners.filter((r) => present[r.f] && r.slot !== 0 && r.calm <= t), hits);
    for (const r of runners) {
      const ball = balls[sideOfFigure(r.f)];
      while (r.next < r.keys.length - 1 && r.keys[r.next].t <= t + r.lead) r.next++;
      const key = r.keys[Math.min(r.next, r.keys.length - 1)], left = key.t - t;
      const down = r.lying.find((p) => t >= p.from && t < p.to + (p.pose === "dive" ? 0 : RISE_SECONDS));
      let goal: Point = key, wantX: number, wantY: number, limit = r.push;
      // Brankář sleduje míč pořád, ne až na povel.
      if (r.slot === 0 && key.mode === "drift" && Math.abs(key.x - COURT.midX) > 55) goal = { x: key.x, y: COURT.midY + clamp((ball.y - COURT.midY) * 0.34, -5.5, 5.5) };
      const dx = goal.x - r.x, dy = goal.y - r.y, far = Math.hypot(dx, dy);
      if (!present[r.f]) { r.vx = r.vy = 0; continue; }
      const show = partyOf(r.shows, r.f, t);
      if (show) {
        // Ve společné oslavě má každý své místo na čas; při ní už jde přesně podle scénky.
        const now = partOf(show, r.f, t), place = partOf(show, r.f, t + step), rest = show.start - t, gapX = now.x - r.x, gapY = now.y - r.y;
        if (rest > step * 2) {
          const pull = (gap: number, v: number) => (6 * gap) / rest ** 2 - (4 * v) / rest, ax = pull(gapX, r.vx), ay = pull(gapY, r.vy), cut = Math.min(1, EAGER / Math.max(0.001, Math.hypot(ax, ay)));
          r.vx += ax * cut * step; r.vy += ay * cut * step;
          const v = Math.hypot(r.vx, r.vy); if (v > TOP_SPEED) { r.vx *= TOP_SPEED / v; r.vy *= TOP_SPEED / v; }
        } else { const vx = (place.x - now.x) / step + gapX * 14, vy = (place.y - now.y) / step + gapY * 14, share = Math.min(1, SHOW_SPEED / Math.max(0.001, Math.hypot(vx, vy))); r.vx = vx * share; r.vy = vy * share; }
        r.x = insideX(r.x + r.vx * step); r.y = insideY(r.y + r.vy * step);
        if (rest < 0.3) rotate(r, place.yaw, step); else turn(r, t, ball, owner, step);
        continue;
      }
      if (down && !(down.meet && t < down.meet.t)) {
        // Po uklouznutí i po skoku to ještě kus jede, pak se leží.
        const drag = Math.exp(-step * (down.pose === "slip" ? 3.2 : down.pose === "dive" ? 6 : 9));
        wantX = r.vx * drag; wantY = r.vy * drag; limit = 400;
      } else if (down?.meet) {
        // Skok na čas: na místě je přesně ve chvíli dotyku a ještě má kus rychlosti na skluz.
        const rest = Math.max(down.meet.t - t, step * 1.5), pull = (gap: number, v: number) => v + BRISK * ((5 * gap) / rest ** 2 - (4 * v) / rest);
        wantX = pull(down.meet.x - r.x, r.vx); wantY = pull(down.meet.y - r.y, r.vy); limit = 900;
      }
      else if (key.mode === "still" && far < 1.5) { wantX = dx * 4; wantY = dy * 4; }
      else if (key.mode === "drift" && far < 2.2) {
        // Na místě se nestojí: přešlapuje, uvolňuje se, drží si odstup.
        const beat = t * (1.5 + r.luck) + r.luck * 20;
        wantX = (dx + Math.sin(beat) * 1.7) * 4.5; wantY = (dy + Math.sin(beat * 1.37 + 1) * 1.1) * 4.5;
        const v = Math.hypot(wantX, wantY); if (v > 8) { wantX *= 8 / v; wantY *= 8 / v; }
      } else {
        const need = far / Math.max(0.07, left), after = r.keys[r.next + 1], stops = !after || after.mode === "still" || (after.x === key.x && after.y === key.y);
        let v = key.mode === "drift" ? Math.max(need, CRUISE * (0.85 + r.luck * 0.4 - r.heavy * 0.15)) : need;
        // Kdo má zastavit, začne brzdit včas; kdo běží dál, místem jen proběhne.
        if (key.mode === "drift" || (stops && r.next < r.keys.length - 1)) v = Math.min(v, Math.sqrt(2 * r.push * 0.62 * far));
        v = Math.min(TOP_SPEED, v);
        wantX = (dx / Math.max(0.001, far)) * v; wantY = (dy / Math.max(0.001, far)) * v;
        // Kličky: s míčem u nohy a soupeřem na dohled se neběží rovně.
        if (owner === r.f && v > 6 && left > 0.35 && pressed) { const weave = Math.sin(t * 6.4 + r.luck * 9) * 0.55, x = wantX; wantX = x * Math.cos(weave) - wantY * Math.sin(weave); wantY = x * Math.sin(weave) + wantY * Math.cos(weave); }
        if (need > 24) limit *= 1.5;
      }
      if (!down) {
        const hugging = r.hugs.some((p) => t >= p.from && t < p.to);
        for (const o of runners) {
          if (o === r || o.slot === 0 || r.slot === 0 || !present[o.f] || Math.abs(r.x - o.x) > ROOM || Math.abs(r.y - o.y) > ROOM) continue;
          const gap = Math.hypot(r.x - o.x, r.y - o.y), room = hugging ? HUG : ROOM;
          if (gap >= room || gap < 0.01) continue;
          // Lehčí uhne víc: s pupkáčem se nikdo nepere. Kdo má míč, drží směr.
          const yields = (owner === r.f ? 0.35 : 1) * (1 + (o.heavy - r.heavy) * 0.6), force = (room - gap) * 7 * yields;
          wantX += ((r.x - o.x) / gap) * force; wantY += ((r.y - o.y) / gap) * force + (Math.abs(r.y - o.y) < 0.4 ? (r.f < o.f ? force : -force) * 0.5 : 0);
        }
      }
      if (t < r.unsteady) limit *= left < 0.6 && key.mode === "run" ? 0.8 : 0.4;
      const ax = (wantX - r.vx) / BRISK, ay = (wantY - r.vy) / BRISK, a = Math.hypot(ax, ay), cut = a > limit ? limit / a : 1;
      r.vx += ax * cut * step; r.vy += ay * cut * step;
      if (t < r.shove.until - 1e-6) { r.vx += r.shove.x * step; r.vy += r.shove.y * step; }
      r.x = insideX(r.x + r.vx * step); r.y = insideY(r.y + r.vy * step);
      if (!down) turn(r, t, ball, owner, step);
      // V zákroku je čelem do hřiště; v rozstřelu chytají oba ve stejné brance.
      else if (down.pose === "dive") rotate(r, sideways(r.x > COURT.midX ? -1 : 1, 0), step);
    }
  }
  // Na konec klipu se doběhne přesně tam, kde začíná další.
  runners.forEach((r) => {
    const track = tracks[r.f], end = r.keys[r.keys.length - 1], ex = end.x - track.x[n - 1], ey = end.y - track.y[n - 1], window = Math.min(n - 1, Math.round(clamp(Math.hypot(ex, ey) / 7, 0.4, 1.3) / step));
    for (let i = n - 1 - window; i < n; i++) { const s = (i - (n - 1 - window)) / window, share = s * s * (3 - 2 * s); track.x[i] += ex * share; track.y[i] += ey * share; }
    measure(track, step);
  });
  return { tracks, hits };
}

interface Clashing extends Point { f: number; keys: Key[]; next: number; vx: number; vy: number; luck: number; heavy: number; mass: number; lying: Lying[]; kicks: { from: number }[]; shove: { x: number; y: number; until: number }; unsteady: number; calm: number }
/** Soupeři, kteří do sebe v běhu narazí. Kdo je lehčí, toho to odhodí víc; koho to vezme naplno, ten jde k zemi. */
function clash(clip: Clip, t: number, runners: Clashing[], hits: Hit[][]) {
  const busy = (r: Clashing) => r.lying.some((p) => t >= p.from - 0.1 && t < p.to + RISE_SECONDS) || r.kicks.some((k) => t > k.from - 0.35 && t < k.from + 0.35) || clip.poses.some((p) => p.figure === r.f && t >= p.from && t < p.to + 1.6);
  for (const a of runners) for (const b of runners) {
    if (sideOfFigure(a.f) !== "home" || sideOfFigure(b.f) !== "away" || a.calm > t || b.calm > t) continue;
    const gap = distance(a, b), nx = (a.x - b.x) / Math.max(0.01, gap), ny = (a.y - b.y) / Math.max(0.01, gap), closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (gap > CONTACT || gap < 0.01 || closing < CLASH_SPEED || busy(a) || busy(b)) continue;
    const impulse = ((1 + BOUNCE) * closing) / (1 / a.mass + 1 / b.mass), chance = hashOf(`${clip.stints[a.f][0].person?.id}:${b.f}:${t.toFixed(2)}`);
    const struck = [{ r: a, by: b.f, way: 1 }, { r: b, by: a.f, way: -1 }].map((x) => ({ ...x, speed: impulse / x.r.mass })), hardest = Math.max(...struck.map((x) => x.speed));
    for (const { r, by, way, speed } of struck) {
      const force = Math.min(1, speed / KNOCKDOWN), rest = 0.85 + r.heavy * 0.4;
      // K zemi jde nejvýš jeden z dvojice a jen ten, bez koho se akce obejde.
      const fall = speed === hardest && (speed / KNOCKDOWN) * (0.75 + chance * 0.5) > 0.8 && spare(clip, r.f, t, t + rest + RISE_SECONDS + 0.45);
      // Kdo běží na přesně dané místo, ten se drží na nohou a náraz ho jen vychýlí.
      const due = r.keys[Math.min(r.next, r.keys.length - 1)], share = (Math.min(MAX_SHOVE, speed) / SHOVE_SECONDS) * (!fall && due.mode === "run" && due.t - t < 0.6 ? 0.45 : 1);
      r.shove = { x: nx * way * share, y: ny * way * share, until: t + SHOVE_SECONDS };
      r.unsteady = t + 0.2 + force * 0.35; r.calm = t + CALM_SECONDS + (fall ? rest + RISE_SECONDS : 0);
      if (fall) r.lying.push({ from: t + SHOVE_SECONDS, to: t + rest, pose: "slip" });
      hits[r.f].push({ by, at: t, x: nx * way, y: ny * way, speed, force, fall, until: t + (fall ? rest : 0.8) });
    }
  }
}

/** Nejvíc o kolik se kouká šikmo do hloubky haly: i kdo běží rovnou od diváka, ukáže kus profilu. Brankář se drží čelem ke hře. */
const SLANT = 1, KEEPER_SLANT = 0.6;
/** Natočení na stranu `side`, odkloněné o `slant` k divákovi (záporné od něj). */
const sideways = (side: number, slant: number) => (side < 0 ? Math.PI - slant : slant);

interface Looking extends Point { f: number; slot: number; vx: number; vy: number; yaw: number; spin: number; kicks: { from: number; start: unknown; end: number | Point }[] }
/** Kam se kouká: v běhu po směru, pomalu a na místě za míčem (i když se přitom couvá), při kopu tam, kam se kope. */
function turn(r: Looking, t: number, ball: Point, owner: number | null, step: number) {
  const speed = Math.hypot(r.vx, r.vy), kick = r.kicks.find((k) => t > k.from - 0.34 && t < k.from + 0.16 && typeof k.end !== "number"), most = r.slot === 0 ? KEEPER_SLANT : SLANT;
  const now = Math.cos(r.yaw) < 0 ? -1 : 1, towards = (x: number, y: number, side = 0) => sideways(side || now, clamp(yawOf(Math.abs(x), y / DEPTH), -most, most));
  let goal: number;
  if (kick) { const { x, y } = kick.end as Point; goal = towards(x - r.x, y - r.y, Math.sign(x - r.x)); }
  else if (owner === r.f || (speed > 15 && Math.abs(r.vx) > 5)) goal = speed > 5 ? towards(r.vx, r.vy, Math.abs(r.vx) > 5 ? Math.sign(r.vx) : 0) : towards(1, 0);
  else goal = towards(ball.x - r.x, ball.y - r.y, Math.abs(ball.x - r.x) > 2.7 ? Math.sign(ball.x - r.x) : 0);
  rotate(r, goal, step, r.vy < -7);
}

/** Komu míč patří: kdo ho drží, nebo komu letí. */
export function ballOwner(clip: Clip, t: number): number | null {
  const phase = clip.ball.findLast((p) => p.from <= t) ?? clip.ball[0];
  if (!phase) return null;
  if (phase.kind === "hold") return phase.figure;
  return typeof phase.end === "number" ? phase.end : null;
}

// ─── Střídání ───────────────────────────────────────────────────────────────

interface Swap { figure: number; at: number; out: HallPerson | null; in: HallPerson | null }
const swapsOf = (clip: Clip): Swap[] => clip.stints.flatMap((all, figure) => {
  // Kdo by na místě byl nulovou dobu, ten tam vůbec nebyl.
  const stints = all.filter((s, i) => i === all.length - 1 || all[i + 1].from > s.from);
  return stints.slice(1).flatMap((s, i): Swap[] => (s.person?.id === stints[i].person?.id ? [] : [{ figure, at: s.from, out: stints[i].person, in: s.person }]));
});
/** Na kterém místě hráč na hřišti stojí. `just` = těsně před časem `t`. */
const placeOf = (clip: Clip, id: string, t: number, just: boolean) => clip.stints.findIndex((stints) => stints.findLast((s) => (just ? s.from < t : s.from <= t))?.person?.id === id);

/** Dva hráči si vymění místo: každý k tomu novému doběhne, nepřeskočí na něj. */
function exchange(clip: Clip, { tracks, steps, step }: Baked) {
  const jobs = swapsOf(clip).flatMap((s) => {
    const old = s.in ? placeOf(clip, s.in.id, s.at, true) : -1;
    if (old < 0 || old === s.figure) return [];
    const i = clamp(Math.ceil(s.at / step - 1e-6), 1, steps - 1);
    return [{ figure: s.figure, at: s.at, i, dx: tracks[old].x[i] - tracks[s.figure].x[i], dy: tracks[old].y[i] - tracks[s.figure].y[i] }];
  });
  for (const { figure, at, i, dx, dy } of jobs) {
    const span = Math.round(clamp(Math.hypot(dx, dy) / 26, 0.4, 1.4) / step), track = tracks[figure];
    for (let k = i; k < Math.min(steps, i + span); k++) { const s = (k - i) / span, rest = 1 - s * s * (3 - 2 * s); track.x[k] = insideX(track.x[k] + dx * rest); track.y[k] = insideY(track.y[k] + dy * rest); }
    track.cuts.set(i - 1, at);
    measure(track, step, i - 1, Math.min(steps - 1, i + span));
  }
}

function substitutesOf(clip: Clip, baked: Baked): Substitute[] {
  if (clip.kids) return [];
  return swapsOf(clip).flatMap((swap) => {
    const side = sideOfFigure(swap.figure), spot = read(baked, swap.figure, swap.at), left = read(baked, swap.figure, swap.at - baked.step * 1.01);
    const door: Runner = { x: BENCH[side] + (slotOfFigure(swap.figure) - 2) * 5, y: OFF_SCREEN, vx: 0, vy: SUB_SPEED, yaw: Math.PI / 2, face: 0 };
    const seconds = Math.max(0.5, distance(spot, door) / SUB_SPEED), runs: Substitute[] = [];
    if (swap.out && placeOf(clip, swap.out.id, swap.at, false) < 0) runs.push({ person: swap.out, side, from: swap.at, to: swap.at + seconds, start: left, end: door });
    if (swap.in && placeOf(clip, swap.in.id, swap.at, true) < 0) runs.push({ person: swap.in, side, from: swap.at - seconds, to: swap.at, start: { ...door, vy: -SUB_SPEED }, end: spot });
    return runs;
  });
}

/** Kde je střídající v čase `t`. */
export function onTheRun({ start, end, from, to }: Substitute, t: number): Runner {
  const span = to - from, s = (t - from) / span, s2 = s * s, s3 = s2 * s;
  const at = (a: number, va: number, b: number, vb: number) => (2 * s3 - 3 * s2 + 1) * a + (s3 - 2 * s2 + s) * va * span + (3 * s2 - 2 * s3) * b + (s3 - s2) * vb * span;
  const speed = (a: number, va: number, b: number, vb: number) => ((6 * s2 - 6 * s) * (a - b)) / span + (3 * s2 - 4 * s + 1) * va + (3 * s2 - 2 * s) * vb;
  const vx = speed(start.x, start.vx, end.x, end.vx), vy = speed(start.y, start.vy, end.y, end.vy);
  const yaw = yawOf(vx, vy / DEPTH);
  return { x: at(start.x, start.vx, end.x, end.vx), y: at(start.y, start.vy, end.y, end.vy), vx, vy, yaw, face: faceOf(yaw) };
}

export interface Extra extends Runner { person: HallPerson; side: Side; /** Jeho cesta a čas na ní. */ run: Substitute; time: number }
/** Střídající, kteří jsou zrovna na cestě. Kdo na přelomu minuty nedoběhl, doběhne v té další. */
export function substitutesAt(clip: Clip, t: number): Extra[] {
  const { before, after } = neighbours.get(clip) ?? {};
  const near: [Clip, number][] = [[clip, t]];
  if (before && t < 4) near.push([before, t + before.seconds]);
  if (after && t > clip.seconds - 4) near.push([after, t - clip.seconds]);
  const extras = new Map<string, Extra>();
  for (const [source, at] of near) for (const s of bakedOf(source).substitutes) {
    // Koho už je vidět na hřišti, ten podruhé neběží.
    if (at < s.from || at >= s.to || extras.has(s.person.id) || placeOf(clip, s.person.id, t, false) >= 0) continue;
    extras.set(s.person.id, { ...onTheRun(s, at), person: s.person, side: s.side, run: s, time: at });
  }
  return [...extras.values()];
}
