/** Kamera: za běžné hry vidí celou halu, k šanci se přiblíží a po gólu najede na střelce. */
import { clamp, easing, lerp, type Point } from "./math";
import { BENCH, VIEW, type Clip, type Cue, type Spot } from "./stage";

/** Na co se kouká: střed záběru a přiblížení. */
export interface Shot { x: number; y: number; zoom: number }
export const WIDE: Shot = { x: VIEW.width / 2, y: VIEW.height / 2, zoom: 1 };

/** Nápis přes obraz visí v horní polovině, o koho jde proto drží níž. */
const FOCUS_AT = 0.68;
const focus = (at: Point, zoom: number): Shot => ({ x: at.x, y: at.y - 5 - ((FOCUS_AT - 0.5) * VIEW.height) / zoom, zoom });

/** Záběr nesmí vyjet z obrázku. */
export function inside({ x, y, zoom }: Shot): Shot {
  const z = Math.max(1, zoom), halfX = VIEW.width / 2 / z, halfY = VIEW.height / 2 / z;
  return { x: clamp(x, halfX, VIEW.width - halfX), y: clamp(y, halfY, VIEW.height - halfY), zoom: z };
}

interface Scene { clip: Clip; cue: Cue | null; ball: Spot; figures: Point[]; shootout: boolean; /** Úzký obraz na telefonu. */ compact: boolean; /** Střed společné oslavy, když zrovna běží. */ show: Point | null }
export function aim({ clip, cue, ball, figures, shootout, compact, show }: Scene): Shot {
  const about = cue?.figure != null ? figures[cue.figure] : null, high = { x: ball.x, y: ball.y - ball.h * 0.6 };
  if (clip.party) return inside({ x: 80, y: 60, zoom: 1.12 });
  if (show) return inside(focus(show, compact ? 1.85 : 1.7));
  switch (cue?.kind) {
    case "goal": case "scored": if (about) return inside(focus(about, cue.kind === "goal" ? 1.55 : 1.4)); break;
    case "chance": return inside(focus(ball, compact ? 1.42 : 1.3));
    case "save": case "miss": case "post": case "missed": return inside(focus(high, compact ? 1.42 : 1.32));
    case "slip": case "injury": case "suspension": if (about) return inside(focus(about, 1.5)); break;
    case "timeout": return inside(focus({ x: BENCH[cue.side], y: 86 }, 1.4));
  }
  if (shootout) return inside({ x: 122, y: 62, zoom: 1.35 });
  return compact && !clip.kids && !clip.secondBall ? inside({ x: ball.x, y: 58, zoom: 1.2 }) : WIDE;
}

/** Plynulý dojezd na nový záběr: k akci rychleji než zpátky na celek. */
export function glide(from: Shot, to: Shot, dt: number): Shot {
  const share = easing(to.zoom > from.zoom + 0.02 ? 3.4 : 2.2, dt);
  return { x: lerp(from.x, to.x, share), y: lerp(from.y, to.y, share), zoom: lerp(from.zoom, to.zoom, share) };
}

/** Posun obrázku, který záběr ukáže: bod `p` skončí na `p * zoom + posun`. */
export const offsetOf = (shot: Shot): Point => ({ x: VIEW.width / 2 - shot.x * shot.zoom, y: VIEW.height / 2 - shot.y * shot.zoom });
