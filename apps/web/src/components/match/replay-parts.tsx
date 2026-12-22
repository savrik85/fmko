"use client";

/** Díly záznamu zápasu: tabule, statistiky, ovládání, pruh s komentářem, osa gólů a sestavy. Používá je liga i halový turnaj. */
import type { ReactNode } from "react";
import { JerseyPreview } from "@/components/ui";
import { bestTextOn } from "@/lib/team-color";
import type { ReplayKit } from "./replay-3d/scenes";
import type { StripLead, StripTone } from "./strip";

/* ── Tabule ── */

export interface ScoreboardTeam { name: string; color: string; crest: ReactNode; kit: ReplayKit | null }
interface ScoreboardProps {
  home: ScoreboardTeam; away: ScoreboardTeam;
  /** Null = ještě se nehraje. */
  score: { home: number; away: number } | null;
  /** Zelená tečka: zápas zrovna běží. */
  running: boolean;
  status: string;
  /** Kolo nebo soutěž vedle minuty. */
  round?: string | null;
  /** Hřiště, diváci, počasí. */
  info: ReactNode;
  /** Kolik procent zápasu je za námi; null = pruh se neukazuje. */
  progress: number | null;
}

export function ReplayScoreboard({ home, away, score, running, status, round, info, progress }: ScoreboardProps) {
  return (
    <div className="rounded-t-xl overflow-hidden" style={{ background: "#0a0a0a" }}>
      <div className="flex items-start sm:items-center px-3 sm:px-4 py-3">
        <div className="flex flex-col sm:flex-row items-center sm:gap-2 gap-2 flex-1 min-w-0">
          <div className="flex items-center gap-2">
            {home.crest}
            {home.kit && <JerseyPreview primary={home.kit.shirt} secondary={home.kit.secondary} pattern={home.kit.pattern} size={28} />}
          </div>
          <span className="font-heading font-bold text-white text-xs sm:text-lg text-center sm:text-left break-words leading-tight">{home.name}</span>
        </div>
        <div className="text-center shrink-0 px-3 sm:px-5">
          <div className="font-heading font-[800] text-5xl sm:text-6xl tabular-nums leading-none" style={{ textShadow: "0 0 10px rgba(255,255,255,0.3)" }}>
            <span style={{ color: `color-mix(in srgb, ${home.color} 60%, white)` }}>{score ? score.home : "–"}</span><span className="text-white/20 mx-2">:</span><span style={{ color: `color-mix(in srgb, ${away.color} 60%, white)` }}>{score ? score.away : "–"}</span>
          </div>
          <div className="flex items-center justify-center gap-1.5 mt-1">
            {running && <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />}
            <span className="text-white/50 text-xs sm:text-base font-heading font-bold">{status}</span>
            {round ? <span className="text-white/25 text-xs sm:text-base font-heading">· {round}</span> : null}
          </div>
        </div>
        <div className="flex flex-col sm:flex-row items-center sm:gap-2 gap-2 flex-1 min-w-0 sm:justify-end">
          <div className="flex items-center gap-2 sm:order-last">
            {away.kit && <JerseyPreview primary={away.kit.shirt} secondary={away.kit.secondary} pattern={away.kit.pattern} size={28} />}
            {away.crest}
          </div>
          <span className="font-heading font-bold text-white text-xs sm:text-lg text-center sm:text-right break-words leading-tight">{away.name}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 py-2 text-white/60 text-xs sm:text-sm font-heading" style={{ background: "#060d06" }}>{info}</div>
      {progress !== null && <div className="h-[2px] bg-white/5"><div className="h-full transition-all duration-1000" style={{ width: `${progress}%`, background: `linear-gradient(90deg, ${home.color}, ${away.color})` }} /></div>}
    </div>
  );
}

/* ── Pod hřištěm ── */

