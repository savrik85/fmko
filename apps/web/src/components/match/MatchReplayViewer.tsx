"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { apiFetch } from "@/lib/api";
import { Spinner, BadgePreview, JerseyPreview } from "@/components/ui";
import { PositionBadge } from "@/components/ui/position-badge";
import { bestTextOn } from "@/lib/team-color";
import type { BadgePattern } from "@/components/ui";

export interface MatchEvent {
  minute: number;
  type: string;
  playerId: number;
  playerName: string;
  teamId: number;
  description: string;
  detail?: string;
  source?: string;
}

export interface LineupPlayer {
  id: string;
  name: string;
  position: string;
  naturalPosition: string;
  rating: number;
  squadNumber?: number | null;
}

export interface LineupData {
  starters: LineupPlayer[];
  subs: LineupPlayer[];
  formation?: string;
  tactic?: string;
  captainId?: string | null;
}

export interface MatchData {
  id: string;
  home_team_id: string;
  away_team_id: string;
  home_score: number;
  away_score: number;
  round: number | null;
  roundName: string | null;
  isCup: boolean;
  events: MatchEvent[];
  commentary: string[];
  home_name: string;
  away_name: string;
  home_color: string;
  away_color: string;
  home_secondary: string;
  away_secondary: string;
  home_badge: string;
  away_badge: string;
  attendance: number | null;
  stadium_name: string | null;
  pitch_condition: number | null;
  weather: string | null;
  home_lineup_data: LineupData | null;
  away_lineup_data: LineupData | null;
}

const TACTIC_LABEL: Record<string, string> = {
  offensive: "Útočná",
  balanced: "Vyrovnaná",
  defensive: "Defenzivní",
  long_ball: "Nakopávané",
  possession: "Držení míče",
  pressing: "Vysoký presink",
};

export type Speed = "live" | "fast" | "instant";
const SPEED_MS: Record<Speed, number> = { live: 3500, fast: 600, instant: 0 };

