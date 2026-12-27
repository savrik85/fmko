"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { attackAt, cueAt, momentAt, OPENING, shoutAt, toldAt, type Broadcast, type MatchFacts, type SegmentKind, type Told } from "./broadcast";
import { drawPicture, keeperShirts, newGait, seatFans } from "./draw";
import { prepare } from "./referee";
import { HallBackdrop } from "./hall-backdrop";
import { isGoal, type HallEvent } from "./scenes";
import { bannerOf, type Banner } from "./shouts";
import { VIEW, type Cue, type Shout, type Side } from "./stage";
import type { HallKit, HallVenue } from "./types";

/** Kde přenos je: `at` vteřin v čase `stamp`, dál běží rychlostí `speed` (0 = pauza). */
export interface Playhead { at: number; stamp: number; speed: number }
export const headAt = (head: Playhead) => head.at + ((performance.now() - head.stamp) / 1000) * head.speed;

export interface Progress {
  kind: SegmentKind; minute: number; told: Told;
  /** Kdo se zrovna řítí na branku. */
  attack: Side | null;
  /** Začátek přestávky nebo konec zápasu: přes obraz svítí skóre. */
  opening: boolean;
}

interface Props {
  matchId: string;
  venue: HallVenue;
  /** Null, dokud se neví, kdo nastoupí: na palubovce jsou děti. */
  kits: Record<Side, HallKit> | null;
  broadcast: Broadcast;
  facts: Pick<MatchFacts, "events" | "kicks">;
  head: RefObject<Playhead>;
  /** Co svítí na tabuli, než se začne. */
  idleClock: string;
  /** Kdo je na konci uprostřed haly; null = remíza. */
  finale: string;
  /** Finále o kapra: vítěz ho po zápase zvedne nad hlavu. */
  trophy?: boolean;
  /** Za koho hraje divák: jména se ukazují jen u jeho hráčů. Null = cizí zápas, jméno má jen hráč s míčem. */
  mine?: Side | null;
  onProgress: (progress: Progress) => void;
}

/** Nápisy přes obraz jako v ligovém záznamu: barva písma, záře a nádech celého obrazu. */
const LOOKS: Record<Banner["look"], { text: string; pulse?: string; veil: CSSProperties }> = {
  // Závoj zmizí dřív než v lize: pod nápisem se slaví a má to být vidět.
  goal: { text: "text-white drop-shadow-[0_0_40px_rgba(74,222,128,0.9)]", pulse: "goalTextPulse 0.7s ease-in-out 5", veil: { animation: "goalFlashBg 1.8s ease-out forwards" } },
  chance: { text: "text-orange-400 drop-shadow-[0_0_30px_rgba(249,115,22,0.6)]", pulse: "goalTextPulse 0.6s ease-in-out infinite", veil: { animation: "attackPulse 0.5s ease-in-out infinite" } },
  good: { text: "text-green-300 drop-shadow-[0_0_20px_rgba(74,222,128,0.6)]", veil: { background: "rgba(74, 222, 128, 0.12)" } },
  missed: { text: "text-white drop-shadow-[0_0_20px_rgba(220,40,40,0.6)]", veil: { background: "rgba(220, 40, 40, 0.12)" } },
  bad: { text: "text-[#ff6b6b] drop-shadow-lg", veil: { background: "rgba(220, 40, 40, 0.15)" } },
  gold: { text: "text-[#F5C542] drop-shadow-lg", veil: { background: "rgba(245, 197, 66, 0.15)" } },
  plain: { text: "text-white drop-shadow-[0_0_30px_rgba(255,255,255,0.4)]", veil: { background: "rgba(0, 0, 0, 0.35)" } },
};
/** Hala je pestřejší než trávník, písmo proto drží tmavý obrys. */
const OUTLINE = "0 2px 0 rgba(0,0,0,.6), 0 0 16px rgba(0,0,0,.75)";
const sizeOf = (banner: Banner) => (banner.look === "goal" && banner.title.length < 8 ? "text-5xl sm:text-8xl" : banner.title.length > 10 ? "text-2xl sm:text-5xl" : "text-4xl sm:text-6xl");
const BUBBLES: Record<Shout["from"], string> = { crowd: "left-[2%] top-[9%] rounded-bl-none", home: "left-[6%] bottom-[13%] rounded-bl-none", away: "right-[6%] bottom-[13%] rounded-br-none" };

const progressKey = (p: Progress) => `${p.kind}:${p.minute}:${p.told.events}:${p.told.kicks}:${p.attack}:${p.opening}`;

