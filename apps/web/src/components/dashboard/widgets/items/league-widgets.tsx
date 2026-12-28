"use client";

/** Widgety kolem ligy — tabulka, bilance, žebříčky střelců a grafy sezóny. */

import { DataTable, ListRow, ScoreChip } from "@/components/ui";
import type { ReactNode } from "react";
import { WidgetSkeleton, WidgetError } from "../widget-frame";
import {
  DonutChart, LineChart, BarChart, StackedBar, HBarChart,
  DIVERGING, seriesColor, ChartEmpty, ChartHero,
} from "../charts";
import type { Standing, WidgetProps } from "../types";
import { rowsForHeight, ROW_PX } from "../widget-heights";
import { ScorerRow, MoreLink, FormChip, safeTeamColor } from "./shared";

/**
 * Jméno a šedý doplněk (klub, kolo poháru) na jednom řádku hustého řádku. Jméno se
 * nikdy neořízne (nanejvýš se zalomí), doplněk skončí třemi tečkami.
 */
export function NameWithAside({ name, aside }: { name: ReactNode; aside?: ReactNode }) {
  return (
    <span className="flex items-baseline gap-1.5 min-w-0">
      <span className="shrink-0 max-w-full">{name}</span>
      {aside && <span className="min-w-0 truncate text-meta font-normal text-muted">{aside}</span>}
    </span>
  );
}

// ── Tabulka ─────────────────────────────────────────────────────────────────

export function StandingsWidget({ data, height }: WidgetProps) {
  if (data.standings.loading) return <WidgetSkeleton rows={6} />;
  if (data.standings.error) return <WidgetError />;
  const standings = data.standings.data ?? [];
  if (standings.length === 0) return <ChartEmpty>Tabulka zatím není k dispozici.</ChartEmpty>;

  return <StandingsExcerpt rows={standings.slice(0, rowsForHeight(height, ROW_PX.table, 60))} moreHref="/liga" />;
}

/** Výřez tabulky ligy. Které řádky ukázat, vybírá volající, celá tabulka je odkazem pod ním. */
export function StandingsExcerpt({ rows, moreHref }: { rows: Standing[]; moreHref: string }) {
  return (
    <>
      <div className="-mx-4 sm:-mx-5 border-t border-line">
        <DataTable dense rows={rows}
          rowKey={(r) => String(r.teamId ?? r.pos)}
          rowHref={(r) => (r.teamId ? `/tym/${r.teamId}` : undefined)}
          rowTone={(r) => ({ own: r.isPlayer })}
          empty="Tabulka zatím není k dispozici."
          columns={[
            { key: "pos", header: "#", width: "w-8", align: "center", cell: (r) => <span className="text-muted">{r.pos}</span> },
            // V, R, P tu nejsou: dlaždice je úzká i na širokém monitoru a názvy by se lámaly. Celá tabulka je odkazem pod ní.
            { key: "team", header: "Tým", align: "left", cell: (r) => <span className={`leading-tight ${r.isPlayer ? "font-extrabold text-ink" : "font-bold text-ink"}`}>{r.team}</span> },
            { key: "played", header: "Z", width: "w-8", cell: (r) => r.played },
            { key: "points", header: "B", title: "Body", width: "w-10", emphasis: true, cell: (r) => r.points },
          ]} />
      </div>
      <MoreLink href={moreHref}>Celá tabulka →</MoreLink>
    </>
  );
}

// ── Bilance ─────────────────────────────────────────────────────────────────

export function SeasonRecordWidget({ data }: WidgetProps) {
  if (data.standings.loading) return <WidgetSkeleton rows={4} />;
  const me = (data.standings.data ?? []).find((s) => s.isPlayer);
  if (!me) return <ChartEmpty>Zatím bez odehraných zápasů.</ChartEmpty>;

  return <SeasonRecord own={me} form={data.matchResults.data?.form ?? []} color={safeTeamColor(data.team.data)} moreHref="/liga" />;
}