function ini(n: string) {
  return n
    .split(" ")
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/* ── Zone from event: 0=home defense, 1=midfield, 2=home attack ── */
function getZone(event: MatchEvent | null): number {
  if (!event) return 1;
  const isHome = event.teamId === 1;
  switch (event.type) {
    case "goal":
    case "chance":
    case "penalty":
    case "corner":
    case "freekick":
      return isHome ? 2 : 0;
    case "foul":
    case "card":
    case "injury":
    case "substitution":
      return 1;
    case "special":
      if (event.detail === "possession") return isHome ? 2 : 0;
      return 1;
    default:
      return 1;
  }
}

/* ── Ball X position on pitch (0-100%) ── */
function getBallX(event: MatchEvent | null): number {
  if (!event) return 50;
  const isHome = event.teamId === 1;
  const jitter = (event.minute * 7 + (event.playerId || 1) * 3) % 15;
  switch (event.type) {
    case "goal":
      return isHome ? 88 + (jitter % 5) : 7 + (jitter % 5);
    case "chance":
      return isHome ? 72 + jitter : 13 + jitter;
    case "penalty":
      return isHome ? 84 : 11;
    case "corner":
      return isHome ? 96 : 3;
    case "freekick":
      return isHome ? 74 + (jitter % 8) : 18 + (jitter % 8);
    case "foul":
    case "card":
      return isHome ? 55 + jitter : 30 + jitter;
    case "special":
      if (event.detail === "possession") return isHome ? 62 + jitter : 23 + jitter;
      return 42 + jitter;
    default:
      return 45 + (jitter % 10);
  }
}

/* ── Stat Bar ── */
function StatBar({
  label,
  home,
  away,
  hc,
  ac,
}: {
  label: string;
  home: number;
  away: number;
  hc: string;
  ac: string;
}) {
  const total = home + away || 1;
  return (
    <div className="flex items-center gap-2">
      <span
        className="w-8 text-right font-heading font-bold text-sm sm:text-base tabular-nums"
        style={{ color: `color-mix(in srgb, ${hc} 50%, white)` }}
      >
        {home}
      </span>
      <div className="flex-1 flex h-2 sm:h-2.5 rounded-full overflow-hidden bg-white/10">
        <div
          className="h-full transition-all duration-700 rounded-l-full"
          style={{
            width: `${(home / total) * 100}%`,
            backgroundColor: `color-mix(in srgb, ${hc} 60%, white)`,
          }}
        />
        <div className="flex-1" />
        <div
          className="h-full transition-all duration-700 rounded-r-full"
          style={{
            width: `${(away / total) * 100}%`,
            backgroundColor: `color-mix(in srgb, ${ac} 60%, white)`,
          }}
        />
      </div>
      <span
        className="w-8 text-left font-heading font-bold text-sm sm:text-base tabular-nums"
        style={{ color: `color-mix(in srgb, ${ac} 50%, white)` }}
      >
        {away}
      </span>
      <span className="w-16 text-white/50 text-xs sm:text-base font-heading font-bold uppercase">
        {label}
      </span>
    </div>
  );
}

export interface MatchReplayViewerProps {
  matchId: string;
  initialMatchData?: MatchData | null;
  teamId?: string | null;
  onFinish?: () => void;
  onClose?: () => void;
  onContinue?: () => void;
  showContinueButton?: boolean;
  continueButtonLabel?: string;
  showCloseButton?: boolean;
  className?: string;
}

export function MatchReplayViewer({
  matchId,
  initialMatchData = null,
  teamId = null,
  onFinish,
  onClose,
  onContinue,
  showContinueButton = false,
  continueButtonLabel = "Pokračovat na přehled",
  showCloseButton = false,
  className = "",
}: MatchReplayViewerProps) {
  const [match, setMatch] = useState<MatchData | null>(initialMatchData);
  const [loading, setLoading] = useState(!initialMatchData);
  const [idx, setIdx] = useState(0);
  const [speed, setSpeed] = useState<Speed>("live");
  const [hg, setHg] = useState(0);
  const [ag, setAg] = useState(0);
  const [finished, setFinished] = useState(false);
  const [htPause, setHtPause] = useState(false);
  const [htDone, setHtDone] = useState(false);
  const [kickoff, setKickoff] = useState<"1st" | "2nd" | null>(null);
  const [flash, setFlash] = useState<
    "goal" | "card" | "chance" | "attacking" | "injury" | "penalty" | null
  >(null);
  const [flashEvent, setFlashEvent] = useState<MatchEvent | null>(null);
  const animating = useRef(false);
  const [tick, setTick] = useState(0);
  const prevBallX = useRef(50);
  const isMounted = useRef(true);

  const [stadiumInfo, setStadiumInfo] = useState<{
    name: string;
    pitchCondition: number;
  } | null>(null);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  // Hydration & Match Fetching
  useEffect(() => {
    if (!matchId) return;

    let cancelled = false;
    setLoading(true);
    setIdx(0);
    setHg(0);
    setAg(0);
    setFinished(false);
    setHtPause(false);
    setHtDone(false);
    setKickoff(null);
    setFlash(null);
    setFlashEvent(null);
    animating.current = false;

    const hydrate = (r: Record<string, unknown>) => {
      if (cancelled) return;
      let ev =
        typeof r.events === "string" ? JSON.parse(r.events as string) : (r.events ?? []);
      let co =
        typeof r.commentary === "string"
          ? JSON.parse(r.commentary as string)
          : (r.commentary ?? []);

      const homeScore = Number(r.home_score) || 0;
      const awayScore = Number(r.away_score) || 0;
      const homeName = (r.home_name as string) ?? "Domácí";
      const awayName = (r.away_name as string) ?? "Hosté";

      // Defensive fallback if match events array is empty: synthesize realistic event sequence
      if (!Array.isArray(ev) || ev.length === 0) {
        ev = [
          {
            minute: 1,
            type: "special",
            playerId: 1,
            playerName: homeName,
            teamId: 1,
            description: `Rozhodčí zahajuje zápas mezi ${homeName} a ${awayName}.`,
            detail: "kickoff",
          },
        ];
        co = [`1' — Rozhodčí foukl do píšťalky a zápas byl zahájen!`];

        for (let g = 0; g < homeScore; g++) {
          const m = Math.min(88, 14 + g * 26);
          ev.push({
            minute: m,
            type: "goal",
            playerId: 10 + g,
            playerName: `${homeName} hráč`,
            teamId: 1,
            description: `GÓÓÓL! ${homeName} rozvlnili síť!`,
          });
          co.push(`${m}', GÓÓÓL! Domácí ${homeName} se ujímají slova!`);
        }
        for (let g = 0; g < awayScore; g++) {
          const m = Math.min(89, 21 + g * 27);
          ev.push({
            minute: m,
            type: "goal",
            playerId: 20 + g,
            playerName: `${awayName} hráč`,
            teamId: 2,
            description: `GÓÓÓL! ${awayName} skórují!`,
          });
          co.push(`${m}', GÓÓÓL! Hostující ${awayName} překonávají brankáře!`);
        }
        ev.push({
          minute: 45,
          type: "special",
          playerId: 0,
          playerName: "",
          teamId: 1,
          description: "Konec prvního poločasu.",
          detail: "Poločas",
        });
        co.push("45', Konec prvního poločasu.");

        ev.sort((a: MatchEvent, b: MatchEvent) => a.minute - b.minute);
      }

      setMatch({
        id: r.id as string,
        home_team_id: r.home_team_id as string,
        away_team_id: r.away_team_id as string,
        home_score: homeScore,
        away_score: awayScore,
        round: (r.round as number) ?? null,
        roundName: (r.roundName as string) ?? null,
        isCup: r.isCup === true,
        events: ev,
        commentary: co,
        home_name: homeName,
        away_name: awayName,
        home_color: (r.home_color as string) ?? (r.home_primary as string) ?? "#2D5F2D",
        away_color: (r.away_color as string) ?? (r.away_primary as string) ?? "#D94032",
        home_secondary: (r.home_secondary as string) ?? "#FFF",
        away_secondary: (r.away_secondary as string) ?? "#FFF",
        home_badge: (r.home_badge as string) ?? "shield",
        away_badge: (r.away_badge as string) ?? "shield",
        attendance: (r.attendance as number) ?? null,
        stadium_name: (r.stadium_name as string) ?? null,
        pitch_condition: (r.pitch_condition as number) ?? null,
        weather: (r.weather as string) ?? null,
        home_lineup_data:
          r.home_lineup_data && (r.home_lineup_data as LineupData).starters
            ? (r.home_lineup_data as LineupData)
            : null,
        away_lineup_data:
          r.away_lineup_data && (r.away_lineup_data as LineupData).starters
            ? (r.away_lineup_data as LineupData)
            : null,
      });
      setLoading(false);

      const homeId = (r.home_team_id as string) ?? null;
      if (!homeId) return;
      apiFetch<Record<string, unknown>>(`/api/teams/${homeId}`)
        .then((team) => {
          if (cancelled) return;
          setStadiumInfo({
            name: (team.stadium_name as string) ?? (team.name as string) + " stadion",
            pitchCondition: (r.pitch_condition as number) ?? 50,
          });
        })
        .catch((e) => console.warn("stadion domácích pro záznam zápasu:", e));
    };

    apiFetch<Record<string, unknown>>(`/api/matches/${matchId}`)
      .then(hydrate)
      .catch(() =>
        apiFetch<Record<string, unknown>>(`/api/cup-matches/${matchId}`)
          .catch(() => apiFetch<Record<string, unknown>>(`/api/tournament-matches/${matchId}`))
          .then(hydrate)
          .catch((e) => {
            if (cancelled) return;
            console.error("Failed to load match replay:", e);
            setLoading(false);
          }),
      );

    return () => {
      cancelled = true;
    };
  }, [matchId]);

  const markSeen = useCallback(() => {
    if (teamId && matchId) {
      apiFetch(`/api/matches/${matchId}/mark-seen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId }),
      }).catch((e) => console.error("Failed to mark seen:", e));
    }
    if (onFinish) onFinish();
  }, [matchId, teamId, onFinish]);

  const restartMatch = () => {
    setIdx(0);
    setHg(0);
    setAg(0);
    setFinished(false);
    setHtPause(false);
    setHtDone(false);
    setFlash(null);
    setFlashEvent(null);
    animating.current = false;
    setKickoff("1st");
    setTick((t) => t + 1);
  };

  const vis = match ? match.events.slice(0, idx) : [];
  const st = {
    hs: vis.filter((e) => e.teamId === 1 && (e.type === "goal" || e.type === "chance")).length,
    as: vis.filter((e) => e.teamId === 2 && (e.type === "goal" || e.type === "chance")).length,
    hf: vis.filter((e) => e.teamId === 1 && e.type === "foul").length,
    af: vis.filter((e) => e.teamId === 2 && e.type === "foul").length,
    hc: vis.filter((e) => e.teamId === 1 && e.type === "card").length,
    ac: vis.filter((e) => e.teamId === 2 && e.type === "card").length,
  };

  const cur = idx > 0 && match ? match.events[idx - 1] : null;
  const curText =
    cur && match
      ? (match.commentary[idx - 1] ?? cur.description).replace(/^\d+'\s*—\s*/, "")
      : "";
  const curMin = cur?.minute ?? 0;

  function getBallPos_X(event: MatchEvent | null): number {
    const x = getBallX(event);
    return Math.max(5, Math.min(95, x));
  }

  const ballX = getBallPos_X(cur);
  const zone = getZone(cur);

  useEffect(() => {
    if (cur) {
      const t = setTimeout(() => {
        if (!isMounted.current) return;
        prevBallX.current = ballX;
      }, 500);
      return () => clearTimeout(t);
    }
  }, [idx, cur, ballX]);

  // Show kickoff when match loads
  useEffect(() => {
    if (!match) return;
    setKickoff("1st");
    animating.current = true;
    const t = setTimeout(() => {
      if (!isMounted.current) return;
      setKickoff(null);
      animating.current = false;
      setTick((prev) => prev + 1);
    }, 2800);
    return () => clearTimeout(t);
  }, [match]);

  // Kickoff 2nd half
  useEffect(() => {
    if (kickoff !== "2nd") return;
    animating.current = true;
    const t = setTimeout(() => {
      if (!isMounted.current) return;
      setKickoff(null);
      animating.current = false;
      setTick((prev) => prev + 1);
    }, 2200);
    return () => clearTimeout(t);
  }, [kickoff]);

  // Auto-advance
  useEffect(() => {
    if (!match || finished || htPause || animating.current) return;
    if (idx >= match.events.length) {
      setFinished(true);
      setHg(match.home_score);
      setAg(match.away_score);
      markSeen();
      return;
    }

    if (speed === "instant") {
      let h = 0,
        a = 0;
      for (const e of match.events) {
        if (e.type === "goal") {
          if (e.teamId === 1) h++;
          else a++;
        }
      }
      setHg(h);
      setAg(a);
      setIdx(match.events.length);
      setFinished(true);
      setKickoff(null);
      markSeen();
      return;
    }

    const next = match.events[idx];
    if (next.type === "special" && next.description?.includes("Poločas")) {
      setIdx((i) => i + 1);
      return;
    }

    const prev = idx > 0 ? match.events[idx - 1]?.minute ?? 0 : 0;
    if (!htDone && !htPause && prev <= 45 && next.minute > 45) {
      setHtPause(true);
      return;
    }

    // Penalty suspense
    if (next.type === "penalty") {
      animating.current = true;
      setFlashEvent(next);
      setFlash("penalty");
      setIdx((i) => i + 1);
      const dur = speed === "fast" ? 3500 : 6000;
      setTimeout(() => {
        if (!isMounted.current) return;
        setFlash(null);
        setFlashEvent(null);
        animating.current = false;
        setTick((t) => t + 1);
      }, dur);
      return;
    }

    // Chances & goals: show attacking phase first for drama
    const isPenaltyOutcome =
      next.type === "chance" &&
      (next.detail === "penalty_missed" || next.detail === "penalty_saved");
    const isShot = (next.type === "goal" || next.type === "chance") && !isPenaltyOutcome;
    const isDramatic = next.type === "card" || next.type === "injury" || isPenaltyOutcome;

    if (isShot || isDramatic) {
      animating.current = true;

      if (isShot) {
        setFlash("attacking");
        setFlashEvent(next);
        const atkDur = speed === "fast" ? 1600 : 3000;
        setTimeout(() => {
          if (!isMounted.current) return;
          if (next.type === "goal") {
            if (next.teamId === 1) setHg((s) => s + 1);
            else setAg((s) => s + 1);
            setFlash("goal");
            setIdx((i) => i + 1);
            setTimeout(() => {
              if (!isMounted.current) return;
              setFlash(null);
              setFlashEvent(null);
              animating.current = false;
              setTick((t) => t + 1);
            }, speed === "fast" ? 3000 : 5000);
          } else {
            setFlash("chance");
            setIdx((i) => i + 1);
            setTimeout(() => {
              if (!isMounted.current) return;
              setFlash(null);
              setFlashEvent(null);
              animating.current = false;
              setTick((t) => t + 1);
            }, speed === "fast" ? 1800 : 2600);
          }
        }, atkDur);
      } else {
        setFlashEvent(next);
        setFlash(next.type === "card" ? "card" : isPenaltyOutcome ? "chance" : "injury");
        setIdx((i) => i + 1);
        const dur = speed === "fast" ? 2000 : 3200;
        setTimeout(() => {
          if (!isMounted.current) return;
          setFlash(null);
          setFlashEvent(null);
          animating.current = false;
          setTick((t) => t + 1);
        }, dur);
      }
      return;
    }

    const t = setTimeout(() => {
      if (!isMounted.current) return;
      setIdx((i) => i + 1);
    }, SPEED_MS[speed]);
    return () => clearTimeout(t);
  }, [match, idx, speed, finished, htPause, htDone, tick, markSeen]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[40vh] py-12 gap-3 text-white">
        <Spinner />
        <span className="text-xs font-heading font-bold opacity-75 uppercase tracking-wider">
          Načítám záznam zápasu...
        </span>
      </div>
    );
  }

  if (!match) {
    return (
      <div className="text-center py-16 px-4 text-white">
        <p className="text-muted text-base sm:text-lg mb-4">Zápas nemá záznam průběhu.</p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 font-heading font-bold text-sm"
          >
            Zavřít
          </button>
        )}
      </div>
    );
  }

  const hc = match.home_color;
  const ac = match.away_color;
  const activeTeamColor = cur ? (cur.teamId === 1 ? hc : ac) : "#666";

  return (
    <div className={`space-y-2 text-white ${className}`}>
      {/* ═══ SCOREBOARD ═══ */}
      <div className="rounded-t-2xl overflow-hidden shadow-xl" style={{ background: "#0a0a0a" }}>
        <div className="flex items-center justify-between px-3 sm:px-5 py-3 relative">
          {/* Close button if modal */}
          {showCloseButton && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="absolute right-3 top-3 p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white/80 transition-colors z-20"
              aria-label="Zavřít záznam"
            >
              ✕
            </button>
          )}

          {/* Home team */}
          <div className="flex flex-col sm:flex-row items-center sm:gap-2 gap-1.5 flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <BadgePreview
                primary={hc}
                secondary={match.home_secondary}
                pattern={match.home_badge as BadgePattern}
                initials={ini(match.home_name)}
                size={34}
              />
              <JerseyPreview primary={hc} secondary={match.home_secondary} size={26} />
            </div>
            <span className="font-heading font-bold text-white text-xs sm:text-base text-center sm:text-left break-words leading-tight">
              {match.home_name}
            </span>
          </div>

          {/* Center Score */}
          <div className="text-center shrink-0 px-2 sm:px-6">
            <div
              className="font-heading font-[900] text-4xl sm:text-5xl md:text-6xl tabular-nums leading-none"
              style={{ textShadow: "0 0 14px rgba(255,255,255,0.35)" }}
            >
              <span style={{ color: `color-mix(in srgb, ${hc} 65%, white)` }}>{hg}</span>
              <span className="text-white/25 mx-2">:</span>
              <span style={{ color: `color-mix(in srgb, ${ac} 65%, white)` }}>{ag}</span>
            </div>
            <div className="flex items-center justify-center gap-1.5 mt-1">
              {!finished && !htPause && (
                <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
              )}
              <span className="text-white/70 text-xs sm:text-sm font-heading font-bold">
                {finished ? "Konec" : htPause ? "Poločas" : `${curMin}'`}
              </span>
              {match.round ? (
                <span className="text-white/35 text-xs sm:text-sm font-heading">
                  · {match.round}. kolo
                </span>
              ) : match.roundName ? (
                <span className="text-white/35 text-xs sm:text-sm font-heading">
                  · 🏆 {match.roundName}
                </span>
              ) : null}
            </div>
          </div>

          {/* Away team */}
          <div className="flex flex-col sm:flex-row items-center sm:gap-2 gap-1.5 flex-1 min-w-0 sm:justify-end">
            <div className="flex items-center gap-2 sm:order-last">
              <JerseyPreview primary={ac} secondary={match.away_secondary} size={26} />
              <BadgePreview
                primary={ac}
                secondary={match.away_secondary}
                pattern={match.away_badge as BadgePattern}
                initials={ini(match.away_name)}
                size={34}
              />
            </div>
            <span className="font-heading font-bold text-white text-xs sm:text-base text-center sm:text-right break-words leading-tight">
              {match.away_name}
            </span>
          </div>
        </div>

        {/* Match info strip */}
        <div
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 py-1.5 text-white/70 text-[11px] sm:text-xs font-heading"
          style={{ background: "#060d06" }}
        >
          {(match.stadium_name || stadiumInfo?.name) && (
            <span>🏟️ {match.stadium_name || stadiumInfo?.name}</span>
          )}
          {match.attendance != null && <span>👥 {match.attendance} diváků</span>}
          {(match.pitch_condition ?? stadiumInfo?.pitchCondition) != null && (
            <span>
              🌱 Hřiště:{" "}
              {(match.pitch_condition ?? stadiumInfo?.pitchCondition ?? 50) >= 70
                ? "výborné"
                : (match.pitch_condition ?? stadiumInfo?.pitchCondition ?? 50) >= 40
                ? "průměrné"
                : "špatné"}
            </span>
          )}
          {match.weather && (
            <span>
              {match.weather === "sunny"
                ? "☀️ Slunečno"
                : match.weather === "cloudy"
                ? "☁️ Zataženo"
                : match.weather === "rain"
                ? "🌧️ Déšť"
                : match.weather === "wind"
                ? "💨 Vítr"
                : "❄️ Sníh"}
            </span>
          )}
        </div>

        {/* Progress bar */}
        {!finished && (
          <div className="h-[2px] bg-white/10">
            <div
              className="h-full transition-all duration-700"
              style={{
                width: `${Math.min(100, (curMin / 90) * 100)}%`,
                background: `linear-gradient(90deg, ${hc}, ${ac})`,
              }}
            />
          </div>
        )}
      </div>

      {/* ═══ PITCH VISUALIZATION (in-game engine) ═══ */}
      <div
        className="rounded-b-2xl overflow-hidden relative border border-white/10 shadow-2xl"
        style={{ background: "#152415" }}
      >
        <div className="relative mx-2 sm:mx-3 my-2 sm:my-3" style={{ aspectRatio: "2.2/1" }}>
          <svg viewBox="0 0 100 45" className="absolute inset-0 w-full h-full select-none">
            {/* Pitch background tinted by pitch condition */}
            <rect
              width="100"
              height="45"
              rx="1.5"
              fill={
                match.pitch_condition != null
                  ? match.pitch_condition >= 70
                    ? "#2d7a2d"
                    : match.pitch_condition >= 40
                    ? "#5a7a30"
                    : "#7a6a2a"
                  : "#2d7a2d"
              }
            />

            {/* Pitch wear patches */}
            {match.pitch_condition != null && match.pitch_condition < 80 && (
              <g>
                {Array.from(
                  { length: Math.round((100 - (match.pitch_condition ?? 70)) / 5) },
                  (_, i) => {
                    const x = 8 + ((i * 37 + 13) % 84);
                    const y = 5 + ((i * 23 + 7) % 35);
                    const w = 3 + (i % 4) * 2;
                    const h = 2 + (i % 3) * 1.5;
                    const isDry = match.pitch_condition! < 40;
                    return (
                      <ellipse
                        key={i}
                        cx={x}
                        cy={y}
                        rx={w}
                        ry={h}
                        fill={isDry ? "#8b7b3a" : "#4a6a25"}
                        opacity={isDry ? 0.4 : 0.25}
                      />
                    );
                  },
                )}
              </g>
            )}

            {/* Field lines */}
            <g stroke="#fff" strokeWidth="0.32" fill="none" opacity="0.45">
              <rect x="2" y="2" width="96" height="41" rx="0.5" />
              <line x1="50" y1="2" x2="50" y2="43" />
              <circle cx="50" cy="22.5" r="8" />
              <rect x="2" y="10" width="14" height="25" />
              <rect x="84" y="10" width="14" height="25" />
              <rect x="2" y="15" width="5" height="15" />
              <rect x="93" y="15" width="5" height="15" />
            </g>

            {/* Active zone highlight */}
            {!finished && (
              <rect
                x={
                  flash === "attacking" && flashEvent
                    ? flashEvent.teamId === 1
                      ? 66
                      : 2
                    : zone === 0
                    ? 2
                    : zone === 1
                    ? 34
                    : 66
                }
                y="2"
                width="32"
                height="41"
                rx="0.5"
                fill="#ffffff"
                opacity={flash === "attacking" ? "0.09" : "0.035"}
                style={{ transition: "x 0.4s ease-out, fill 0.3s, opacity 0.3s" }}
              />
            )}

            {/* Attacking danger pulse */}
            {flash === "attacking" && flashEvent && (
              <rect
                x={flashEvent.teamId === 1 ? 82 : 2}
                y="8"
                width="16"
                height="29"
                rx="0.5"
                fill={activeTeamColor}
                opacity="0.18"
              >
                <animate
                  attributeName="opacity"
                  values="0.05;0.28;0.05"
                  dur="0.5s"
                  repeatCount="indefinite"
                />
              </rect>
            )}

            {/* Shot trajectory line */}
            {(flash === "chance" || flash === "goal") && flashEvent && (
              <line
                x1={getBallX(flashEvent)}
                y1={12 + (flashEvent.minute % 20)}
                x2={flashEvent.teamId === 1 ? 98 : 2}
                y2="22.5"
                stroke={flash === "goal" ? "#4ade80" : "#fff"}
                strokeWidth={flash === "goal" ? "0.6" : "0.3"}
                opacity={flash === "goal" ? "0.85" : "0.4"}
                strokeDasharray={flash === "goal" ? "0" : "1 1"}
              >
                <animate attributeName="opacity" values="0.85;0" dur="1s" fill="freeze" />
              </line>
            )}

            {/* GOAL Celebration */}
            {flash === "goal" && (
              <g>
                <rect width="100" height="45" rx="1.5" fill="#4ade80" opacity="0.18">
                  <animate
                    attributeName="opacity"
                    values="0.35;0.05;0.25;0.05;0.18;0"
                    dur="3s"
                    fill="freeze"
                  />
                </rect>
                {cur && (
                  <circle
                    cx={flashEvent?.teamId === 1 ? 95 : 5}
                    cy="22.5"
                    r="5"
                    fill="#4ade80"
                    opacity="0.6"
                  >
                    <animate attributeName="r" values="3;16;3" dur="0.6s" repeatCount="3" />
                    <animate attributeName="opacity" values="0.8;0.1;0.8" dur="0.6s" repeatCount="3" />
                  </circle>
                )}
                <text
                  x="50"
                  y="25"
                  textAnchor="middle"
                  fill="#4ade80"
                  fontSize="12"
                  fontWeight="900"
                  fontFamily="var(--font-heading)"
                  opacity="0.9"
                  letterSpacing="3"
                >
                  GÓÓÓL!
                  <animate
                    attributeName="opacity"
                    values="1;0.4;1;0.4;1;0"
                    dur="3.5s"
                    fill="freeze"
                  />
                  <animate
                    attributeName="fontSize"
                    values="10;14;10"
                    dur="0.8s"
                    repeatCount="2"
                  />
                </text>
              </g>
            )}

            {/* PENALTY Suspense */}
            {flash === "penalty" && (
              <g>
                <rect width="100" height="45" rx="1.5" fill="#000" opacity="0.5">
                  <animate attributeName="opacity" values="0;0.5" dur="0.5s" fill="freeze" />
                </rect>
                <circle
                  cx={flashEvent?.teamId === 1 ? 88 : 12}
                  cy="22.5"
                  r="0.6"
                  fill="#fff"
                  opacity="0.8"
                />
                <circle
                  cx={flashEvent?.teamId === 1 ? 88 : 12}
                  cy="22.5"
                  r="1.4"
                  fill="#fff"
                >
                  <animate
                    attributeName="r"
                    values="1.4;1.9;1.4"
                    dur="1.2s"
                    repeatCount="indefinite"
                  />
                </circle>
                <circle
                  cx={flashEvent?.teamId === 1 ? 88 : 12}
                  cy="22.5"
                  r="4"
                  fill="none"
                  stroke="#F5C542"
                  strokeWidth="0.4"
                  opacity="0.6"
                >
                  <animate
                    attributeName="r"
                    values="3;9;3"
                    dur="1.6s"
                    repeatCount="indefinite"
                  />
                  <animate
                    attributeName="opacity"
                    values="0.7;0;0.7"
                    dur="1.6s"
                    repeatCount="indefinite"
                  />
                </circle>
                <text
                  x="50"
                  y="21"
                  textAnchor="middle"
                  fill="#F5C542"
                  fontSize="11"
                  fontWeight="900"
                  fontFamily="var(--font-heading)"
                  letterSpacing="4"
                >
                  PENALTA!
                  <animate
                    attributeName="opacity"
                    values="1;0.2;1"
                    dur="0.7s"
                    repeatCount="indefinite"
                  />
                </text>
                <text
                  x="50"
                  y="28"
                  textAnchor="middle"
                  fill="#fff"
                  fontSize="3.4"
                  fontFamily="var(--font-heading)"
                  opacity="0.8"
                >
                  {flashEvent?.playerName ?? ""} si staví míč na puntík
                </text>
              </g>
            )}

            {/* Card marker */}
            {flash === "card" && cur && (
              <g>
                <rect
                  x={ballX - 1.5}
                  y="16"
                  width="3"
                  height="4.5"
                  rx="0.3"
                  fill={flashEvent?.detail === "red" ? "#D94032" : "#F5C542"}
                  opacity="0.9"
                >
                  <animate attributeName="opacity" values="1;0.4;1" dur="0.5s" repeatCount="3" />
                </rect>
                <circle
                  cx={ballX}
                  cy="22.5"
                  r="5"
                  fill={flashEvent?.detail === "red" ? "#D94032" : "#F5C542"}
                  opacity="0.15"
                >
                  <animate attributeName="r" values="3;8;3" dur="0.8s" repeatCount="2" />
                </circle>
              </g>
            )}

            {/* Injury marker */}
            {cur && cur.type === "injury" && !flash && (
              <g opacity="0.7">
                <line
                  x1={ballX - 2}
                  y1="22.5"
                  x2={ballX + 2}
                  y2="22.5"
                  stroke="#D94032"
                  strokeWidth="1"
                />
                <line
                  x1={ballX}
                  y1="20.5"
                  x2={ballX}
                  y2="24.5"
                  stroke="#D94032"
                  strokeWidth="1"
                />
                <animate attributeName="opacity" values="0.8;0.3;0.8" dur="1s" repeatCount="3" />
              </g>
            )}

            {/* Ball indicator */}
            {!finished && (
              <g>
                <circle
                  cx={
                    flash === "attacking" && flashEvent
                      ? flashEvent.teamId === 1
                        ? 90
                        : 10
                      : ballX
                  }
                  cy={
                    flash === "attacking"
                      ? 22.5
                      : 10 + ((curMin * 7 + (cur?.playerId ?? 0) * 3) % 25)
                  }
                  r="1.2"
                  fill="#fff"
                  opacity="0.9"
                  style={{
                    transition:
                      flash === "attacking"
                        ? "cx 0.4s ease-in, cy 0.4s ease-in"
                        : "cx 0.8s ease-out, cy 0.8s ease-out",
                  }}
                >
                  <animate attributeName="r" values="1;1.5;1" dur="1.5s" repeatCount="indefinite" />
                </circle>
                {/* Glow */}
                <circle
                  cx={
                    flash === "attacking" && flashEvent
                      ? flashEvent.teamId === 1
                        ? 90
                        : 10
                      : ballX
                  }
                  cy={
                    flash === "attacking"
                      ? 22.5
                      : 10 + ((curMin * 7 + (cur?.playerId ?? 0) * 3) % 25)
                  }
                  r={flash === "attacking" ? 5 : 3}
                  fill={flash === "attacking" ? "#f97316" : "#fff"}
                  opacity={flash === "attacking" ? 0.4 : 0.15}
                  style={{
                    transition:
                      flash === "attacking"
                        ? "cx 0.4s ease-in, cy 0.4s ease-in"
                        : "cx 0.8s ease-out, cy 0.8s ease-out",
                  }}
                >
                  <animate attributeName="r" values="2;4;2" dur="1.5s" repeatCount="indefinite" />
                </circle>
              </g>
            )}
          </svg>

          {/* Team color side bars */}
          <div className="absolute left-0 top-0 bottom-0 w-2 rounded-l" style={{ backgroundColor: hc }} />
          <div className="absolute right-0 top-0 bottom-0 w-2 rounded-r" style={{ backgroundColor: ac }} />

          {/* GOAL text overlay */}
          {flash === "goal" && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl overflow-hidden"
              style={{ animation: "goalFlashBg 5s ease-out forwards" }}
            >
              <div
                className="font-heading font-[900] text-5xl sm:text-7xl md:text-8xl text-white tracking-widest drop-shadow-[0_0_40px_rgba(74,222,128,0.9)]"
                style={{ animation: "goalTextPulse 0.7s ease-in-out 5" }}
              >
                GÓÓÓL!
              </div>
            </div>
          )}

          {/* CHANCE miss overlay */}
          {flash === "chance" && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl"
              style={{ background: "rgba(220, 40, 40, 0.12)" }}
            >
              <div
                className="font-heading font-[900] text-4xl sm:text-6xl text-white tracking-widest drop-shadow-[0_0_20px_rgba(220,40,40,0.6)]"
                style={{ animation: "fadeIn 0.2s ease-out" }}
              >
                BEZ GÓLU!
              </div>
            </div>
          )}

          {/* CARD overlay */}
          {flash === "card" && flashEvent && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl"
              style={{
                background:
                  flashEvent.detail === "red"
                    ? "rgba(220, 40, 40, 0.18)"
                    : "rgba(245, 197, 66, 0.18)",
              }}
            >
              <div className="text-center px-4">
                <div
                  className="font-heading font-[900] text-4xl sm:text-6xl tracking-widest drop-shadow-lg"
                  style={{
                    color: flashEvent.detail === "red" ? "#ff4444" : "#F5C542",
                    animation: "goalTextPulse 0.5s ease-in-out 2",
                  }}
                >
                  {flashEvent.detail === "red" ? "ČERVENÁ!" : "ŽLUTÁ!"}
                </div>
                <div className="font-heading font-bold text-white/90 text-lg sm:text-xl mt-1">
                  {flashEvent.playerName}
                </div>
              </div>
            </div>
          )}

          {/* INJURY overlay */}
          {flash === "injury" && flashEvent && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl"
              style={{ background: "rgba(220, 80, 40, 0.15)" }}
            >
              <div className="text-center px-4">
                <div
                  className="font-heading font-[900] text-3xl sm:text-5xl text-red-400 tracking-widest drop-shadow-lg"
                  style={{ animation: "fadeIn 0.3s ease-out" }}
                >
                  ZRANĚNÍ!
                </div>
                <div className="font-heading font-bold text-white/90 text-lg sm:text-xl mt-1">
                  {flashEvent.playerName}
                </div>
              </div>
            </div>
          )}

          {/* KICKOFF overlay */}
          {kickoff && !htPause && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl"
              style={{ background: "rgba(0,0,0,0.5)" }}
            >
              <div
                className="text-center px-4"
                style={{ animation: "kickoffAnim 2.5s ease-out forwards" }}
              >
                <div className="font-heading font-[900] text-4xl sm:text-7xl text-white tracking-[0.2em] drop-shadow-[0_0_30px_rgba(255,255,255,0.4)]">
                  VÝKOP
                </div>
                {kickoff === "2nd" && (
                  <div className="font-heading font-bold text-white/70 text-lg sm:text-xl mt-2">
                    2. poločas
                  </div>
                )}
              </div>
            </div>
          )}

          {/* HALFTIME overlay */}
          {htPause && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl"
              style={{ background: "rgba(0,0,0,0.45)" }}
            >
              <div className="text-center px-4">
                <div className="font-heading font-[900] text-4xl sm:text-7xl text-white tracking-widest drop-shadow-[0_0_20px_rgba(255,255,255,0.3)]">
                  POLOČAS
                </div>
                <div className="font-heading font-[900] text-3xl sm:text-5xl text-white/90 mt-2 tabular-nums">
                  {hg} : {ag}
                </div>
              </div>
            </div>
          )}

          {/* FULLTIME overlay */}
          {finished && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl"
              style={{ background: "rgba(0,0,0,0.55)" }}
            >
              <div className="text-center px-4">
                <div className="font-heading font-[900] text-4xl sm:text-6xl text-white tracking-widest drop-shadow-[0_0_20px_rgba(255,255,255,0.3)]">
                  KONEC
                </div>
                <div className="font-heading font-[900] text-4xl sm:text-6xl text-white mt-2 tabular-nums">
                  {match.home_score} : {match.away_score}
                </div>
              </div>
            </div>
          )}

          {/* ATTACKING overlay */}
          {flash === "attacking" && flashEvent && (
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none z-10 rounded-xl"
              style={{ animation: "attackPulse 0.5s ease-in-out infinite" }}
            >
              <div
                className="font-heading font-[900] text-4xl sm:text-7xl text-orange-400 tracking-widest drop-shadow-[0_0_30px_rgba(249,115,22,0.6)]"
                style={{ animation: "goalTextPulse 0.6s ease-in-out infinite" }}
              >
                ŠANCE!
              </div>
            </div>
          )}
        </div>

        {/* Team labels under pitch */}
        <div className="flex justify-between px-4 pt-2">
          <div className="flex items-center gap-2">
            <div className="w-3 h-3 rounded-tight" style={{ backgroundColor: hc }} />
            <span className="font-heading font-bold text-white text-xs sm:text-sm">
              {match.home_name}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-heading font-bold text-white text-xs sm:text-sm">
              {match.away_name}
            </span>
            <div className="w-3 h-3 rounded-tight" style={{ backgroundColor: ac }} />
          </div>
        </div>

        {/* Live stats */}
        <div className="px-4 pb-3 space-y-1 mt-1">
          <StatBar label="Střely" home={st.hs} away={st.as} hc={hc} ac={ac} />
          <StatBar label="Fauly" home={st.hf} away={st.af} hc={hc} ac={ac} />
          {(st.hc > 0 || st.ac > 0) && (
            <StatBar label="Karty" home={st.hc} away={st.ac} hc={hc} ac={ac} />
          )}
        </div>
      </div>

      {/* ═══ CONTROLS ═══ */}
      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 py-2">
        {!finished &&
          !htPause &&
          (["live", "fast", "instant"] as Speed[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSpeed(s)}
              className={`px-4 sm:px-6 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-heading font-bold uppercase tracking-wide transition-all shadow-md active:scale-95 ${
                speed === s
                  ? "text-white shadow-lg ring-2 ring-white/30"
                  : "bg-white/10 hover:bg-white/20 text-white/80 hover:text-white"
              }`}
              style={speed === s ? { backgroundColor: hc } : undefined}
            >
              {s === "live"
                ? "▶ Živě"
                : s === "fast"
                ? "▶▶ Rychle"
                : "▶▶▶ Konec"}
            </button>
          ))}

        {htPause && (
          <button
            type="button"
            onClick={() => {
              setHtPause(false);
              setHtDone(true);
              setKickoff("2nd");
            }}
            className={`px-6 sm:px-8 py-2.5 sm:py-3 rounded-xl text-sm sm:text-base font-heading font-bold uppercase shadow-lg transition-transform active:scale-95 ${
              bestTextOn(hc) === "light" ? "text-white" : "text-gray-900"
            }`}
            style={{ backgroundColor: hc }}
          >
            2. poločas ▶
          </button>
        )}

        {finished && (
          <div className="flex items-center gap-2 flex-wrap justify-center">
            <button
              type="button"
              onClick={restartMatch}
              className="px-5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-heading font-bold text-xs sm:text-sm uppercase tracking-wide transition shadow-md flex items-center gap-1.5"
            >
              <span>↺</span>
              <span>Přehrát znovu</span>
            </button>

            {showContinueButton && onContinue && (
              <button
                type="button"
                onClick={onContinue}
                className={`px-6 sm:px-8 py-2.5 sm:py-3 rounded-xl text-sm sm:text-base font-heading font-bold uppercase shadow-lg ${
                  bestTextOn(hc) === "light" ? "text-white" : "text-gray-900"
                }`}
                style={{ backgroundColor: hc }}
              >
                {continueButtonLabel}
              </button>
            )}

            {onClose && !showContinueButton && (
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-heading font-extrabold text-xs sm:text-sm uppercase tracking-wide transition shadow-md"
              >
                Zavřít přehrávač
              </button>
            )}
          </div>
        )}
      </div>

      {/* ═══ COMMENTARY TICKER ═══ */}
      <div
        className={`rounded-xl overflow-hidden transition-all duration-300 border border-white/10 ${
          flash === "goal"
            ? "ring-2 ring-green-400 shadow-[0_0_30px_rgba(74,222,128,0.3)]"
            : flash === "attacking"
            ? "ring-1 ring-orange-400/50 shadow-[0_0_15px_rgba(251,146,60,0.15)]"
            : flash === "card"
            ? "ring-2 ring-yellow-400 shadow-[0_0_15px_rgba(245,197,66,0.2)]"
            : flash === "injury"
            ? "ring-2 ring-red-400 shadow-[0_0_15px_rgba(220,80,40,0.2)]"
            : flash === "chance"
            ? "ring-1 ring-red-400/50"
            : flash === "penalty"
            ? "ring-2 ring-amber-400 shadow-[0_0_25px_rgba(245,197,66,0.35)]"
            : ""
        }`}
      >
        <div
          className={`flex items-stretch min-h-[52px] sm:min-h-[56px] transition-colors duration-300 ${
            flash === "goal"
              ? "bg-green-950/70"
              : flash === "attacking"
              ? "bg-orange-950/70"
              : flash === "card"
              ? "bg-yellow-950/70"
              : flash === "injury"
              ? "bg-red-950/70"
              : flash === "chance"
              ? "bg-red-950/50"
              : flash === "penalty"
              ? "bg-amber-950/70"
              : "bg-[#0c120c]"
          }`}
        >
          {cur && (
            <div
              className="w-1.5 shrink-0 transition-colors duration-300"
              style={{
                backgroundColor:
                  flash === "attacking"
                    ? "#f97316"
                    : flash === "goal"
                    ? "#4ade80"
                    : flash === "penalty"
                    ? "#F5C542"
                    : cur.teamId === 1
                    ? hc
                    : ac,
              }}
            />
          )}

          <div
            className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2 sm:py-3 flex-1 min-w-0"
            key={flash === "attacking" ? `atk-${idx}` : idx}
          >
            {flash === "attacking" && cur ? (
              <div className="flex-1 min-w-0 animate-slide-up">
                <span className="font-heading font-[900] text-orange-400 text-base sm:text-xl tracking-wide mr-2">
                  ŠANCE!
                </span>
                <span className="text-sm sm:text-base font-medium text-orange-200">
                  {flashEvent?.teamId === 1 ? match.home_name : match.away_name} útočí...
                </span>
              </div>
            ) : cur ? (
              <>
                <span className="font-heading font-bold text-sm sm:text-base text-white/50 shrink-0 tabular-nums w-8 sm:w-10 text-right">
                  {cur.minute}&apos;
                </span>
                <div className="flex-1 min-w-0 animate-slide-up leading-snug">
                  {cur.type === "goal" && (
                    <span className="font-heading font-[900] text-green-400 text-base sm:text-xl mr-2">
                      GÓÓÓL!
                    </span>
                  )}
                  {cur.type === "chance" &&
                  (cur.detail === "penalty_missed" || cur.detail === "penalty_saved") ? (
                    <span className="font-heading font-[900] text-red-400 text-base sm:text-xl mr-2">
                      NEPROMĚNIL!
                    </span>
                  ) : cur.type === "chance" ? (
                    <span className="font-heading font-bold text-red-400 mr-1.5">Bez gólu!</span>
                  ) : null}
                  {cur.type === "card" && (
                    <span className="font-heading font-bold text-yellow-400 mr-1.5">
                      {cur.detail === "red" ? "Červená karta!" : "Žlutá karta!"}
                    </span>
                  )}
                  {cur.type === "injury" && (
                    <span className="font-heading font-bold text-red-400 mr-1.5">Zranění!</span>
                  )}
                  {cur.type === "penalty" && (
                    <span className="font-heading font-[900] text-amber-400 text-base sm:text-xl mr-2">
                      PENALTA!
                    </span>
                  )}
                  {cur.type === "corner" && (
                    <span className="font-heading font-bold text-emerald-400 mr-1.5">Roh.</span>
                  )}
                  {cur.type === "freekick" && (
                    <span className="font-heading font-bold text-emerald-400 mr-1.5">
                      Standardka.
                    </span>
                  )}
                  <span
                    className={`text-sm sm:text-base text-white/90 ${
                      cur.type === "goal"
                        ? "font-bold text-white"
                        : cur.type === "chance"
                        ? "font-medium"
                        : ""
                    }`}
                  >
                    {curText}
                  </span>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2 text-white/60 text-xs sm:text-sm">
                <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                <span>Zápas začíná výkopem...</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ═══ KEY EVENTS TIMELINE ═══ */}
      {vis.some((e) => e.type === "goal" || e.type === "card" || e.type === "injury") && (
        <div className="rounded-xl overflow-hidden px-4 py-2 bg-black/40 border border-white/10">
          <div className="text-[10px] font-heading font-bold uppercase tracking-wider text-white/40 mb-1">
            Klíčové momenty
          </div>
          {vis
            .filter((e) => e.type === "goal" || e.type === "card" || e.type === "injury")
            .map((e, i) => {
              const isHome = e.teamId === 1;
              const icon =
                e.type === "goal"
                  ? "⚽"
                  : e.type === "card"
                  ? e.detail === "red"
                    ? "🟥"
                    : "🟨"
                  : "🏥";
              const color =
                e.type === "goal"
                  ? "text-green-400 font-bold"
                  : e.type === "card"
                  ? e.detail === "red"
                    ? "text-red-400 font-bold"
                    : "text-yellow-400 font-bold"
                  : "text-red-400";
              return (
                <div key={i} className="flex items-center gap-2 py-1 text-xs sm:text-sm font-heading">
                  <div className="flex-1 text-right truncate">
                    {isHome && (
                      <span className={color}>
                        {e.playerName} {icon}
                      </span>
                    )}
                  </div>
                  <div className="w-10 text-center tabular-nums text-white/50 text-xs shrink-0">
                    {e.minute}&apos;
                  </div>
                  <div className="flex-1 text-left truncate">
                    {!isHome && (
                      <span className={color}>
                        {icon} {e.playerName}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {/* ═══ COLLAPSIBLE LINEUPS ═══ */}
      {match.home_lineup_data && match.away_lineup_data && (
        <details className="rounded-xl overflow-hidden bg-black/40 border border-white/10 group">
          <summary className="px-4 py-2.5 cursor-pointer hover:bg-white/5 transition-colors flex items-center justify-between select-none">
            <span className="font-heading font-bold text-xs uppercase tracking-wider text-white/70">
              Sestavy týmů
            </span>
            <span className="text-xs text-amber-400 font-heading font-bold group-open:rotate-180 transition-transform">
              ▼
            </span>
          </summary>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-0 border-t border-white/10 text-xs sm:text-sm">
            {[
              { name: match.home_name, data: match.home_lineup_data, color: hc },
              { name: match.away_name, data: match.away_lineup_data, color: ac },
            ].map(({ name, data, color }, ti) => {
              const posOrder = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as Record<string, number>;
              const sorted = [...data.starters].sort(
                (a, b) => (posOrder[a.position] ?? 9) - (posOrder[b.position] ?? 9),
              );
              const posStyle: Record<
                string,
                { bg: string; border: string; text: string; label: string }
              > = {
                GK: {
                  bg: "bg-amber-950/40",
                  border: "border-l-amber-500",
                  text: "text-amber-300",
                  label: "Brankář",
                },
                DEF: {
                  bg: "bg-blue-950/40",
                  border: "border-l-blue-500",
                  text: "text-blue-300",
                  label: "Obrana",
                },
                MID: {
                  bg: "bg-emerald-950/40",
                  border: "border-l-emerald-500",
                  text: "text-emerald-300",
                  label: "Záloha",
                },
                FWD: {
                  bg: "bg-red-950/40",
                  border: "border-l-red-500",
                  text: "text-red-300",
                  label: "Útok",
                },
              };
              const groups: Array<{ pos: string; players: LineupPlayer[] }> = [];
              for (const p of sorted) {
                const last = groups[groups.length - 1];
                if (last && last.pos === p.position) last.players.push(p);
                else groups.push({ pos: p.position, players: [p] });
              }
              return (
                <div key={name} className={ti === 0 ? "border-b sm:border-b-0 sm:border-r border-white/10" : ""}>
                  <div
                    className="px-3 py-2 font-heading font-bold text-xs sm:text-sm flex items-center justify-between gap-2 flex-wrap"
                    style={{ backgroundColor: `color-mix(in srgb, ${color} 15%, #0a0a0a)` }}
                  >
                    <span>{name}</span>
                    {(data.formation || data.tactic) && (
                      <span className="text-[11px] font-normal text-white/60">
                        {data.formation && <span className="font-bold mr-1.5">{data.formation}</span>}
                        {data.tactic && <span>{TACTIC_LABEL[data.tactic] ?? data.tactic}</span>}
                      </span>
                    )}
                  </div>
                  {groups.map((g) => {
                    const cfg = posStyle[g.pos] ?? posStyle.MID;
                    return (
                      <div key={g.pos}>
                        <div
                          className={`px-3 py-0.5 ${cfg.bg} ${cfg.text} text-[10px] font-heading font-bold uppercase tracking-wider`}
                        >
                          {cfg.label}
                        </div>
                        {g.players.map((p) => (
                          <div
                            key={p.id || p.name}
                            className={`flex items-center gap-2 px-3 py-1.5 border-l-2 ${cfg.border} hover:bg-white/5 transition-colors`}
                          >
                            <PositionBadge position={p.position} />
                            <span className="text-xs sm:text-sm font-heading font-bold flex-1 truncate">
                              {p.name}
                              {data.captainId && p.id === data.captainId && (
                                <span className="text-amber-400 ml-1 font-bold" title="Kapitán">
                                  ©
                                </span>
                              )}
                            </span>
                            {p.position !== p.naturalPosition && (
                              <span className="text-amber-400/80 text-[10px]">
                                ({p.naturalPosition})
                              </span>
                            )}
                            {p.rating > 0 && (
                              <span className="text-xs font-heading tabular-nums text-white/50">
                                {p.rating}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                  {data.subs.length > 0 && (
                    <>
                      <div className="px-3 py-0.5 bg-white/5 text-[10px] text-white/50 font-heading font-bold uppercase tracking-wider">
                        Lavička náhradníků
                      </div>
                      {data.subs.map((p, i) => (
                        <div
                          key={`s${i}`}
                          className="flex items-center gap-2 px-3 py-1 border-l-2 border-l-white/20 text-white/60 text-xs"
                        >
                          <PositionBadge position={p.position} />
                          <span className="font-heading flex-1 truncate">{p.name}</span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
