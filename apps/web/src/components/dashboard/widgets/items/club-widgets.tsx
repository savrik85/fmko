"use client";

/** Klubové widgety — trenér, reputace, trénink, vybavení, zaměstnanci, mládež, trofeje, přestupy. */

import { WidgetSkeleton, WidgetError } from "../widget-frame";
import { FaceAvatar } from "@/components/players/face-avatar";
import { bestTextOn } from "@/lib/team-color";
import { coachDisplayName } from "@/lib/coach-name";
import { CoachName } from "@/components/manager/coach-name";
import {
  RadarChart, LineChart, HBarChart, DivergingBar, Gauge,
  ChartEmpty, ChartHero, PRIMARY, DIVERGING, STATUS, seriesColor, compactCZK, fullCZK,
} from "../charts";
import type { WidgetProps } from "../types";
import { rowsForHeight, ROW_PX } from "../widget-heights";
import { AttrPill, MoreLink, safeTeamColor } from "./shared";
import { ListRow, RatingPill } from "@/components/ui";
import type { ReactNode } from "react";

/**
 * Jméno a šedý doplněk (role, klub) na jednom řádku hustého řádku. Jméno se nikdy
 * neořízne (nanejvýš se zalomí), doplněk skončí třemi tečkami, takže řádek drží
 * 40 px a sedí na ROW_PX.table.
 */
function NameWithAside({ name, aside }: { name: ReactNode; aside?: ReactNode }) {
  return (
    <span className="flex items-baseline gap-1.5 min-w-0">
      <span className="shrink-0 max-w-full">{name}</span>
      {aside && <span className="min-w-0 truncate text-meta font-normal text-muted">{aside}</span>}
    </span>
  );
}

// ── Trenér ──────────────────────────────────────────────────────────────────