/** Bilance jednoho týmu z jeho řádku tabulky. `form` má nejnovější zápas první. */
export function SeasonRecord({ own, form, color, moreHref }: { own: Standing; form: string[]; color: string; moreHref: string }) {
  const diff = (own.gf ?? 0) - (own.ga ?? 0);

  return (
    <div className="space-y-2">
      <ChartHero value={`${own.pos}.`} note={`${own.points} bodů · ${own.played} zápasů`} color={color} />
      <div className="grid grid-cols-3 gap-2 text-center">
        <RecordTile value={own.wins} label="Výhry" className="text-pitch-500" />
        <RecordTile value={own.draws} label="Remízy" />
        <RecordTile value={own.losses} label="Prohry" className="text-card-red" />
      </div>
      <div className="text-center text-sm text-muted">
        Skóre <span className="font-heading font-bold text-ink tabular-nums">{own.gf}:{own.ga}</span>
        <span className="ml-1 tabular-nums">({diff >= 0 ? "+" : ""}{diff})</span>
      </div>
      {form.length > 0 && (
        <div className="flex items-center justify-center gap-1 pt-1">
          {form.map((f, i) => <FormChip key={i} result={f} />)}
        </div>
      )}
      <MoreLink href={moreHref}>Zobrazit tabulku →</MoreLink>
    </div>
  );
}

function RecordTile({ value, label, className = "" }: { value: number; label: string; className?: string }) {
  return (
    <div className="bg-gray-50 rounded-soft py-1.5">
      <div className={`font-heading font-bold text-lg tabular-nums ${className}`}>{value}</div>
      <div className="text-micro text-muted uppercase">{label}</div>
    </div>
  );
}

// ── Žebříčky vlastního týmu ─────────────────────────────────────────────────

export function TopScorersWidget({ data }: WidgetProps) {
  return <TopList data={data} kind="goals" empty="Zatím žádné góly." />;
}
export function TopAssistsWidget({ data }: WidgetProps) {
  return <TopList data={data} kind="assists" empty="Zatím žádné asistence." />;
}
export function TopRatedWidget({ data }: WidgetProps) {
  return <TopList data={data} kind="rating" empty="Zatím žádná hodnocení." />;
}

function TopList({ data, kind, empty }: { data: WidgetProps["data"]; kind: "goals" | "assists" | "rating"; empty: string }) {
  if (data.matchResults.loading) return <WidgetSkeleton />;
  if (data.matchResults.error) return <WidgetError />;
  const players = data.matchResults.data?.topPlayers ?? [];

  const list = kind === "rating"
    ? [...players].filter((p) => p.appearances >= 1).sort((a, b) => b.avgRating - a.avgRating).slice(0, 5)
    : [...players].filter((p) => p[kind] > 0).sort((a, b) => b[kind] - a[kind]).slice(0, 5);

  if (list.length === 0) return <div className="text-sm text-muted py-2">{empty}</div>;

  return (
    <div className="-mx-4 sm:-mx-5">
      {list.map((p, i) => (
        <ScorerRow key={p.playerId} p={p} i={i}>
          {kind === "rating" ? (
            <span className={`font-heading font-bold text-sm px-1.5 py-0.5 rounded tabular-nums ${
              p.avgRating >= 7 ? "bg-pitch-50 text-pitch-600" : "bg-gray-50 text-ink"
            }`}>{p.avgRating?.toFixed(1)}</span>
          ) : (
            <span className="font-heading font-bold tabular-nums">{p[kind]}</span>
          )}
        </ScorerRow>
      ))}
    </div>
  );
}

// ── Výhry / remízy / prohry ─────────────────────────────────────────────────

export function ResultsDonutWidget({ data }: WidgetProps) {
  if (data.matchResults.loading) return <WidgetSkeleton rows={4} />;
  if (data.matchResults.error) return <WidgetError />;
  const s = data.matchResults.data?.summary;
  if (!s || s.played === 0) return <ChartEmpty>Zatím bez odehraných zápasů.</ChartEmpty>;

  const pointsPerMatch = ((s.wins * 3 + s.draws) / s.played).toFixed(2);

  return (
    <div className="space-y-3">
      <DonutChart
        slices={[
          { label: "Výhry", value: s.wins, color: DIVERGING.positive },
          { label: "Remízy", value: s.draws, color: DIVERGING.neutral },
          { label: "Prohry", value: s.losses, color: DIVERGING.negative },
        ]}
        centerValue={String(s.played)}
        centerLabel="zápasů"
      />
      <div className="text-sm text-muted text-center">
        Bodů na zápas <span className="font-heading font-bold text-ink tabular-nums">{pointsPerMatch}</span>
      </div>
    </div>
  );
}

// ── Vývoj bodů po kolech ────────────────────────────────────────────────────

export function PointsProgressionWidget({ data }: WidgetProps) {
  if (data.matchResults.loading) return <WidgetSkeleton rows={4} />;
  if (data.matchResults.error) return <WidgetError />;
  const matches = [...(data.matchResults.data?.matches ?? [])]
    .filter((m) => m.round != null)
    .sort((a, b) => (a.round ?? 0) - (b.round ?? 0));
  if (matches.length < 2) return <ChartEmpty>Na graf je potřeba aspoň dvě odehraná kola.</ChartEmpty>;

  let sum = 0;
  const points = matches.map((m) => { sum += m.result === "W" ? 3 : m.result === "D" ? 1 : 0; return sum; });
  const labels = matches.map((m) => `${m.round}. kolo`);

  return (
    <LineChart
      series={[{ label: "Body", points }]}
      labels={labels}
      formatValue={(v) => String(Math.round(v))}
    />
  );
}

