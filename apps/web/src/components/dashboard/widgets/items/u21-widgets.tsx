"use client";

/**
 * Widgety dorostu (U21). Vypadají jako jejich protějšky od áčka, jen berou data týmu U21
 * a vedou na stránku U21.
 */

import type { ReactNode } from "react";
import { TeamName } from "@/components/manager/team-name";
import { U21NeedRow } from "@/components/players/u21-need-row";
import { ListRow, StatusChip, type ChipTone } from "@/components/ui";
import { byPromotion, promotionText } from "@/lib/u21-promotion";
import { ChartEmpty } from "../charts";
import type { DataSlot, U21Prospect, WidgetProps } from "../types";
import { rowsForHeight, rowsWithOwn, ROW_PX } from "../widget-heights";
import { WidgetError, WidgetSkeleton } from "../widget-frame";
import { NameWithAside, SeasonRecord, StandingsExcerpt } from "./league-widgets";
import { RecentMatches } from "./match-widgets";
import { MoreLink, safeTeamColor, ScorerRow } from "./shared";

const LEAGUE_TAB = "/u21?tab=liga";

/** Načítání, chyba a klub bez dorostu vypadají ve všech widgetech stejně. */
function U21Data<T>({ slot, rows, children }: { slot: DataSlot<T>; rows?: number; children: (value: T) => ReactNode }) {
  if (slot.loading) return <WidgetSkeleton rows={rows} />;
  if (slot.error) return <WidgetError />;
  if (slot.data === null) return <ChartEmpty>Klub nemá dorost (U21).</ChartEmpty>;
  return <>{children(slot.data)}</>;
}

export function U21StandingsWidget({ data, height }: WidgetProps) {
  return (
    <U21Data slot={data.u21Standings} rows={6}>
      {(standings) => standings.length === 0
        ? <ChartEmpty>Tabulka zatím není k dispozici.</ChartEmpty>
        : <StandingsExcerpt rows={rowsWithOwn(standings, rowsForHeight(height, ROW_PX.table, 60), (r) => r.isPlayer === true)} moreHref={LEAGUE_TAB} />}
    </U21Data>
  );
}

export function U21SeasonRecordWidget({ data }: WidgetProps) {
  return (
    <U21Data slot={data.u21Standings} rows={4}>
      {(standings) => {
        const own = standings.find((r) => r.isPlayer);
        if (!own) return <ChartEmpty>Zatím bez odehraných zápasů.</ChartEmpty>;
        return <SeasonRecord own={own} form={own.form ?? []} color={safeTeamColor(data.team.data)} moreHref={LEAGUE_TAB} />;
      }}
    </U21Data>
  );
}

export function U21FixturesWidget({ data, height }: WidgetProps) {
  return (
    <U21Data slot={data.u21Schedule}>
      {(matches) => {
        const upcoming = matches.filter((m) => m.status !== "simulated").slice(0, rowsForHeight(height, ROW_PX.table, 32));
        return (
          <>
            {upcoming.length === 0 ? <ChartEmpty>Žádné naplánované zápasy.</ChartEmpty> : (
              <div className="-mx-4 sm:-mx-5">
                {upcoming.map((m) => {
                  const opponent = m.isHome
                    ? { id: m.awayTeamId, name: m.awayName, isAi: m.awayIsAi === true }
                    : { id: m.homeTeamId, name: m.homeName, isAi: m.homeIsAi === true };
                  return (
                    // Sestavu U21 skládá hra, řádek proto vede na soupeře, ne na Sestavu jako u áčka.
                    <ListRow key={m.id} dense href={opponent.id ? `/tym/${opponent.id}` : undefined}
                      leading={<span className="text-meta text-muted tabular-nums">{m.round != null ? `${m.round}.` : ""}</span>}
                      title={<TeamName name={opponent.name} isAi={opponent.isAi} wrap />}
                      trailing={
                        <>
                          <span className={`text-micro font-heading font-bold uppercase ${m.isHome ? "text-pitch-600" : "text-muted"}`}>{m.isHome ? "D" : "V"}</span>
                          <span className="text-micro text-muted tabular-nums">
                            {m.scheduledAt && new Date(m.scheduledAt).toLocaleDateString("cs", { day: "numeric", month: "numeric" })}
                          </span>
                        </>
                      } />
                  );
                })}
              </div>
            )}
            <MoreLink href={LEAGUE_TAB}>Celý rozpis →</MoreLink>
          </>
        );
      }}
    </U21Data>
  );
}

