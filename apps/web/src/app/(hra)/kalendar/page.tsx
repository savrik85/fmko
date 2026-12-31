"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { CALENDAR_MATCH_CLASS, calendarMatchTone } from "@/lib/calendar-match";
import { PageLoading, ProgressBar } from "@/components/ui";
import { PreseasonNotice } from "@/components/team/preseason-notice";

interface UpcomingEvent {
  type: "match" | "training" | "seasonal" | "veterans";
  intensity?: "light" | "normal" | "hard";
  date: string;
  title: string;
  subtitle?: string;
  status?: string;
  isHome?: boolean;
  isCup?: boolean;
}

interface SeasonInfo {
  season: number;
  currentDay: number;
  totalDays: number;
  upcoming: UpcomingEvent[];
  gameDate: string;
}

const DAY_NAMES = ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"];
const MONTH_NAMES = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];

export default function CalendarPage() {
  const { teamId } = useTeam();
  const [data, setData] = useState<SeasonInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMonth, setViewMonth] = useState<Date | null>(null);

  useEffect(() => {
    if (!teamId) return;
    apiFetch<SeasonInfo>(`/api/teams/${teamId}/season-info`)
      .then((d) => {
        setData(d);
        setViewMonth(new Date(d.gameDate || d.upcoming[0]?.date || new Date()));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [teamId]);

  if (loading) return <PageLoading />;
  if (!data || !viewMonth) return <div className="page-container">Data nenalezena.</div>;

  const progress = Math.round((data.currentDay / data.totalDays) * 100);
  const gameDate = new Date(data.gameDate || new Date());
  const todayKey = `${gameDate.getUTCFullYear()}-${gameDate.getUTCMonth()}-${gameDate.getUTCDate()}`;

  // Index events by date key
  const eventsByDay = new Map<string, UpcomingEvent[]>();
  for (const ev of data.upcoming) {
    const d = new Date(ev.date);
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
    if (!eventsByDay.has(key)) eventsByDay.set(key, []);
    eventsByDay.get(key)!.push(ev);
  }

  // Build calendar grid for viewMonth
  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  // Monday = 0, Sunday = 6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const totalCells = startOffset + lastDay.getDate();
  const rows = Math.ceil(totalCells / 7);

  const prevMonth = () => setViewMonth(new Date(year, month - 1, 1));
  const nextMonth = () => setViewMonth(new Date(year, month + 1, 1));

  return (
    <div className="page-container space-y-4">
      <PreseasonNotice />

      {/* Season progress — compact */}
      <div className="card px-4 py-3">
        <div className="flex items-center justify-between mb-1.5">
          <span className="font-heading font-bold">Sezóna {data.season}</span>
          <span className="font-heading font-bold tabular-nums text-pitch-600">Den {data.currentDay}/{data.totalDays}</span>
        </div>
        <ProgressBar value={progress} label="Průběh sezóny" />
      </div>

      {/* Month navigation */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-pitch-800">
          <button onClick={prevMonth} className="text-white/60 hover:text-white text-lg font-bold px-2">‹</button>
          <span className="font-heading font-bold text-white text-base capitalize">
            {MONTH_NAMES[month]} {year}
          </span>
          <button onClick={nextMonth} className="text-white/60 hover:text-white text-lg font-bold px-2">›</button>
        </div>

        {/* Day headers */}
        <div className="grid grid-cols-7 border-b border-gray-100">
          {DAY_NAMES.map((d) => (
            <div key={d} className="text-center py-2 text-xs font-heading font-bold text-muted uppercase">
              {d}
            </div>
          ))}
        </div>

        {/* Calendar grid */}
        <div className="grid grid-cols-7">
          {Array.from({ length: rows * 7 }, (_, i) => {
            const dayNum = i - startOffset + 1;
            const isValid = dayNum >= 1 && dayNum <= lastDay.getDate();
            if (!isValid) return <div key={i} className="min-h-[80px] bg-gray-50/30 border-b border-r border-gray-50" />;

            const dateKey = `${year}-${month}-${dayNum}`;
            const isToday = dateKey === todayKey;
            const events = eventsByDay.get(dateKey) ?? [];
            const match = events.find((e) => e.type === "match");
            const hasTraining = events.some((e) => e.type === "training");
            const dow = (i % 7);
            const isWeekend = dow >= 5;

            const isFriendly = match?.title.startsWith("Přátelák");
            const isCup = !!match?.isCup;
            const matchLabel = match
              ? match.title.replace("Přátelák ", "").replace("Pohár ", "").replace(/^\d+\. kolo(?: —|:) /, "")
              : null;
            const matchBg = match ? CALENDAR_MATCH_CLASS[calendarMatchTone(match)] : "";
            const matchIcon = isCup ? "🏆" : isFriendly ? "🤝" : "⚽";
            // Kde se hraje, u poháru i kolo: do buňky se to nevejde, tak aspoň v tooltipu
            const matchTitle = match ? [matchLabel, match.subtitle].filter(Boolean).join(" · ") : "";
            const tr = events.find((e) => e.type === "training");
            const veterans = events.find((e) => e.type === "veterans");
            const veteransResult = veterans?.status && veterans.status !== "Naplánováno" ? veterans.status : null;
            const trainingLabel = tr?.title?.replace("Trénink ", "") ?? "Trénink";
            // Intenzita dne — lehký šetří, tvrdý sebere. V buňce se vejde jen písmeno,
            // celý název je v tooltipu.
            const intensityMeta: Record<string, { short: string; label: string; cls: string; dot: string }> = {
              light:  { short: "L", label: "lehký",    cls: "text-gold-600",  dot: "bg-gold-400" },
              normal: { short: "N", label: "normální", cls: "text-pitch-600", dot: "bg-pitch-400" },
              hard:   { short: "T", label: "tvrdý",    cls: "text-card-red",  dot: "bg-card-red" },
            };
            const intens = tr?.intensity ? intensityMeta[tr.intensity] : null;
            const trainingTitle = intens ? `${trainingLabel} ${intens.label}` : trainingLabel;

            return (
              <div key={i} className={`min-h-[60px] sm:min-h-[80px] border-b border-r border-gray-50 px-0.5 sm:px-1.5 py-1 ${isToday ? "bg-pitch-50 ring-2 ring-inset ring-pitch-400" : isWeekend ? "bg-gray-50/40" : ""}`}>
                {/* Day number */}
                <div className={`text-center sm:text-right text-xs sm:text-sm tabular-nums mb-0.5 sm:mb-1 ${isToday ? "font-bold text-pitch-600" : "text-muted"}`}>
                  {dayNum}
                </div>
                {/* Mobile: icons only centered */}
                <div className="sm:hidden flex flex-col items-center gap-0.5">
                  {match && (
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-micro ${matchBg}`} title={matchTitle}>
                      {matchIcon}
                    </span>
                  )}
                  {veterans && (
                    <Link href="/veterani" className="w-5 h-5 rounded-full flex items-center justify-center text-micro bg-surface-3" title={veterans.title}>👴</Link>
                  )}
                  {hasTraining && (
                    <span className="relative w-5 h-5 rounded-full flex items-center justify-center text-micro bg-amber-50 text-amber-700" title={trainingTitle}>
                      🏋️
                      {intens && (
                        <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-1 ring-white ${intens.dot}`} />
                      )}
                    </span>
                  )}
                </div>
                {/* Desktop: full label pills */}
                <div className="hidden sm:block">
                  {match && (
                    <div className={`text-micro font-heading font-bold leading-tight px-1.5 py-1 rounded truncate ${matchBg}`} title={matchTitle}>
                      {matchIcon} {matchLabel}
                      {match.status && match.status !== "Naplánováno" && (
                        <span className="ml-1 font-[800]">{match.status}</span>
                      )}
                    </div>
                  )}
                  {veterans && (
                    <Link href="/veterani" className="block text-micro font-heading leading-tight px-1.5 py-1 rounded truncate bg-surface-3 text-ink-light hover:underline" title={veterans.title}>
                      👴 {veterans.title.replace("Veteráni: ", "")}
                      {veteransResult && <span className="ml-1 font-[800]">{veteransResult}</span>}
                    </Link>
                  )}
                  {hasTraining && (
                    <div className="text-micro font-heading leading-tight px-1.5 py-1 rounded bg-amber-50 text-amber-700 flex items-center gap-1" title={trainingTitle}>
                      <span className="truncate">🏋️ {trainingLabel}</span>
                      {intens && (
                        <span className={`ml-auto shrink-0 font-bold ${intens.cls}`}>{intens.short}</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted px-1">
        <span className="flex items-center gap-1"><span className={`w-3 h-3 rounded ${CALENDAR_MATCH_CLASS.home}`} /> Doma</span>
        <span className="flex items-center gap-1"><span className={`w-3 h-3 rounded ${CALENDAR_MATCH_CLASS.away}`} /> Venku</span>
        <span className="flex items-center gap-1">
          <span className={`w-3 h-3 rounded ${CALENDAR_MATCH_CLASS.homePlayed}`} />
          <span className={`w-3 h-3 rounded ${CALENDAR_MATCH_CLASS.awayPlayed}`} /> Odehráno
        </span>
        <span className="flex items-center gap-1">⚽ Liga</span>
        <span className="flex items-center gap-1">🏆 Pohár</span>
        <span className="flex items-center gap-1">🤝 Přátelák</span>
        <span className="flex items-center gap-1">👴 Výběr veteránů</span>
        <span className="flex items-center gap-1">🏋️ Trénink</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded ring-1 ring-pitch-400 bg-pitch-50" /> Dnes</span>
        <span className="flex items-center gap-1">
          Intenzita:
          <span className="font-heading font-bold text-gold-600">L</span>ehký
          <span className="font-heading font-bold text-pitch-600 ml-1">N</span>ormální
          <span className="font-heading font-bold text-card-red ml-1">T</span>vrdý
        </span>
      </div>
    </div>
  );
}