export function ManagerCardWidget({ data, teamId }: WidgetProps) {
  if (data.manager.loading) return <WidgetSkeleton rows={3} />;
  const manager = data.manager.data;
  if (!manager) return <div className="text-muted text-sm">Bez trenéra</div>;
  const color = data.team.data?.primary_color || "#2D5F2D";

  return (
    <a href={`/manazer/${teamId}`} className="block group">
      <div className="flex items-center gap-3">
        {manager.avatar && Object.keys(manager.avatar).length > 2 ? (
          <FaceAvatar faceConfig={manager.avatar} size={48} className="shrink-0 rounded-xl" />
        ) : (
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center font-heading font-bold text-lg shrink-0 ${
              bestTextOn(color) === "light" ? "text-white border border-transparent" : "text-gray-900 border border-gray-300"
            }`}
            style={{ backgroundColor: color }}
          >
            {manager.name[0]}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-heading font-bold group-hover:underline truncate"><CoachName name={manager.name} isAi={manager.coachIsAi === true} /></div>
          {manager.birthplace && <div className="text-sm text-muted">{manager.birthplace}</div>}
        </div>
      </div>
      <div className="flex gap-2 mt-3">
        <AttrPill label="Kou" value={manager.coaching ?? 40} />
        <AttrPill label="Mot" value={manager.motivation ?? 40} />
        <AttrPill label="Tak" value={manager.tactics ?? 40} />
        <AttrPill label="Dis" value={manager.discipline ?? 40} />
      </div>
    </a>
  );
}

const MANAGER_AXES = [
  { key: "coaching", label: "Koučink" },
  { key: "motivation", label: "Motivace" },
  { key: "tactics", label: "Taktika" },
  { key: "discipline", label: "Disciplína" },
  { key: "youthDevelopment", label: "Mládež" },
  { key: "reputation", label: "Reputace" },
] as const;

export function ManagerRadarWidget({ data }: WidgetProps) {
  if (data.manager.loading) return <WidgetSkeleton rows={5} />;
  const manager = data.manager.data;
  if (!manager) return <ChartEmpty>Klub nemá trenéra.</ChartEmpty>;

  return (
    <RadarChart
      axes={MANAGER_AXES.map((a) => a.label)}
      series={[{ label: coachDisplayName(manager.name, manager.coachIsAi === true), values: MANAGER_AXES.map((a) => manager[a.key] ?? 40), color: PRIMARY }]}
    />
  );
}

/** Vývoj atributů trenéra — jen ty, u kterých se opravdu něco dělo. */
export function ManagerHistoryWidget({ data }: WidgetProps) {
  if (data.managerHistory.loading) return <WidgetSkeleton rows={4} />;
  if (data.managerHistory.error) return <WidgetError />;
  const entries = [...(data.managerHistory.data ?? [])].reverse();
  if (entries.length < 2) return <ChartEmpty>Atributy se zatím nezměnily.</ChartEmpty>;

  const byAttr = new Map<string, { label: string; points: number[] }>();
  for (const e of entries) {
    const cur = byAttr.get(e.attr) ?? { label: e.attrLabel || e.attr, points: [] };
    cur.points.push(e.newValue);
    byAttr.set(e.attr, cur);
  }
  // Tři nejaktivnější atributy — víc křivek se v malé kartě nedá rozeznat.
  const top = [...byAttr.values()].sort((a, b) => b.points.length - a.points.length).slice(0, 3);
  const len = Math.max(...top.map((s) => s.points.length));

  return (
    <LineChart
      series={top.map((s, i) => ({
        label: s.label,
        // Kratší řady se doplní poslední hodnotou, aby osa X seděla.
        points: [...s.points, ...Array(len - s.points.length).fill(s.points[s.points.length - 1])],
        color: seriesColor(i),
      }))}
      formatValue={(v) => String(Math.round(v))}
      fill={false}
    />
  );
}

// ── Reputace ────────────────────────────────────────────────────────────────

export function ReputationWidget({ data }: WidgetProps) {
  if (data.reputation.loading) return <WidgetSkeleton rows={4} />;
  if (data.reputation.error) return <WidgetError />;
  const rep = data.reputation.data;
  if (!rep) return <ChartEmpty>Reputace zatím není spočítaná.</ChartEmpty>;

  const history = [...(rep.history ?? [])].reverse();

  return (
    <div className="space-y-3">
      <Gauge value={rep.reputation} label={rep.tier?.label ?? "Reputace klubu"} />
      {history.length >= 2 ? (
        <LineChart
          series={[{ label: "Reputace", points: history.map((h) => h.newValue) }]}
          labels={history.map((h) => new Date(h.gameDate).toLocaleDateString("cs"))}
          formatValue={(v) => String(Math.round(v))}
          height={110}
        />
      ) : (
        <div className="text-sm text-muted text-center">Reputace se zatím nezměnila.</div>
      )}
      <MoreLink href="/reputace">Detail reputace →</MoreLink>
    </div>
  );
}

// ── Trénink ─────────────────────────────────────────────────────────────────

const SKILL_LABELS: Record<string, string> = {
  speed: "Rychlost", technique: "Technika", shooting: "Střelba", passing: "Přihrávka",
  heading: "Hlavičky", defense: "Obrana", goalkeeping: "Chytání", stamina: "Výdrž",
  strength: "Síla", creativity: "Kreativita", setPieces: "Standardky",
};

export function TrainingBreakdownWidget({ data }: WidgetProps) {
  if (data.trainingStats.loading) return <WidgetSkeleton rows={5} />;
  if (data.trainingStats.error) return <WidgetError />;
  const stats = data.trainingStats.data;
  const rows = (stats?.skillBreakdown ?? []).filter((r) => r.gains > 0 || r.losses > 0).slice(0, 7);
  if (rows.length === 0) return <ChartEmpty>Trénink zatím nic nezměnil.</ChartEmpty>;

  return (
    <div className="space-y-3">
      <DivergingBar
        data={rows.map((r) => ({ label: SKILL_LABELS[r.attribute] ?? r.attribute, positive: r.gains, negative: r.losses }))}
        positiveLabel="Zlepšení"
        negativeLabel="Zhoršení"
      />
      <div className="text-sm text-muted text-center">
        {stats?.trainingSessions ?? 0} tréninků ·{" "}
        <span className="font-heading font-bold" style={{ color: DIVERGING.positive }}>+{stats?.totalImprovements ?? 0}</span>{" "}
        <span className="font-heading font-bold" style={{ color: DIVERGING.negative }}>−{stats?.totalDeclines ?? 0}</span>
      </div>
      <MoreLink href="/trenink">Detail tréninku →</MoreLink>
    </div>
  );
}

export function TopImproversWidget({ data }: WidgetProps) {
  if (data.trainingStats.loading) return <WidgetSkeleton />;
  if (data.trainingStats.error) return <WidgetError />;
  const rows = data.trainingStats.data?.topImprovers ?? [];
  if (rows.length === 0) return <ChartEmpty>Zatím se nikdo výrazně nezlepšil.</ChartEmpty>;

  return (
    <HBarChart
      data={rows.map((r) => ({
        label: r.topAttribute ? `${r.name} · ${SKILL_LABELS[r.topAttribute] ?? r.topAttribute}` : r.name,
        value: r.totalGains,
        href: `/hrac/${r.playerId}`,
      }))}
    />
  );
}

export function TrainingAttendanceWidget({ data, height }: WidgetProps) {
  if (data.attendance.loading) return <WidgetSkeleton />;
  if (data.attendance.error) return <WidgetError />;
  const players = (data.attendance.data?.players ?? []).filter((p) => p.trainingTotal > 0);
  if (players.length === 0) return <ChartEmpty>Zatím neproběhl žádný trénink.</ChartEmpty>;

  const worst = [...players].sort((a, b) => a.trainingPct - b.trainingPct).slice(0, rowsForHeight(height, ROW_PX.bar, 108));
  const teamPct = Math.round(
    players.reduce((s, p) => s + p.trainingAttended, 0) / Math.max(1, players.reduce((s, p) => s + p.trainingTotal, 0)) * 100,
  );

  return (
    <div className="space-y-3">
      <ChartHero value={`${teamPct} %`} note="docházka celého kádru" color={safeTeamColor(data.team.data)} />
      <HBarChart
        max={100}
        scale="quality"
        data={worst.map((p) => ({
          label: `${p.firstName} ${p.lastName}`,
          value: p.trainingPct,
          display: `${p.trainingPct} %`,
          href: `/hrac/${p.playerId}`,
        }))}
      />
      <div className="text-micro text-muted text-center">Nejhorší docházka v kádru.</div>
    </div>
  );
}

export function BestAttendanceWidget({ data, height }: WidgetProps) {
  if (data.attendance.loading) return <WidgetSkeleton />;
  if (data.attendance.error) return <WidgetError />;
  const players = (data.attendance.data?.players ?? []).filter((p) => p.trainingTotal > 0);
  if (players.length === 0) return <ChartEmpty>Zatím neproběhl žádný trénink.</ChartEmpty>;

  const best = [...players].sort((a, b) => b.trainingPct - a.trainingPct).slice(0, rowsForHeight(height, ROW_PX.bar, 28));

  return (
    <div className="space-y-3">
      <HBarChart
        max={100}
        scale="quality"
        data={best.map((p) => ({
          label: `${p.firstName} ${p.lastName}`,
          value: p.trainingPct,
          display: `${p.trainingPct} %`,
          href: `/hrac/${p.playerId}`,
        }))}
      />
      <div className="text-micro text-muted text-center">Kdo na trénink chodí nejpoctivěji.</div>
    </div>
  );
}

/**
 * Kdo nejvíc chybí v zápasech — jiná věc než docházka na trénink.
 * Vedle počtu zmeškaných ukazuje i nejčastější důvod.
 */
export function MostAbsentWidget({ data, height }: WidgetProps) {
  if (data.attendance.loading) return <WidgetSkeleton />;
  if (data.attendance.error) return <WidgetError />;
  const info = data.attendance.data;
  const players = (info?.players ?? []).filter((p) => p.matchesMissed > 0);
  if (players.length === 0) return <ChartEmpty>Nikdo zatím žádný zápas nevynechal.</ChartEmpty>;

  const REASON_LABELS: Record<string, string> = {
    injury: "zranění", suspension: "trest", excuse: "omluvenka",
    bench: "lavička", notNominated: "mimo nominaci",
  };
  const topReason = (b: Record<string, number>) => {
    const [key, count] = Object.entries(b).sort((a, z) => z[1] - a[1])[0] ?? [];
    return key && count ? `${REASON_LABELS[key] ?? key} ${count}×` : "";
  };

  const worst = [...players].sort((a, b) => b.matchesMissed - a.matchesMissed).slice(0, rowsForHeight(height, ROW_PX.bar, 28));

  return (
    <div className="space-y-3">
      <HBarChart
        max={info?.matchesAvailable || Math.max(...worst.map((p) => p.matchesMissed), 1)}
        data={worst.map((p) => ({
          label: `${p.firstName} ${p.lastName}${topReason(p.breakdown) ? ` · ${topReason(p.breakdown)}` : ""}`,
          value: p.matchesMissed,
          display: `${p.matchesMissed}×`,
          color: STATUS.critical,
          href: `/hrac/${p.playerId}`,
        }))}
      />
      <div className="text-micro text-muted text-center">
        Ze {info?.matchesAvailable ?? 0} zápasů sezóny.
      </div>
    </div>
  );
}

// ── Vybavení ────────────────────────────────────────────────────────────────

export function EquipmentWidget({ data, height }: WidgetProps) {
  if (data.equipment.loading) return <WidgetSkeleton rows={5} />;
  if (data.equipment.error) return <WidgetError />;
  const categories = data.equipment.data?.categories ?? [];
  if (categories.length === 0) return <ChartEmpty>Klub zatím nemá vybavení.</ChartEmpty>;

  // Nejopotřebovanější kusy — to je informace, kvůli které se sem člověk dívá.
  const worst = [...categories].sort((a, b) => a.condition - b.condition).slice(0, rowsForHeight(height, ROW_PX.bar, 32));

  return (
    <div className="space-y-3">
      <HBarChart
        max={100}
        scale="quality"
        data={worst.map((c) => ({
          label: `${c.label} · úroveň ${c.level}`,
          value: c.condition,
          display: `${Math.round(c.condition)} %`,
        }))}
      />
      <MoreLink href="/vybaveni">Detail vybavení →</MoreLink>
    </div>
  );
}

// ── Zaměstnanci ─────────────────────────────────────────────────────────────

const STAFF_ROLE_LABELS: Record<string, string> = {
  asistent: "Asistent", trener_mladeze: "Trenér mládeže", trener_brankaru: "Trenér brankářů",
  kondicni_trener: "Kondiční trenér", maser: "Masér", lekar: "Lékař", psycholog: "Psycholog",
  spravce_hriste: "Správce hřiště", skaut: "Skaut", obsluha: "Obsluha",
  sef_fanklubu: "Šéf fanklubu", ekonom: "Ekonom", team_manager: "Vedoucí mužstva", u21_coach: "Trenér U21",
};

export function StaffWidget({ data, height }: WidgetProps) {
  if (data.staff.loading) return <WidgetSkeleton />;
  if (data.staff.error) return <WidgetError />;
  const staff = (data.staff.data ?? []).filter((s) => s.role);
  if (staff.length === 0) return <ChartEmpty>Klub zatím nikoho nezaměstnává.</ChartEmpty>;

  const totalWage = staff.reduce((s, x) => s + (x.weeklyWage ?? 0), 0);

  return (
    <div className="space-y-3">
      <div className="-mx-4 sm:-mx-5">
        {staff.slice(0, rowsForHeight(height, ROW_PX.table, 60)).map((s) => (
          <ListRow key={s.id} dense
            title={<NameWithAside name={`${s.firstName} ${s.lastName}`} aside={STAFF_ROLE_LABELS[s.role ?? ""] ?? s.role} />}
            trailing={<span className="text-meta text-muted tabular-nums">{compactCZK(s.weeklyWage ?? 0)}</span>} />
        ))}
      </div>
      <div className="text-sm text-muted text-center">
        Mzdy zaměstnanců <span className="font-heading font-bold text-ink tabular-nums">{fullCZK(totalWage)}</span> týdně
      </div>
      <MoreLink href="/zamestnanci">Detail zaměstnanců →</MoreLink>
    </div>
  );
}

// ── Mládež ──────────────────────────────────────────────────────────────────

export function U21Widget({ data, height }: WidgetProps) {
  if (data.u21.loading) return <WidgetSkeleton />;
  if (data.u21.error) return <WidgetError />;
  const players = data.u21.data ?? [];
  if (players.length === 0) return <ChartEmpty>Mládežnický tým zatím nemáš.</ChartEmpty>;

  const top = [...players].sort((a, b) => b.overall_rating - a.overall_rating).slice(0, rowsForHeight(height, ROW_PX.bar, 32));

  return (
    <div className="space-y-3">
      <HBarChart
        max={100}
        scale="quality"
        data={top.map((p) => ({
          label: `${p.first_name} ${p.last_name} · ${p.age} let`,
          value: p.overall_rating,
          display: String(p.overall_rating),
          href: `/hrac/${p.id}`,
        }))}
      />
      <MoreLink href="/u21">Celá mládež →</MoreLink>
    </div>
  );
}

// ── Trofeje ─────────────────────────────────────────────────────────────────

export function TrophiesWidget({ data, height }: WidgetProps) {
  if (data.trophies.loading) return <WidgetSkeleton rows={2} />;
  if (data.trophies.error) return <WidgetError />;
  const trophies = data.trophies.data ?? [];
  if (trophies.length === 0) return <ChartEmpty>Vitrína zatím zeje prázdnotou.</ChartEmpty>;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
      {trophies.slice(0, rowsForHeight(height, ROW_PX.rich) * 3).map((t, i) => (
        <div key={i} className="bg-gray-50 rounded-soft p-2.5 text-center">
          <div className="text-2xl leading-none">{t.icon ?? "🏆"}</div>
          <div className="font-heading font-bold text-sm mt-1 truncate">{t.title ?? t.name ?? t.label ?? "Trofej"}</div>
          {(t.season ?? t.seasonNumber) != null && (
            <div className="text-micro text-muted">{t.season ?? t.seasonNumber}. sezóna</div>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Přestupy ────────────────────────────────────────────────────────────────

export function TransferOffersWidget({ data, height }: WidgetProps) {
  if (data.offers.loading) return <WidgetSkeleton />;
  if (data.offers.error) return <WidgetError />;
  const offers = (data.offers.data ?? []).filter((o) => o.status === "pending");
  if (offers.length === 0) return <ChartEmpty>Žádné nové nabídky na tvoje hráče.</ChartEmpty>;

  return (
    <div className="space-y-3">
      <div className="-mx-4 sm:-mx-5">
        {offers.slice(0, rowsForHeight(height, ROW_PX.table, 32)).map((o) => (
          <ListRow key={o.id} dense
            title={<NameWithAside name={o.playerName ?? o.player_name ?? "Hráč"} aside={o.from_team_name} />}
            trailing={
              <span className="text-meta font-bold text-ink tabular-nums">
                {compactCZK(o.offerAmount ?? o.offer_amount ?? 0)}
              </span>
            } />
        ))}
      </div>
      <MoreLink href="/prestupy">Zobrazit přestupy →</MoreLink>
    </div>
  );
}

export function WatchlistWidget({ data, height }: WidgetProps) {
  if (data.watchlist.loading) return <WidgetSkeleton />;
  if (data.watchlist.error) return <WidgetError />;
  const players = data.watchlist.data ?? [];
  if (players.length === 0) return <ChartEmpty>Nikoho zatím nesleduješ.</ChartEmpty>;

  return (
    <div className="space-y-3">
      <div className="-mx-4 sm:-mx-5">
        {players.slice(0, rowsForHeight(height, ROW_PX.table, 32)).map((p, i) => (
          // Hodnocení zůstává neutrální jako dřív: sledovaní hráči se mezi sebou neporovnávají.
          <ListRow key={p.playerId ?? p.id ?? i} dense href={p.playerId ? `/hrac/${p.playerId}` : undefined}
            title={<NameWithAside name={`${p.firstName} ${p.lastName}`} aside={p.teamName} />}
            trailing={<RatingPill value={p.overallRating ?? "-"} />} />
        ))}
      </div>
      <MoreLink href="/prestupy?tab=hledat&hledat=sledovani">Celý watchlist →</MoreLink>
    </div>
  );
}
