/** Halový zápas ve 2D: časová osa záznamu. Je to sestřih, klidné minuty jsou krátké a akce mají svůj čas. */
import { finaleClip, HALF_MINUTES, isGoal, kidsClip, MATCH_MINUTES, minuteClip, replaySeconds, shootoutClip, warmUpClip, type HallCast, type HallEvent, type Kick } from "./scenes";
import { connect } from "./motion";
import type { Clip, Cue, Shout, Side } from "./stage";

export type SegmentKind = "minute" | "break" | "shootout" | "finale";
export interface Segment { kind: SegmentKind; minute: number; from: number; to: number; clip: Clip }
export interface Broadcast {
  segments: Segment[];
  /** Kdy se na ose objeví událost zápasu (stejné pořadí jako `events`); do té doby ji stránka neprozradí. */
  revealed: number[];
  /** Kdy padly penalty v rozstřelu. */
  kicks: number[];
  /** Kdy zápas i s rozstřelem skončil; dál už jen oslava. */
  end: number;
}
export interface MatchFacts { cast: HallCast; events: HallEvent[]; kicks: Kick[]; winner: Side | null }

const BREAK_SECONDS = 6;
const FINALE_SECONDS = 7;
/** Jak dlouho svítí „POLOČAS“ a „KONEC“ se skóre, než se ukážou děti nebo oslava. */
export const OPENING = 3;

export function replayBroadcast({ cast, events, kicks, winner }: MatchFacts): Broadcast {
  const segments: Segment[] = [];
  let at = 0;
  const add = (kind: SegmentKind, minute: number, clip: Clip, seconds = clip.seconds) => { segments.push({ kind, minute, from: at, to: at + seconds, clip }); at += seconds; };
  let previous: Clip | null = null;
  for (let minute = 1; minute <= MATCH_MINUTES; minute++) {
    const clip = minuteClip(cast, events, minute, replaySeconds(events, minute));
    if (previous && minute !== HALF_MINUTES + 1) connect(previous, clip);
    previous = clip;
    add("minute", minute, clip);
    if (minute === HALF_MINUTES) add("break", minute, kidsClip(cast.matchId), BREAK_SECONDS);
  }
  if (kicks.length > 0) add("shootout", MATCH_MINUTES, shootoutClip(cast, events, kicks));
  const end = at;
  add("finale", MATCH_MINUTES, finaleClip(cast, events, winner), FINALE_SECONDS);
  const revealed = events.map(() => Infinity), kicked = kicks.map(() => Infinity);
  for (const s of segments) for (const cue of s.clip.cues) {
    if (cue.event !== null) revealed[cue.event] = s.from + cue.at;
    if (cue.kick !== null) kicked[cue.kick] = s.from + cue.at;
  }
  return { segments, revealed, kicks: kicked, end };
}

/** Před výkopem se střílí na brankáře; dokud se neví, kdo nastoupí, kopou si tam děti. Časy jsou záporné. */
export function waitingBroadcast(matchId: string, cast: HallCast | null): Broadcast {
  return { segments: [{ kind: "break", minute: 0, from: -1e8, to: 0, clip: cast ? warmUpClip(cast) : kidsClip(matchId) }], revealed: [], kicks: [], end: 0 };
}

export interface Moment { segment: Segment; /** Čas v klipu. */ t: number }

/** Co je v obraze v čase `at`. Po konci se drží oslava. */
export function momentAt(b: Broadcast, at: number): Moment | null {
  const segment = b.segments.findLast((s) => s.from <= at) ?? b.segments[0];
  if (!segment) return null;
  const { clip } = segment, passed = Math.max(0, at - segment.from);
  return { segment, t: clip.loop ? passed % clip.seconds : Math.min(passed, clip.seconds) };
}

/** Nápis, který má přednost: výsledek akce před „ŠANCE“, novější před starším. */
export const cueAt = (m: Moment): Cue | null => m.segment.clip.cues.findLast((c) => c.at <= m.t && m.t < c.until) ?? null;
export const shoutAt = (m: Moment): Shout | null => m.segment.clip.shouts.findLast((s) => s.at <= m.t && m.t < s.until) ?? null;

/** Kdo se zrovna řítí na branku: šance už začala, ale ještě nemá konec. */
export function attackAt(m: Moment): Side | null {
  const { cues } = m.segment.clip;
  const chance = cues.findLast((c) => c.kind === "chance" && c.at <= m.t);
  const outcome = chance && cues.find((c) => c.event !== null && c.at > chance.at);
  return chance && outcome && m.t < outcome.at ? chance.side : null;
}

export interface Told { score: Record<Side, number>; pens: Record<Side, number>; /** Kolik událostí už divák viděl. */ events: number; kicks: number }

export function toldAt(b: Broadcast, facts: Pick<MatchFacts, "events" | "kicks">, at: number): Told {
  const score = { home: 0, away: 0 }, pens = { home: 0, away: 0 };
  let events = 0, kicks = 0;
  facts.events.forEach((e, i) => { if (b.revealed[i] <= at) { events++; if (isGoal(e)) score[e.side]++; } });
  facts.kicks.forEach((k, i) => { if (b.kicks[i] <= at) { kicks++; if (k.goal) pens[k.side]++; } });
  return { score, pens, events, kicks };
}

/** Kam skočí „předchozí“ a „další“ akce: chvíli před tím, než se stane. */
export function actionStarts(b: Broadcast, facts: Pick<MatchFacts, "events" | "kicks">): number[] {
  const loud = facts.events.flatMap((e, i) => (e.type === "style" ? [] : [Math.max(0, b.revealed[i] - 3.2)]));
  return [...loud, ...b.kicks.map((k) => k - 1.8)].filter(Number.isFinite).sort((x, y) => x - y);
}