// ── Vstřelené a inkasované po kolech ────────────────────────────────────────

export function GoalsPerRoundWidget({ data }: WidgetProps) {
  if (data.matchResults.loading) return <WidgetSkeleton rows={4} />;
  if (data.matchResults.error) return <WidgetError />;
  const matches = [...(data.matchResults.data?.matches ?? [])]
    .filter((m) => m.round != null)
    .sort((a, b) => (a.round ?? 0) - (b.round ?? 0))
    .slice(-12);
  if (matches.length === 0) return <ChartEmpty>Zatím bez odehraných zápasů.</ChartEmpty>;

  const scored = matches.map((m) => (m.isHome ? m.homeScore : m.awayScore));
  const conceded = matches.map((m) => (m.isHome ? m.awayScore : m.homeScore));

  return (
    <BarChart
      categories={matches.map((m) => String(m.round))}
      series={[
        { label: "Vstřelené", color: DIVERGING.positive, values: scored },
        { label: "Inkasované", color: DIVERGING.negative, values: conceded },
      ]}
      formatValue={(v) => String(Math.round(v))}
      labelEvery={1}
    />
  );
}

// ── Doma vs. venku ──────────────────────────────────────────────────────────

export function HomeAwaySplitWidget({ data }: WidgetProps) {
  if (data.matchResults.loading) return <WidgetSkeleton rows={4} />;
  if (data.matchResults.error) return <WidgetError />;
  const matches = data.matchResults.data?.matches ?? [];
  if (matches.length === 0) return <ChartEmpty>Zatím bez odehraných zápasů.</ChartEmpty>;

  const tally = (home: boolean) => {
    const sub = matches.filter((m) => m.isHome === home);
    return {
      wins: sub.filter((m) => m.result === "W").length,
      draws: sub.filter((m) => m.result === "D").length,
      losses: sub.filter((m) => m.result === "L").length,
      played: sub.length,
      points: sub.reduce((s, m) => s + (m.result === "W" ? 3 : m.result === "D" ? 1 : 0), 0),
    };
  };
  const home = tally(true);
  const away = tally(false);

  return (
    <div className="space-y-4">
      {[{ t: "Doma", d: home }, { t: "Venku", d: away }].map(({ t, d }) => (
        <div key={t}>
          <div className="flex items-baseline justify-between mb-1.5">
            <span className="font-heading font-bold text-sm">{t}</span>
            <span className="text-sm text-muted tabular-nums">
              {d.played} zápasů · <span className="font-heading font-bold text-ink">{d.points} b.</span>
            </span>
          </div>
          <StackedBar
            segments={[
              { label: "Výhry", value: d.wins, color: DIVERGING.positive },
              { label: "Remízy", value: d.draws, color: DIVERGING.neutral },
              { label: "Prohry", value: d.losses, color: DIVERGING.negative },
            ]}
            showLegend={t === "Venku"}
            height={24}
          />
        </div>
      ))}
    </div>
  );
}

// ── Nejlepší střelci ligy ───────────────────────────────────────────────────

export function LeagueScorersWidget({ data, teamId, height }: WidgetProps) {
  if (data.leagueStats.loading) return <WidgetSkeleton />;
  if (data.leagueStats.error) return <WidgetError />;
  const rows = (data.leagueStats.data?.topScorers ?? []).filter((r) => r.goals > 0).slice(0, rowsForHeight(height, ROW_PX.bar));
  if (rows.length === 0) return <ChartEmpty>V lize zatím nepadl gól.</ChartEmpty>;

  return (
    <HBarChart
      data={rows.map((r) => ({
        label: `${r.name} · ${r.teamName}`,
        value: r.goals,
        href: `/hrac/${r.playerId}`,
        color: r.teamId === teamId ? DIVERGING.positive : "#B5AFA5",
      }))}
    />
  );
}

// ── Karty v lize ────────────────────────────────────────────────────────────