/** Halový zápas ve 2D: kulisa, plátno s hráči a nápisy přes obraz. Čas určuje `head`, sama hala jen kreslí. */
export function HallCourt({ matchId, venue, kits, broadcast, facts, head, idleClock, finale, trophy = false, mine = null, onProgress }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null), backdrop = useRef<HTMLDivElement>(null);
  const [cue, setCue] = useState<Cue | null>(null);
  const [shout, setShout] = useState<Shout | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const home = kits?.home.shirt ?? "#7C2F3B", away = kits?.away.shirt ?? "#2C3B54";
  const fans = useMemo(() => seatFans(venue, matchId, { home, away }), [venue, matchId, home, away]);
  const keepers = useMemo(() => (kits ? keeperShirts(kits) : { home: "#FACC15", away: "#22C55E" }), [kits]);
  const report = useRef(onProgress);
  useEffect(() => { report.current = onProgress; }, [onProgress]);

  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    let width = 0;
    const fit = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = el.clientWidth;
      el.width = Math.round(width * ratio);
      el.height = Math.round((width * VIEW.height * ratio) / VIEW.width);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    const gait = newGait(), motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, told = "", scorers: ReadonlySet<string> = new Set(), counted = -1;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const at = headAt(head.current), moment = momentAt(broadcast, at);
      if (!moment || width === 0) return;
      const { clip } = moment.segment, now = cueAt(moment), said = shoutAt(moment), news = toldAt(broadcast, facts, at);
      if (news.events !== counted) {
        counted = news.events;
        scorers = new Set(facts.events.slice(0, counted).flatMap((e) => (isGoal(e) && e.playerId ? [e.playerId] : [])));
      }
      const scale = el.width / VIEW.width;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, VIEW.width, VIEW.height);
      const shot = drawPicture(ctx, { clip, t: moment.t, now: performance.now() / 1000, venue, kits, keepers, fans, cue: now, shoutFrom: said?.from ?? null, shootout: moment.segment.kind === "shootout", scorers, trophy, mine, still: motion.matches, pixel: VIEW.width / width }, gait);
      if (backdrop.current) backdrop.current.style.transform = `translate(${50 - (shot.x / VIEW.width) * 100 * shot.zoom}%, ${50 - (shot.y / VIEW.height) * 100 * shot.zoom}%) scale(${shot.zoom})`;
      setCue(now);
      setShout(said);
      const next: Progress = { kind: moment.segment.kind, minute: moment.segment.minute, told: news, attack: attackAt(moment),
        opening: (moment.segment.kind === "break" || moment.segment.kind === "finale") && moment.segment.minute > 0 && at - moment.segment.from < OPENING };
      if (progressKey(next) !== told) {
        told = progressKey(next);
        setProgress(next);
        report.current(next);
      }
    };
    tick();
    // Pohyb dalších minut se dopočítá po jedné mezi snímky.
    let ahead = 0;
    const warming = window.setInterval(() => {
      const next = broadcast.segments[ahead++];
      if (next) prepare(next.clip);
      else window.clearInterval(warming);
    }, 120);
    return () => { cancelAnimationFrame(frame); window.clearInterval(warming); observer.disconnect(); };
  }, [broadcast, facts, head, venue, kits, keepers, fans, trophy, mine]);

  const waiting = !progress || progress.minute === 0;
  const event: HallEvent | null = cue?.event != null ? facts.events[cue.event] ?? null : null;
  const banner = cue ? bannerOf(cue, event) : null;
  const score = waiting ? "–:–" : progress.kind === "shootout" ? `${progress.told.pens.home}:${progress.told.pens.away}` : `${progress.told.score.home}:${progress.told.score.away}`;
  const clock = waiting ? idleClock : { minute: `${progress.minute}. min`, break: "Přestávka", shootout: "Penalty", finale: "Konec" }[progress.kind];
  const caption = waiting ? (kits ? null : "Do výkopu hrají děti") : progress.opening ? null : { minute: null, break: "Přestávka, hrají děti", shootout: null, finale }[progress.kind];

  return (
    <div className="px-1.5 py-1.5 sm:px-3 sm:py-3">
      <div className="relative mx-auto w-full overflow-hidden rounded-control select-none" style={{ aspectRatio: `${VIEW.width} / ${VIEW.height}`, maxWidth: "92dvh" }} role="img" aria-label="Přenos zápasu z haly">
        <div ref={backdrop} className="absolute inset-0 origin-top-left will-change-transform"><HallBackdrop venue={venue} score={score} clock={clock} /></div>
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 pointer-events-none font-heading" aria-hidden="true">
          {caption && <div className="absolute inset-x-0 top-[86%] text-center"><span className="inline-block max-w-[90%] rounded-full bg-black/70 px-3 py-1 text-sm sm:text-lg font-bold text-white">{caption}</span></div>}
          {kits && <><div className="absolute left-0 top-0 bottom-0 w-1.5" style={{ backgroundColor: home }} /><div className="absolute right-0 top-0 bottom-0 w-1.5" style={{ backgroundColor: away }} /></>}
          {banner && cue && (
            <div key={`${cue.kind}-${cue.event ?? cue.kick ?? ""}-${cue.at}`} className="absolute inset-0" style={LOOKS[banner.look].veil}>
              <div className={`absolute inset-x-0 flex flex-col items-center text-center ${banner.look === "goal" ? "top-[20%]" : "top-[30%]"}`} style={{ animation: "fadeIn 0.2s ease-out" }}>
                <span className={`font-[900] leading-none tracking-widest ${sizeOf(banner)} ${LOOKS[banner.look].text}`} style={{ textShadow: OUTLINE, animation: LOOKS[banner.look].pulse }}>{banner.title}</span>
                {banner.tag && <span className="mt-2 text-base sm:text-2xl font-bold text-white" style={{ textShadow: OUTLINE }}>{banner.tag}</span>}
              </div>
            </div>
          )}
          {progress?.opening && (
            <div key={progress.kind} className="absolute inset-0 flex items-center justify-center text-center" style={{ background: "rgba(0,0,0,0.5)" }}>
              <div style={{ textShadow: OUTLINE }}>
                <div className="font-[900] text-4xl sm:text-6xl text-white tracking-widest">{progress.kind === "break" ? "POLOČAS" : "KONEC"}</div>
                <div className="mt-2 font-[800] text-3xl sm:text-5xl text-white tabular-nums">{progress.told.score.home} : {progress.told.score.away}</div>
              </div>
            </div>
          )}
          {shout && (
            <div key={`${shout.from}-${shout.at}`} className={`absolute max-w-[40%] rounded-xl bg-white px-2.5 py-1.5 text-xs sm:text-base font-bold leading-tight text-ink shadow-md ${BUBBLES[shout.from]}`} style={{ animation: "slideIn 0.2s ease-out" }}>{shout.text}</div>
          )}
        </div>
      </div>
    </div>
  );
}