export function U21RecentMatchesWidget({ data, height }: WidgetProps) {
  return (
    <U21Data slot={data.u21Results}>
      {(matches) => matches.length === 0
        ? <ChartEmpty>Zatím žádný odehraný zápas.</ChartEmpty>
        : <RecentMatches matches={matches.slice(0, rowsForHeight(height, ROW_PX.tableBadge, 60))} moreHref={LEAGUE_TAB} />}
    </U21Data>
  );
}

export function U21ScorersWidget({ data, height }: WidgetProps) {
  return (
    <U21Data slot={data.u21Stats}>
      {(players) => {
        const scorers = players.filter((p) => p.goals > 0)
          .sort((a, b) => b.goals - a.goals || a.appearances - b.appearances)
          .slice(0, rowsForHeight(height, ROW_PX.table));
        if (scorers.length === 0) return <ChartEmpty>Zatím žádné góly.</ChartEmpty>;
        return (
          <div className="-mx-4 sm:-mx-5">
            {scorers.map((p, i) => (
              <ScorerRow key={p.playerId} p={{ playerId: p.playerId, name: `${p.firstName} ${p.lastName}` }} i={i}>
                <span className="font-heading font-bold tabular-nums">{p.goals}</span>
              </ScorerRow>
            ))}
          </div>
        );
      }}
    </U21Data>
  );
}

export function U21NeedsWidget({ data, height }: WidgetProps) {
  return (
    <U21Data slot={data.u21Analysis}>
      {({ needs }) => (
        <>
          {needs.length === 0 ? <ChartEmpty>Nikdo nechybí. Na každém místě máš i náhradníka.</ChartEmpty> : (
            <div className="-mx-4 sm:-mx-5">
              {needs.slice(0, rowsForHeight(height, ROW_PX.pair, 32)).map((need) => <U21NeedRow key={need.line} need={need} short />)}
            </div>
          )}
          <MoreLink href="/u21?tab=rozbor">Celý rozbor →</MoreLink>
        </>
      )}
    </U21Data>
  );
}

function promotionTone(p: U21Prospect): ChipTone {
  return p.pripravenyDoAcka || p.readyForBench ? "ok" : p.sezonDoAcka === 1 ? "warn" : "neutral";
}

export function U21PromotionWidget({ data, height }: WidgetProps) {
  return (
    <U21Data slot={data.u21Development}>
      {(players) => {
        const closest = players.filter((p) => p.pripravenyDoAcka || p.readyForBench || p.sezonDoAcka !== null)
          .sort(byPromotion)
          .slice(0, rowsForHeight(height, ROW_PX.table, 32));
        return (
          <>
            {closest.length === 0 ? <ChartEmpty>Na áčko se zatím nikdo nedotáhne.</ChartEmpty> : (
              <div className="-mx-4 sm:-mx-5">
                {closest.map((p) => (
                  <ListRow key={p.id} dense href={`/hrac/${p.id}`}
                    title={<NameWithAside name={p.jmeno} aside={`${p.vek} let`} />}
                    trailing={<StatusChip tone={promotionTone(p)}>{promotionText(p)}</StatusChip>} />
                ))}
              </div>
            )}
            <MoreLink href="/u21?tab=rozvoj">Celý rozvoj →</MoreLink>
          </>
        );
      }}
    </U21Data>
  );
}