export function TeamLabels({ home, away }: Record<"home" | "away", { name: string; shirt: string }>) {
  return (
    <div className="flex justify-between gap-3 px-4 pt-2">
      <div className="flex items-center gap-2">
        <div className="w-3 h-3 rounded-tight" style={{ backgroundColor: home.shirt }} />
        <span className="font-heading font-bold text-white text-sm">{home.name}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="font-heading font-bold text-white text-sm text-right">{away.name}</span>
        <div className="w-3 h-3 rounded-tight" style={{ backgroundColor: away.shirt }} />
      </div>
    </div>
  );
}

/** `wide` = delší popisek vpravo (všechny řádky jedné tabulky ho mají stejně). */
export function StatBar({ label, home, away, hc, ac, wide = false }: { label: string; home: number; away: number; hc: string; ac: string; wide?: boolean }) {
  const total = home + away || 1;
  return (
    <div className="flex items-center gap-2">
      <span className="w-8 text-right font-heading font-bold text-base tabular-nums" style={{ color: `color-mix(in srgb, ${hc} 50%, white)` }}>{home}</span>
      <div className="flex-1 flex h-2.5 rounded-full overflow-hidden bg-white/10">
        <div className="h-full transition-all duration-700 rounded-l-full" style={{ width: `${(home / total) * 100}%`, backgroundColor: `color-mix(in srgb, ${hc} 60%, white)` }} />
        <div className="flex-1" />
        <div className="h-full transition-all duration-700 rounded-r-full" style={{ width: `${(away / total) * 100}%`, backgroundColor: `color-mix(in srgb, ${ac} 60%, white)` }} />
      </div>
      <span className="w-8 text-left font-heading font-bold text-base tabular-nums" style={{ color: `color-mix(in srgb, ${ac} 50%, white)` }}>{away}</span>
      <span className={`${wide ? "w-20" : "w-16"} text-white/50 text-base font-heading font-bold uppercase`}>{label}</span>
    </div>
  );
}

/* ── Ovládání ── */

/** Přetáčení po akcích a pauza; čára je dělí od rychlosti přehrávání. */
export function TransportButtons({ paused, pauseDisabled, nextDisabled, onPrevious, onPause, onNext }: {
  paused: boolean; pauseDisabled: boolean; nextDisabled: boolean; onPrevious: () => void; onPause: () => void; onNext: () => void;
}) {
  return (
    <div className="flex gap-3 pr-3 border-r-2 border-black/15">
      {([
        ["Předchozí akce", "\u2759\u25C0", onPrevious, false],
        [paused ? "Pokračovat" : "Pauza", paused ? "\u25B6" : "\u275A\u275A", onPause, pauseDisabled],
        ["Další akce", "\u25B6\u2759", onNext, nextDisabled],
      ] as const).map(([title, label, onClick, disabled], n) => (
        <button key={n} onClick={onClick} disabled={disabled} title={title}
          className="w-12 py-3 rounded-xl text-base font-heading font-bold uppercase tracking-wide bg-white text-muted hover:text-ink shadow-md transition-all disabled:opacity-40 disabled:hover:text-muted">{label}</button>
      ))}
    </div>
  );
}

export type ReplaySpeed = "live" | "fast" | "instant";
const SPEED_LABEL: Record<ReplaySpeed, string> = { live: "\u25B6 Živě", fast: "\u25B6\u25B6 Rychle", instant: "\u25B6\u25B6\u25B6 Konec" };

export function SpeedButtons({ value, color, onChange }: { value: ReplaySpeed; color: string; onChange: (speed: ReplaySpeed) => void }) {
  return (["live", "fast", "instant"] as const).map((s) => (
    <button key={s} onClick={() => onChange(s)}
      className={`px-6 py-3 rounded-xl text-base font-heading font-bold uppercase tracking-wide transition-all ${
        value === s ? "text-white shadow-lg" : "bg-white text-muted hover:text-ink shadow-md"
      }`} style={value === s ? { backgroundColor: color } : undefined}
    >{SPEED_LABEL[s]}</button>
  ));
}