export function LeagueCardsWidget({ data, height }: WidgetProps) {
  if (data.leagueStats.loading) return <WidgetSkeleton />;
  if (data.leagueStats.error) return <WidgetError />;
  const rows = (data.leagueStats.data?.mostCards ?? []).filter((r) => r.yellowCards + r.redCards > 0).slice(0, rowsForHeight(height, ROW_PX.bar));
  if (rows.length === 0) return <ChartEmpty>V lize zatím nepadla karta.</ChartEmpty>;

  const max = Math.max(...rows.map((r) => r.yellowCards + r.redCards), 1);

  // Jméno a klub na jednom řádku, pruh v `detail`: 44 px, sedí na ROW_PX.bar.
  return (
    <div className="-mx-4 sm:-mx-5">
      {rows.map((r) => (
        <ListRow key={r.playerId} dense href={`/hrac/${r.playerId}`}
          title={<NameWithAside name={r.name} aside={`· ${r.teamName}`} />}
          trailing={
            <span className="text-meta font-bold text-ink tabular-nums">
              {r.yellowCards}<span className="text-muted">Ž</span> {r.redCards}<span className="text-muted">Č</span>
            </span>
          }
          detail={
            <span className="flex h-2 gap-[2px]">
              <span className="rounded-l-[4px]" style={{ width: `${(r.yellowCards / max) * 100}%`, background: "#F5C542" }} title={`Žluté: ${r.yellowCards}`} />
              <span className="rounded-r-[4px]" style={{ width: `${(r.redCards / max) * 100}%`, background: DIVERGING.negative }} title={`Červené: ${r.redCards}`} />
            </span>
          } />
      ))}
    </div>
  );
}

// ── Pohár ───────────────────────────────────────────────────────────────────

export function CupProgressWidget({ data }: WidgetProps) {
  if (data.cup.loading) return <WidgetSkeleton rows={4} />;
  if (data.cup.error) return <WidgetError />;
  const cup = data.cup.data;
  if (!cup?.cup) return <ChartEmpty>Pohár právě neběží.</ChartEmpty>;

  const my = cup.myTeam;
  const reached = my?.eliminatedRound ?? cup.cup.currentRound;
  const status = my?.isChampion ? "Vítěz poháru!" : my?.alive ? "Ještě jsme ve hře" : `Vypadli jsme v ${reached}. kole`;

  return (
    <div className="space-y-3">
      <ChartHero
        value={`${reached}/${cup.cup.totalRounds}`}
        note={status}
        color={my?.isChampion ? "#C4A035" : my?.alive ? DIVERGING.positive : undefined}
      />
      <div className="-mx-4 sm:-mx-5">
        {cup.myMatches.map((m) => (
          <ListRow key={m.matchId} dense
            title={<NameWithAside name={m.opponent?.name ?? "-"} aside={m.roundName} />}
            trailing={
              <>
                <span className="text-micro text-muted uppercase">{m.isHome ? "D" : "V"}</span>
                {m.myScore != null && m.oppScore != null ? (
                  // Pohár remízu nezná (rozhodnou penalty), takže stačí výhra, nebo prohra.
                  <ScoreChip result={m.won ? "W" : "L"}>{m.myScore}:{m.oppScore}</ScoreChip>
                ) : (
                  <span className="text-meta text-muted">{m.daysUntil != null ? `za ${m.daysUntil} d` : "-"}</span>
                )}
              </>
            } />
        ))}
      </div>
      <MoreLink href="/pohar">Celý pavouk →</MoreLink>
    </div>
  );
}

// ── Umístění po sezónách ────────────────────────────────────────────────────

export function SeasonHistoryWidget({ data, teamId }: WidgetProps) {
  if (data.seasonHistory.loading) return <WidgetSkeleton rows={4} />;
  if (data.seasonHistory.error) return <WidgetError />;
  const history = data.seasonHistory.data ?? [];

  const points = history
    .map((h) => {
      const season = h.seasonNumber ?? h.season_number ?? 0;
      const standings = h.finalStandings ?? [];
      const idx = standings.findIndex((s) => s.teamId === teamId);
      return idx >= 0 ? { season, pos: standings[idx].pos ?? idx + 1 } : null;
    })
    .filter((x): x is { season: number; pos: number } => x !== null)
    .sort((a, b) => a.season - b.season);

  if (points.length < 2) return <ChartEmpty>Historie začne dávat smysl po druhé dohrané sezóně.</ChartEmpty>;

  // Menší číslo = lepší umístění, takže osu obracíme přes zápornou hodnotu.
  return (
    <LineChart
      series={[{ label: "Umístění", points: points.map((p) => -p.pos), color: seriesColor(0) }]}
      labels={points.map((p) => `${p.season}. sezóna`)}
      formatValue={(v) => `${Math.abs(Math.round(v))}.`}
      fill={false}
    />
  );
}