/** Velké tlačítko vedle přetáčení: druhý poločas, přehrát zápas, zpět na přehled. */
export function ActionButton({ color, size = "lg", onClick, children }: { color: string; size?: "md" | "lg"; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} style={{ backgroundColor: color }}
      className={`${size === "md" ? "px-8 text-base" : "px-10 text-lg"} py-3 rounded-xl font-heading font-bold uppercase shadow-lg ${bestTextOn(color) === "light" ? "text-white" : "text-gray-900"}`}>{children}</button>
  );
}

/* ── Pruh s komentářem ── */

const STRIP_RING: Record<NonNullable<StripTone>, string> = {
  goal: "ring-2 ring-green-400 shadow-[0_0_30px_rgba(74,222,128,0.3)]",
  attacking: "ring-1 ring-orange-400/50 shadow-[0_0_15px_rgba(251,146,60,0.15)]",
  card: "ring-2 ring-yellow-400 shadow-[0_0_15px_rgba(245,197,66,0.2)]",
  injury: "ring-2 ring-red-400 shadow-[0_0_15px_rgba(220,80,40,0.2)]",
  chance: "ring-1 ring-red-400/50",
  penalty: "ring-2 ring-gold-400 shadow-[0_0_25px_rgba(245,197,66,0.35)]",
};
const STRIP_FILL: Record<NonNullable<StripTone>, string> = {
  goal: "bg-green-50", attacking: "bg-orange-50", card: "bg-yellow-50", injury: "bg-red-50", chance: "bg-red-50/50", penalty: "bg-gold-50",
};
const STRIP_BAR: Partial<Record<NonNullable<StripTone>, string>> = { attacking: "#f97316", goal: "#4ade80", penalty: "#F5C542" };

interface StripProps {
  tone: StripTone;
  /** Barva týmu, kterého se věta týká. */
  color: string | null;
  /** Kdo zrovna útočí; platí při `tone: "attacking"`. */
  attacker: string | null;
  /** Null = ještě není co říct, ukáže se `idle`. */
  line: null | { minute: number | null; lead: StripLead | null; text: string; weight: "bold" | "medium" | null };
  idle: string;
  /** Změní se s každou větou, ať nová přijede zespodu. */
  lineKey: string | number;
}

export function CommentaryStrip({ tone, color, attacker, line, idle, lineKey }: StripProps) {
  return (
    <div className={`rounded-xl overflow-hidden transition-all duration-300 ${tone ? STRIP_RING[tone] : ""}`}>
      <div className={`flex items-stretch min-h-[56px] transition-colors duration-300 ${tone ? STRIP_FILL[tone] : "bg-white"}`}>
        {color && <div className="w-1.5 shrink-0 transition-colors duration-300" style={{ backgroundColor: (tone && STRIP_BAR[tone]) ?? color }} />}
        <div className="flex items-center gap-3 px-4 py-3 flex-1 min-w-0" key={lineKey}>
          {tone === "attacking" && attacker ? (
            <div className="flex-1 min-w-0 animate-slide-up">
              <span className="font-heading font-[800] text-orange-500 text-xl tracking-wide">ŠANCE! </span>
              <span className="text-lg font-medium text-orange-700/70">{attacker} útočí...</span>
            </div>
          ) : line ? (
            <>
              {line.minute !== null && <span className="font-commentary text-lg text-muted/50 shrink-0 tabular-nums w-10 text-right">{line.minute}&apos;</span>}
              <div className="flex-1 min-w-0 animate-slide-up">
                {line.lead && <span className={`font-heading ${line.lead.className}`}>{line.lead.text} </span>}
                <span className={`text-lg ${line.weight === "bold" ? "font-bold" : line.weight === "medium" ? "font-medium" : ""}`}>{line.text}</span>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 text-muted text-sm"><div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />{idle}</div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Osa gólů a trestů ── */

export interface KeyEvent { home: boolean; minute: number; name: string; icon: string; className: string }

export function KeyEvents({ events }: { events: KeyEvent[] }) {
  if (events.length === 0) return null;
  return (
    <div className="card rounded-xl overflow-hidden px-4 py-2">
      {events.map((e, i) => (
        <div key={i} className="flex items-center gap-2 py-1 text-base font-heading">
          <div className="flex-1 text-right">{e.home && <span className={e.className}>{e.name} {e.icon}</span>}</div>
          <div className="w-12 text-center tabular-nums text-muted text-sm shrink-0">{e.minute}&apos;</div>
          <div className="flex-1 text-left">{!e.home && <span className={e.className}>{e.icon} {e.name}</span>}</div>
        </div>
      ))}
    </div>
  );
}

/* ── Sbalené karty a sestavy ── */

export function FoldedCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="card overflow-hidden">
      <summary className="px-4 py-3 cursor-pointer hover:bg-surface-2 transition-colors flex items-center justify-between">
        <span className="font-heading font-bold text-sm uppercase text-muted">{title}</span>
        <span className="text-sm text-pitch-500 font-heading font-bold">Zobrazit</span>
      </summary>
      {children}
    </details>
  );
}

const LINE_TONES = {
  amber: { bg: "bg-amber-50", border: "border-l-amber-400", text: "text-amber-700" },
  blue: { bg: "bg-blue-50", border: "border-l-blue-400", text: "text-blue-700" },
  emerald: { bg: "bg-emerald-50", border: "border-l-emerald-400", text: "text-emerald-700" },
  red: { bg: "bg-red-50", border: "border-l-red-400", text: "text-red-700" },
} as const;

export interface LineupLine { label: string; tone: keyof typeof LINE_TONES; players: Array<{ key: string; name: ReactNode; badge?: ReactNode; extra?: ReactNode }> }
export interface LineupTeam { name: string; color: string; note?: ReactNode; lines: LineupLine[]; bench: Array<{ name: string; badge?: ReactNode }> }

export function ReplayLineups({ teams }: { teams: [LineupTeam, LineupTeam] }) {
  return (
    <FoldedCard title="Sestavy">
      <div className="grid grid-cols-2 gap-0 border-t border-line-soft">
        {teams.map((team, side) => (
          <div key={team.name} className={side === 0 ? "border-r border-line-soft" : ""}>
            <div className="px-3 py-2 font-heading font-bold text-sm flex items-center justify-between gap-2 flex-wrap" style={{ backgroundColor: `color-mix(in srgb, ${team.color} 8%, white)` }}>
              <span>{team.name}</span>
              {team.note && <span className="text-micro font-normal text-muted">{team.note}</span>}
            </div>
            {team.lines.map((line) => {
              const tone = LINE_TONES[line.tone];
              return (
                <div key={line.label}>
                  <div className={`px-3 py-0.5 ${tone.bg} ${tone.text} text-micro font-heading font-bold uppercase tracking-wider`}>{line.label}</div>
                  {line.players.map((p) => (
                    <div key={p.key} className={`flex items-center gap-2 px-3 py-1.5 border-l-3 ${tone.border}`}>
                      {p.badge}
                      <span className="text-sm font-heading font-bold flex-1">{p.name}</span>
                      {p.extra}
                    </div>
                  ))}
                </div>
              );
            })}
            {team.bench.length > 0 && (
              <>
                <div className="px-3 py-0.5 bg-surface-2 text-micro text-muted font-heading font-bold uppercase tracking-wider">Lavička</div>
                {team.bench.map((p, i) => (
                  <div key={`s${i}`} className="flex items-center gap-2 px-3 py-1 border-l-3 border-l-line-strong text-muted">
                    {p.badge}
                    <span className="text-sm font-heading flex-1">{p.name}</span>
                  </div>
                ))}
              </>
            )}
          </div>
        ))}
      </div>
    </FoldedCard>
  );
}
