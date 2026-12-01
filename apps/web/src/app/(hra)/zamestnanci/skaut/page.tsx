"use client";

/**
 * Skaut: úkoly (oblastní hledání, sledování soupeře, hráči) a hlášení.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTeam } from "@/context/team-context";
import { apiFetch, apiAction } from "@/lib/api";
import { Button, SectionLabel, PositionBadge, useConfirm, ListCard, ListRow, ListEmpty, StatusChip, PageLoading, ChoiceGroup } from "@/components/ui";
import { FaceAvatar } from "@/components/players/face-avatar";
import { PlayerBrowseTable, type BrowseRow } from "@/components/players/PlayerBrowseTable";
import { bestTextOn, readableOnLight } from "@/lib/team-color";
import { ScoutReportSheet, daysLeft, type ScoutReport } from "@/components/scouting/ScoutReportSheet";
import { ratingText } from "@/components/scouting/WillingnessBadge";
import {
  SCOUT_POSITION_LABELS, SCOUT_POSITIONS, SCOUT_REPORT_STATUS_LABELS, SCOUT_YOUTH_AGE_MAX,
  SCOUT_LEAGUE_WEEKLY_COST, type ScoutPosition, type ScoutAssignmentType,
} from "@okresni-masina/shared";
import { formatKc } from "@/lib/format";
import { choiceClass } from "@/components/ui/choice";

interface Assignment {
  id: string;
  staff_id?: string | null;
  assignment_type?: ScoutAssignmentType;
  target_player_id?: string | null;
  target_team_id?: string | null;
  target_match_id?: string | null;
  target_league_id?: string | null;
  targetPlayerName?: string | null;
  targetTeamName?: string | null;
  targetLeagueName?: string | null;
  result_data?: string | null;
  position: ScoutPosition | null;
  /** Posty, které skaut hledá; null = kdokoli. */
  positions: ScoutPosition[] | null;
  age_min: number;
  age_max: number;
  radius_km: number;
  weekly_cost: number;
  weeks_total: number;
  weeks_worked: number;
  reports_sent: number;
  clubs_visited: number;
  revisit_report_id: string | null;
}

interface ScoutItem {
  id: string;
  name: string;
  avatar?: Record<string, unknown>;
  eff: number;
  /** Hlavní úkol (oblast, liga, soupeř). Sledovaní hráči jsou zvlášť v playerMissions. */
  assignment: Assignment | null;
  playerMissions?: Assignment[];
}

interface OpponentItem {
  id: string;
  name: string;
  city: string | null;
}

interface ScoutData {
  scout: { id: string; name: string; eff: number } | null;
  assignment: Assignment | null;
  scouts?: ScoutItem[];
  opponents?: OpponentItem[];
  leagues?: {
    senior: { id: string; name: string } | null;
    u21: { id: string; name: string } | null;
  };
  maxScouts?: number;
  coachLicence?: number;
  lastAssignment: (Assignment & { status: string; end_reason: string | null }) | null;
  options: {
    radiusTiers: Array<{ km: number; label: string; weeklyCost: number }>;
    weeks: number[];
    ageMin: number;
    ageMax: number;
    youthAgeMax: number;
  };
  reports: ScoutReport[];
  pastReports: ScoutReport[];
}


/** České tvary počtu: 1 klub, 2–4 kluby, 5+ klubů. */
function plural(n: number, one: string, few: string, many: string): string {
  return `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
}

/** Obličej skauta; bez avataru šedý kruh, ať se nic nerozjede. */
function ScoutFace({ avatar, size }: { avatar?: Record<string, unknown>; size: number }) {
  return avatar && Object.keys(avatar).length > 2
    ? <FaceAvatar faceConfig={avatar} size={size} className="rounded-full shrink-0 bg-white" />
    : <div className="rounded-full bg-gray-100 shrink-0" style={{ width: size, height: size }} />;
}

const POSITIONS = ["GK", "DEF", "MID", "FWD"] as const;
type Position = typeof POSITIONS[number];

/** Rozmezí odhadu („48–55“), u shody jedno číslo. */
function rangeText(lo: number, hi: number): string {
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

/** Hlášení o jednom hráči od víc skautů: řádek bere nejnovější, skauty vypíše všechny. */
interface PlayerReports { latest: ScoutReport; scouts: string[] }

function groupByPlayer(reports: ScoutReport[]): PlayerReports[] {
  const groups = new Map<string, PlayerReports>();
  // API řadí od nejnovějšího, první hlášení hráče je tedy to aktuální.
  for (const r of reports) {
    const key = r.gamePlayerId ?? r.freeAgentId ?? `${r.firstName} ${r.lastName}|${r.clubName ?? ""}`;
    const group = groups.get(key) ?? { latest: r, scouts: [] };
    const scout = r.scoutName ?? "";
    if (!group.scouts.includes(scout)) group.scouts.push(scout);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Hlášení jako řádek sdílené tabulky hráčů (stejná jako v Přestupech). */
function reportToRow({ latest: r, scouts }: PlayerReports, onOpen: () => void): BrowseRow {
  const live = r.status === "active" || r.status === "negotiating";
  const position: Position = (POSITIONS as readonly string[]).includes(r.position) ? r.position as Position : "MID";
  // Hráč z ligy má veřejné hodnocení a dovednosti jako v kádru svého klubu, ostatní jen odhad skauta.
  const game = r.game ?? null;
  return {
    // Hráč ve hře: klik na řádek vede na jeho profil jako v ostatních tabulkách hráčů.
    // Ostatní profil nemají, klik otevře hlášení.
    id: r.gamePlayerId ?? r.id,
    firstName: r.firstName,
    lastName: r.lastName,
    age: r.age,
    position,
    rating: game ? game.rating : Math.round((r.ratingLo + r.ratingHi) / 2),
    ratingText: game ? undefined : rangeText(r.ratingLo, r.ratingHi),
    skills: game ? game.skills : {},
    avatar: r.avatar,
    club: game?.clubId && game.clubName ? { id: game.clubId, name: game.clubName } : null,
    clubLabel: r.source === "free_agent" ? `volný hráč, okres ${r.district}` : [r.clubName, r.clubCity && r.clubCity !== r.clubName ? r.clubCity : null].filter(Boolean).join(", ") || "neznámý klub",
    potential: r.potentialLo != null && r.potentialHi != null ? rangeText(r.potentialLo, r.potentialHi) : null,
    scout: scouts.map((n) => n || "bývalý skaut").join(", "),
    tag: live
      ? <StatusChip tone="ok">{r.status === "active" ? `Platí ${daysLeft(r.expiresAt)} d` : SCOUT_REPORT_STATUS_LABELS[r.status]}</StatusChip>
      : <span className="text-meta text-muted">{SCOUT_REPORT_STATUS_LABELS[r.status]}</span>,
    onOpen: r.gamePlayerId ? undefined : onOpen,
    action: <Button variant="secondary" size="sm" onClick={onOpen}>Hlášení</Button>,
  };
}

function ReportRow({ r, onOpen }: { r: ScoutReport; onOpen: () => void }) {
  const live = r.status === "active" || r.status === "negotiating";
  return (
    <ListRow onClick={onOpen} tone={live ? "new" : undefined}
      leading={Object.keys(r.avatar ?? {}).length > 0
        ? <FaceAvatar faceConfig={r.avatar} size={30} className="rounded-full" />
        : <span className="w-9 h-9 rounded-full bg-surface-3" />}
      title={<>{r.firstName} {r.lastName}<span className="ml-2 align-middle"><PositionBadge position={r.position as "GK" | "DEF" | "MID" | "FWD"} /></span></>}
      meta={[`hod. ${ratingText(r.ratingLo, r.ratingHi)}`, `${r.age} let`,
        r.source === "free_agent" ? `volný hráč, okres ${r.district}` : r.clubName, `${r.distanceKm} km`].join(" · ")}
      trailing={live
        ? <StatusChip tone="ok">{r.status === "active" ? `Platí ${daysLeft(r.expiresAt)} d` : SCOUT_REPORT_STATUS_LABELS[r.status]}</StatusChip>
        : <span className="text-meta text-muted whitespace-nowrap">{SCOUT_REPORT_STATUS_LABELS[r.status]}</span>} />
  );
}

export default function ScoutPage() {
  const { teamId, primaryColor } = useTeam();
  const [reportScout, setReportScout] = useState<string>("all");
  const { confirm, dialog } = useConfirm({ sheet: true });
  const [data, setData] = useState<ScoutData | null>(null);
  const [loading, setLoading] = useState(true);
  const [openReport, setOpenReport] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [selectedScoutId, setSelectedScoutId] = useState<string | null>(null);
  const [missionTab, setMissionTab] = useState<"u21_league" | "league" | "area" | "match">("u21_league");
  const [targetTeamId, setTargetTeamId] = useState<string>("");

  // Formulář úkolu - hledání
  // Prázdný výběr = kdokoli.
  const [positions, setPositions] = useState<ScoutPosition[]>([]);
  const togglePosition = (p: ScoutPosition) =>
    setPositions((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  const [ageMin, setAgeMin] = useState(18);
  const [ageMax, setAgeMax] = useState(30);
  const [radius, setRadius] = useState(30);
  const [weeks, setWeeks] = useState(4);

  const load = useCallback(async () => {
    if (!teamId) return;
    try {
      const res = await apiFetch<ScoutData>(`/api/teams/${teamId}/scout`);
      setData(res);
      if (res.opponents && res.opponents.length > 0 && !targetTeamId) {
        setTargetTeamId(res.opponents[0].id);
      }
      if (!res.leagues?.u21 && missionTab === "u21_league") {
        setMissionTab(res.leagues?.senior ? "league" : "area");
      }
    } catch (e) {
      console.error("Načtení skauta selhalo:", e);
    } finally {
      setLoading(false);
    }
  }, [teamId, targetTeamId, missionTab]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const sid = urlParams.get("scoutId");
    if (sid) setSelectedScoutId(sid);
    const rep = urlParams.get("hlaseni");
    if (rep) setOpenReport(rep);
  }, []);

  const reportPlayers = useMemo(() => groupByPlayer(data?.reports ?? []), [data]);
  // Skauti s počtem hráčů, o kterých psali („" = skaut, který už u klubu není).
  const reportScouts = useMemo(() => {
    const names = new Map<string, number>();
    for (const p of reportPlayers) for (const n of p.scouts) names.set(n, (names.get(n) ?? 0) + 1);
    return [...names.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "cs")));
  }, [reportPlayers]);

  if (loading && !data) return <PageLoading />;
  if (!data || !teamId) return <div className="p-6 text-center text-muted">Skauta se nepodařilo načíst.</div>;

  const clubColor = primaryColor || "#2D5F2D";
  const clubColorText = bestTextOn(clubColor) === "light" ? "text-white border border-transparent" : "text-ink border border-line";
  const scoutsList: ScoutItem[] = data.scouts && data.scouts.length > 0
    ? data.scouts
    : (data.scout ? [{ id: data.scout.id, name: data.scout.name, eff: data.scout.eff, assignment: data.assignment }] : []);

  const currentScout = scoutsList.find((s) => s.id === selectedScoutId) ?? scoutsList[0] ?? null;
  const a = currentScout?.assignment ?? null;
  const watchedPlayers = currentScout?.playerMissions ?? [];

  const tier = data.options.radiusTiers.find((t) => t.km === radius) ?? data.options.radiusTiers[0];
  const youth = ageMax <= SCOUT_YOUTH_AGE_MAX;

  const startLeague = async (type: "u21_league" | "league") => {
    if (!currentScout) return;
    const leagueObj = type === "u21_league" ? data.leagues?.u21 : data.leagues?.senior;
    if (!leagueObj) return;

    const leagueName = leagueObj.name;
    const isU21 = type === "u21_league";
    const totalCost = SCOUT_LEAGUE_WEEKLY_COST * weeks;

    const ok = await confirm({
      title: isU21 ? "Vyslat skauta na U21 ligu?" : "Vyslat skauta na naši ligu?",
      description: `${currentScout.name} bude objíždět zápasy soutěže ${leagueName} a hledat ${isU21 ? "mladé talenty soupeřů" : "vytipované hráče"}.`,
      details: [
        { label: "Soutěž", value: leagueName, color: "text-ink font-bold" },
        { label: "Délka mise", value: `${weeks} ${plural(weeks, "týden", "týdny", "týdnů")}`, color: "text-ink" },
        { label: "Cestovné", value: `${formatKc(SCOUT_LEAGUE_WEEKLY_COST)} / týden`, color: "text-card-red" },
        { label: "Celkem za misi", value: formatKc(totalCost), color: "text-ink font-bold" },
        { label: "Hlášení", value: "Každé pondělí (nejvýš 1 hlášení)", color: "text-pitch-600 font-bold" },
      ],
      confirmLabel: `Vyslat skauta na ${weeks} ${plural(weeks, "týden", "týdny", "týdnů")}`,
    });
    if (!ok) return;

    if (await apiAction(apiFetch(`/api/teams/${teamId}/scout/assignment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        staffId: currentScout.id,
        assignmentType: type,
        targetLeagueId: leagueObj.id,
        positions,
        weeks,
      }),
    }), "Úkol se nepodařilo zadat")) await load();
  };

  const startArea = async () => {
    if (!currentScout) return;
    if (await apiAction(apiFetch(`/api/teams/${teamId}/scout/assignment`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        staffId: currentScout.id,
        assignmentType: "area",
        positions,
        ageMin,
        ageMax,
        radiusKm: radius,
        weeks,
      }),
    }), "Úkol se nepodařilo zadat")) await load();
  };

  const startMatch = async () => {
    if (!currentScout || !targetTeamId) return;
    const opp = data.opponents?.find((o) => o.id === targetTeamId);
    const ok = await confirm({
      title: "Vyslat skauta na rozbor soupeře?",
      description: `${currentScout.name} provede taktickou analýzu týmu ${opp?.name ?? "soupeře"}.`,
      details: [
        { label: "Cena", value: "−500 Kč", color: "text-card-red" },
        { label: "Doba mise", value: "2 dny", color: "text-ink" },
        { label: "Zápasový bonus", value: "+2 technika, +3 morálka", color: "text-pitch-600 font-bold" },
      ],
      confirmLabel: "Vyslat (500 Kč)",
    });
    if (!ok) return;
    if (await apiAction(apiFetch(`/api/teams/${teamId}/scout/assignment`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        staffId: currentScout.id,
        assignmentType: "match",
        targetTeamId,
      }),
    }), "Úkol se nepodařilo zadat")) await load();
  };

  const stop = async () => {
    if (!currentScout) return;
    const ok = await confirm({
      title: "Ukončit úkol?",
      description: "Skaut se vrátí domů. Za odjeté období se peníze nevracejí, dosavadní hlášení ti zůstanou.",
      confirmLabel: "Ukončit",
      variant: "danger",
    });
    if (!ok) return;
    if (await apiAction(apiFetch(`/api/teams/${teamId}/scout/assignment?staffId=${currentScout.id}`, { method: "DELETE" }), "Úkol se nepodařilo ukončit")) await load();
  };

  const stopWatching = async (mission: Assignment) => {
    const ok = await confirm({
      title: "Zrušit sledování?",
      description: `Skaut přestane sledovat hráče ${mission.targetPlayerName ?? ""}. Cestovné se platí až za hotové hlášení, takže teď nic nezaplatíš.`,
      confirmLabel: "Zrušit sledování",
      variant: "danger",
    });
    if (!ok) return;
    if (await apiAction(apiFetch(`/api/teams/${teamId}/scout/assignment?assignmentId=${mission.id}`, { method: "DELETE" }), "Sledování se nepodařilo zrušit")) await load();
  };

  return (
    // Stránka je široká kvůli tabulce hlášení; úkoly skautů zůstávají v užším sloupci.
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-5">
      <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <Link href="/zamestnanci" className="inline-flex items-center gap-1 text-sm font-heading font-bold text-muted hover:text-pitch-500">
          ← Zaměstnanci
        </Link>
        {scoutsList.length > 0 && (
          <div className="text-xs text-muted font-heading">
            Skautů v klubu: <strong>{scoutsList.length}/{data.maxScouts ?? 2}</strong>
          </div>
        )}
      </div>

      {scoutsList.length === 0 ? (
        <div className="card p-6 text-center space-y-3">
          <div className="font-heading font-bold text-lg">Nemáš žádného skauta</div>
          <p className="text-sm text-muted">Skaut jezdí po okolí, hledá hráče a analyzuje soupeře. Najmi ho v Zaměstnancích.</p>
          <Link href="/zamestnanci?tab=market" className="btn btn-primary inline-block">Najmout skauta</Link>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Přepínač mezi skauty při více než jednom skautovi */}
          {scoutsList.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-micro uppercase font-heading font-bold text-muted tracking-wide">
                Vyber skauta ({scoutsList.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {scoutsList.map((s) => {
                  const isSel = s.id === currentScout?.id;
                  const hasAsgn = !!s.assignment;
                  const watching = s.playerMissions?.length ?? 0;
                  let statusLabel = watching > 0 ? `Volný · sleduje ${plural(watching, "hráče", "hráče", "hráčů")}` : "Volný";
                  if (s.assignment) {
                    if (s.assignment.assignment_type === "player") {
                      statusLabel = `Hráč: ${s.assignment.targetPlayerName ?? "v terénu"}`;
                    } else if (s.assignment.assignment_type === "match") {
                      statusLabel = `Soupeř: ${s.assignment.targetTeamName ?? "rozbor"}`;
                    } else if (s.assignment.assignment_type === "u21_league") {
                      statusLabel = `U21 liga (${s.assignment.weeks_worked}/${s.assignment.weeks_total} týd)`;
                    } else if (s.assignment.assignment_type === "league") {
                      statusLabel = `Naše liga (${s.assignment.weeks_worked}/${s.assignment.weeks_total} týd)`;
                    } else {
                      statusLabel = `Oblast (${s.assignment.weeks_worked}/${s.assignment.weeks_total} týd)`;
                    }
                  }
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedScoutId(s.id)}
                      className={`p-3 rounded-xl border-2 text-left transition-all flex items-center justify-between ${
                        isSel
                          ? "border-pitch-500 bg-pitch-50/50 shadow-xs"
                          : "border-gray-100 bg-white hover:border-gray-200"
                      }`}
                    >
                      <ScoutFace avatar={s.avatar} size={40} />
                      <div className="min-w-0 flex-1 ml-2.5">
                        <div className="font-heading font-bold text-base truncate">{s.name}</div>
                        <div className={`text-xs font-heading ${hasAsgn ? "text-pitch-600 font-bold" : "text-muted"}`}>
                          {hasAsgn ? "● " : "○ "}{statusLabel}
                        </div>
                      </div>
                      <div className="font-heading font-bold text-lg tabular-nums shrink-0 ml-2">
                        {s.eff}<span className="text-xs text-muted">/20</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Hlavička aktuálního skauta (pokud je jen jeden) */}
          {scoutsList.length === 1 && currentScout && (
            <div className="card p-4 space-y-1">
              <div className="flex items-center justify-between gap-3">
                <ScoutFace avatar={currentScout.avatar} size={52} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-muted font-heading uppercase tracking-wider">Skaut</div>
                  <div className="font-heading font-bold text-lg truncate">{currentScout.name}</div>
                </div>
                <div className="font-heading font-bold text-xl tabular-nums shrink-0">{currentScout.eff}<span className="text-sm text-muted">/20</span></div>
              </div>
              <div className="text-sm text-muted">Čím lepší skaut, tím víc klubů objede a tím přesněji hráče i soupeře odhadne.</div>
            </div>
          )}
        </div>
      )}

      {currentScout && a && (
        <div className="card p-4 space-y-3">
          {a.assignment_type === "u21_league" || a.assignment_type === "league" ? (
            <>
              <div className="flex items-center justify-between">
                <SectionLabel>
                  {a.assignment_type === "u21_league" ? "Na úkolu: Skautování U21 ligy" : "Na úkolu: Skautování naší ligy"}
                </SectionLabel>
                <span className="text-xs bg-pitch-50 text-pitch-700 font-heading font-bold px-2 py-0.5 rounded">
                  {a.assignment_type === "u21_league" ? "🌟 U21 liga" : "🏆 Naše liga"}
                </span>
              </div>
              <div className="text-base font-heading font-bold">
                Soutěž: {a.targetLeagueName ?? (a.assignment_type === "u21_league" ? "Dorostenecká U21 liga" : "Ligová soutěž")}
              </div>
              <div className="text-sm">
                <span className="text-muted">Hledá: </span>
                <span className="font-heading font-bold">
                  {a.positions && a.positions.length > 0 ? a.positions.map((p) => SCOUT_POSITION_LABELS[p]).join(", ") : "Všechny posty"}
                </span>
                {a.assignment_type === "u21_league" && <span className="text-muted"> (dorostenci 16–21 let)</span>}
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-white/70 border border-gray-100 p-2">
                  <div className="font-heading font-bold text-lg tabular-nums">{a.weeks_worked}/{a.weeks_total}</div>
                  <div className="text-sm text-muted">týdnů</div>
                </div>
                <div className="rounded-xl bg-white/70 border border-gray-100 p-2">
                  <div className="font-heading font-bold text-lg tabular-nums">{a.clubs_visited}</div>
                  <div className="text-sm text-muted">týmů shlédnuto</div>
                </div>
                <div className="rounded-xl bg-white/70 border border-gray-100 p-2">
                  <div className="font-heading font-bold text-lg tabular-nums">{a.reports_sent}</div>
                  <div className="text-sm text-muted">hlášení</div>
                </div>
              </div>
              <div className="text-sm text-muted">
                {a.assignment_type === "u21_league"
                  ? "Skaut jezdí na zápasy U21 ligy a v pondělí pošle zprávu o největším talentu soupeřů včetně odhadu jeho stropu."
                  : "Skaut jezdí na ligové zápasy soupeřů a v pondělí pošle zprávu o vybraném hráči včetně odhadu hodnocení."}
                {" "}Nabídku na přestup pak pošleš z profilu hráče. Cestovné {formatKc(a.weekly_cost || SCOUT_LEAGUE_WEEKLY_COST)} týdně se strhává v pondělí po odvedené práci.
              </div>
              <button onClick={stop} className="btn btn-danger btn-md w-full">
                Ukončit úkol
              </button>
            </>
          ) : a.assignment_type === "player" ? (
            <>
              <div className="flex items-center justify-between">
                <SectionLabel>Na úkolu: Sledování hráče</SectionLabel>
                <span className="text-xs bg-pitch-50 text-pitch-700 font-heading font-bold px-2 py-0.5 rounded">V terénu</span>
              </div>
              <div className="text-base font-heading font-bold">
                Cíl: {a.targetPlayerName ?? "Konkrétní hráč"}
              </div>
              <div className="text-sm text-muted">
                Skaut se na hráče podívá dvakrát. Mise trvá 2 dny, pak dorazí hlášení s odhadem hodnocení, u mladých do 21 let i stropu, a s povahou hráče. Nabídku na přestup mu pošleš z jeho profilu.
              </div>
              <button onClick={stop} className="btn btn-danger btn-md w-full">
                Ukončit úkol
              </button>
            </>
          ) : a.assignment_type === "match" ? (
            <>
              <div className="flex items-center justify-between">
                <SectionLabel>Na úkolu: Taktický rozbor soupeře</SectionLabel>
                <span className="text-xs bg-pitch-50 text-pitch-700 font-heading font-bold px-2 py-0.5 rounded">Taktická příprava</span>
              </div>
              <div className="text-base font-heading font-bold">
                Soupeř: {a.targetTeamName ?? "Ligový tým"}
              </div>
              <div className="text-sm text-muted">
                Skaut sleduje hru a rozestavení soupeře. Připravuje taktické pokyny, které tvému týmu poskytnou bonus (+2 k technice, +3 k morálce) pro vzájemný zápas na 14 dní.
              </div>
              <button onClick={stop} className="btn btn-danger btn-md w-full">
                Ukončit úkol
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <SectionLabel>{a.age_max <= SCOUT_YOUTH_AGE_MAX ? "Na úkolu: Talenty U21" : "Na úkolu: Oblastní hledání"}</SectionLabel>
                <span className="text-xs bg-pitch-50 text-pitch-700 font-heading font-bold px-2 py-0.5 rounded">
                  {a.age_max <= SCOUT_YOUTH_AGE_MAX ? "🌟 Talenty U21" : "V terénu"}
                </span>
              </div>
              <div className="text-base">
                <span className="font-heading font-bold">
                  {a.positions && a.positions.length > 0 ? a.positions.map((p) => SCOUT_POSITION_LABELS[p]).join(", ") : "Kdokoli"}
                </span>
                , {a.age_min}–{a.age_max} let, okruh {a.radius_km} km
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-white/70 border border-gray-100 p-2">
                  <div className="font-heading font-bold text-lg tabular-nums">{a.weeks_worked}/{a.weeks_total}</div>
                  <div className="text-sm text-muted">týdnů</div>
                </div>
                <div className="rounded-xl bg-white/70 border border-gray-100 p-2">
                  <div className="font-heading font-bold text-lg tabular-nums">{a.clubs_visited}</div>
                  <div className="text-sm text-muted">klubů</div>
                </div>
                <div className="rounded-xl bg-white/70 border border-gray-100 p-2">
                  <div className="font-heading font-bold text-lg tabular-nums">{a.reports_sent}</div>
                  <div className="text-sm text-muted">hlášení</div>
                </div>
              </div>
              <div className="text-sm text-muted">
                Jezdí každý týden a v pondělí ti napíše. Cestovné {formatKc(a.weekly_cost)} týdně se strhává v pondělí.
                {a.age_max <= SCOUT_YOUTH_AGE_MAX ? " Mladé hlásí podle toho, kam to můžou dotáhnout." : ""}
              </div>
              <button onClick={stop} className="btn btn-danger btn-md w-full">
                Ukončit úkol
              </button>
            </>
          )}
        </div>
      )}

      {currentScout && (
        <ListCard title="Sledovaní hráči" count={watchedPlayers.length}>
          {watchedPlayers.length === 0 && (
            <ListEmpty icon="👀">{currentScout.name} teď nikoho nesleduje. Otevři profil hráče kdekoli ve hře a klikni na <strong>Poslat skauta</strong>.</ListEmpty>
          )}
          {watchedPlayers.map((m) => (
            <ListRow key={m.id}
              title={m.target_player_id
                ? <Link href={`/hrac/${m.target_player_id}`} className="hover:text-pitch-600">{m.targetPlayerName ?? "Hráč"}</Link>
                : (m.targetPlayerName ?? "Hráč")}
              meta={`Hlášení do 2 dnů · cestovné ${formatKc(m.weekly_cost || 500)}`}
              trailing={
                <button type="button" onClick={() => stopWatching(m)}
                  className="btn btn-danger btn-sm">
                  Zrušit
                </button>
              } />
          ))}
          <p className="px-4 py-3 border-t border-line text-meta text-muted">
            Sledovat můžeš kolik hráčů chceš najednou, i když je skaut na jiném úkolu. Za každého zaplatíš jedno cestovné 500 Kč, až hlášení dorazí.
          </p>
        </ListCard>
      )}

      {currentScout && !a && (
        <div className="card p-4 space-y-4">
          <div className="flex items-center justify-between">
            <SectionLabel>Nový úkol pro: {currentScout.name}</SectionLabel>
            <span className="text-xs bg-gray-100 text-muted font-heading font-bold px-2 py-0.5 rounded">Volný</span>
          </div>

          {/* Přepínač typu mise */}
          <div className="flex flex-wrap gap-2 border-b border-gray-100 pb-3">
            <button
              type="button"
              onClick={() => { setMissionTab("u21_league"); setPositions([]); }}
              className={`px-3 py-1.5 text-sm font-heading font-bold ${choiceClass(missionTab === "u21_league")}`}
            >
              🌟 U21 liga {data.leagues?.u21 ? `(${data.leagues.u21.name})` : ""}
            </button>
            <button
              type="button"
              onClick={() => { setMissionTab("league"); setPositions([]); }}
              className={`px-3 py-1.5 text-sm font-heading font-bold ${choiceClass(missionTab === "league")}`}
            >
              🏆 Naše liga {data.leagues?.senior ? `(${data.leagues.senior.name})` : ""}
            </button>
            <button
              type="button"
              onClick={() => { setMissionTab("area"); setAgeMin(18); setAgeMax(32); }}
              className={`px-3 py-1.5 text-sm font-heading font-bold ${choiceClass(missionTab === "area")}`}
            >
              🌍 Okolní vesnice
            </button>
            <button
              type="button"
              onClick={() => setMissionTab("match")}
              className={`px-3 py-1.5 text-sm font-heading font-bold ${choiceClass(missionTab === "match")}`}
            >
              ⚽ Sledování soupeře
            </button>
          </div>

          {missionTab === "u21_league" && (
            <div className="space-y-4">
              {data.leagues?.u21 ? (
                <>
                  <div className="p-3.5 rounded-xl bg-pitch-50 border border-pitch-200/80 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs uppercase font-heading font-bold text-pitch-700">Dorostenecká soutěž</span>
                      <span className="text-xs bg-pitch-500 text-white font-heading font-bold px-2 py-0.5 rounded">Reální mladíci</span>
                    </div>
                    <div className="font-heading font-bold text-base text-ink">
                      {data.leagues.u21.name}
                    </div>
                    <p className="text-sm text-pitch-900">
                      Skaut objíždí zápasy a tréninky soupeřů v naší dorostenecké U21 lize. Sleduje reálné mladé hráče do 21 let a hodnotí jejich <strong>strop a potenciál růstu</strong>. V pondělí pošle zprávu o největším talentu, nabídku na přestup pak pošleš z profilu hráče.
                    </p>
                  </div>

                  <div>
                    <div className="text-sm text-muted font-heading uppercase mb-1.5">Koho hledat</div>
                    <div className="text-sm text-muted mb-1.5">Můžeš zaškrtnout víc postů nebo nechat všechny.</div>
                    <ChoiceGroup ariaLabel="Posty" multiple size="sm" value={positions.length === 0 ? ["all"] : positions}
                      onChange={(v) => (v === "all" ? setPositions([]) : togglePosition(v as typeof SCOUT_POSITIONS[number]))}
                      options={[{ value: "all", label: "Všechny posty" }, ...SCOUT_POSITIONS.map((p) => ({ value: p as string, label: SCOUT_POSITION_LABELS[p] }))]} />
                  </div>

                  <div>
                    <div className="text-sm text-muted font-heading uppercase mb-1.5">Jak dlouho sledovat soutěž</div>
                    <ChoiceGroup ariaLabel="Jak dlouho" size="sm" value={String(weeks)} onChange={(v) => setWeeks(Number(v))}
                      options={data.options.weeks.map((w) => ({ value: String(w), label: plural(w, "týden", "týdny", "týdnů") }))} />
                  </div>

                  <div className="rounded-xl bg-white/70 border border-gray-100 p-3 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Cestovné za týden:</span>
                      <span className="font-heading font-bold tabular-nums text-ink">{formatKc(SCOUT_LEAGUE_WEEKLY_COST)}</span>
                    </div>
                    <div className="flex items-center justify-between border-t border-gray-100 pt-1.5">
                      <span className="text-muted">Celkem za {weeks} {plural(weeks, "týden", "týdny", "týdnů")}:</span>
                      <span className="font-heading font-bold tabular-nums text-ink">{formatKc(SCOUT_LEAGUE_WEEKLY_COST * weeks)}</span>
                    </div>
                    <div className="text-xs text-muted pt-1">
                      Cestovné ({formatKc(SCOUT_LEAGUE_WEEKLY_COST)} / týden) se strhává každé pondělí po odvedené práci, i když skaut zrovna nikoho nenajde.
                    </div>
                  </div>

                  <button
                    onClick={() => startLeague("u21_league")}
                    className="w-full py-3 rounded-xl font-heading font-bold bg-pitch-500 text-white hover:bg-pitch-600 transition-colors shadow-xs"
                  >
                    Vyslat skauta na U21 ligu ({formatKc(SCOUT_LEAGUE_WEEKLY_COST * weeks)})
                  </button>
                </>
              ) : (
                <div className="p-4 rounded-xl bg-surface text-center space-y-2">
                  <div className="font-heading font-bold text-base">Klub zatím nehraje žádnou U21 soutěž</div>
                  <p className="text-sm text-muted">
                    Pro skautování U21 ligy potřebuje klub zařazení dorosteneckého týmu do ligové soutěže. Zkus zatím hledání v okolních vesnicích nebo naši seniorskou ligu.
                  </p>
                </div>
              )}
            </div>
          )}

          {missionTab === "league" && (
            <div className="space-y-4">
              {data.leagues?.senior ? (
                <>
                  <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200/80 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs uppercase font-heading font-bold text-amber-800">Soutěž dospělých</span>
                      <span className="text-xs bg-amber-600 text-white font-heading font-bold px-2 py-0.5 rounded">Ligoví soupeři</span>
                    </div>
                    <div className="font-heading font-bold text-base text-ink">
                      {data.leagues.senior.name}
                    </div>
                    <p className="text-sm text-amber-950">
                      Skaut objíždí zápasy naší soutěže a sleduje hráče v kádrech soupeřů. Vytipuje posily a odhadne jejich kvalitu, nabídku na přestup pak pošleš z profilu hráče.
                    </p>
                  </div>

                  <div>
                    <div className="text-sm text-muted font-heading uppercase mb-1.5">Koho hledat</div>
                    <div className="text-sm text-muted mb-1.5">Můžeš zaškrtnout víc postů nebo nechat všechny.</div>
                    <ChoiceGroup ariaLabel="Posty" multiple size="sm" value={positions.length === 0 ? ["all"] : positions}
                      onChange={(v) => (v === "all" ? setPositions([]) : togglePosition(v as typeof SCOUT_POSITIONS[number]))}
                      options={[{ value: "all", label: "Všechny posty" }, ...SCOUT_POSITIONS.map((p) => ({ value: p as string, label: SCOUT_POSITION_LABELS[p] }))]} />
                  </div>

                  <div>
                    <div className="text-sm text-muted font-heading uppercase mb-1.5">Jak dlouho sledovat soutěž</div>
                    <ChoiceGroup ariaLabel="Jak dlouho" size="sm" value={String(weeks)} onChange={(v) => setWeeks(Number(v))}
                      options={data.options.weeks.map((w) => ({ value: String(w), label: plural(w, "týden", "týdny", "týdnů") }))} />
                  </div>

                  <div className="rounded-xl bg-white/70 border border-gray-100 p-3 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Cestovné za týden:</span>
                      <span className="font-heading font-bold tabular-nums text-ink">{formatKc(SCOUT_LEAGUE_WEEKLY_COST)}</span>
                    </div>
                    <div className="flex items-center justify-between border-t border-gray-100 pt-1.5">
                      <span className="text-muted">Celkem za {weeks} {plural(weeks, "týden", "týdny", "týdnů")}:</span>
                      <span className="font-heading font-bold tabular-nums text-ink">{formatKc(SCOUT_LEAGUE_WEEKLY_COST * weeks)}</span>
                    </div>
                    <div className="text-xs text-muted pt-1">
                      Cestovné ({formatKc(SCOUT_LEAGUE_WEEKLY_COST)} / týden) se strhává každé pondělí po odvedené práci, i když skaut zrovna nikoho nenajde.
                    </div>
                  </div>

                  <button
                    onClick={() => startLeague("league")}
                    className="w-full py-3 rounded-xl font-heading font-bold bg-pitch-500 text-white hover:bg-pitch-600 transition-colors shadow-xs"
                  >
                    Vyslat skauta na naši ligu ({formatKc(SCOUT_LEAGUE_WEEKLY_COST * weeks)})
                  </button>
                </>
              ) : (
                <div className="p-4 rounded-xl bg-surface text-center space-y-2">
                  <div className="font-heading font-bold text-base">Klub nemá přiřazenou ligovou soutěž</div>
                  <p className="text-sm text-muted">
                    Zkus zatím oblastní hledání v okolních vesnicích.
                  </p>
                </div>
              )}
            </div>
          )}

          {missionTab === "area" && (
            <div className="space-y-4">
              <div>
                <div className="text-sm text-muted font-heading uppercase mb-1.5">Koho hledat</div>
                <div className="text-sm text-muted mb-1.5">Můžeš zaškrtnout víc postů.</div>
                <ChoiceGroup ariaLabel="Posty" multiple size="sm" value={positions.length === 0 ? ["all"] : positions}
                  onChange={(v) => (v === "all" ? setPositions([]) : togglePosition(v as typeof SCOUT_POSITIONS[number]))}
                  options={[{ value: "all", label: "Kdokoli" }, ...SCOUT_POSITIONS.map((p) => ({ value: p as string, label: SCOUT_POSITION_LABELS[p] }))]} />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <div className="text-sm text-muted font-heading uppercase">Věk hráčů</div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => { setAgeMin(16); setAgeMax(21); }}
                      className={`text-xs px-2.5 py-1 font-heading font-bold ${choiceClass(ageMax <= 21)}`}
                    >
                      🌟 Jen talenty U21 (16–21)
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAgeMin(16); setAgeMax(35); }}
                      className={`text-xs px-2.5 py-1 font-heading font-bold ${choiceClass(ageMin === 16 && ageMax === 35)}`}
                    >
                      Všichni (16–35)
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select value={ageMin} onChange={(e) => { const v = Number(e.target.value); setAgeMin(v); if (v > ageMax) setAgeMax(v); }}
                    className="select !py-2 !text-base !font-heading font-bold">
                    {Array.from({ length: data.options.ageMax - data.options.ageMin + 1 }, (_, i) => data.options.ageMin + i).map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                  <span className="text-muted">až</span>
                  <select value={ageMax} onChange={(e) => { const v = Number(e.target.value); setAgeMax(v); if (v < ageMin) setAgeMin(v); }}
                    className="select !py-2 !text-base !font-heading font-bold">
                    {Array.from({ length: data.options.ageMax - data.options.ageMin + 1 }, (_, i) => data.options.ageMin + i).map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                  <span className="text-muted">let</span>
                </div>
                {youth ? (
                  <div className="p-3 rounded-xl bg-pitch-50 border border-pitch-200/80 text-sm text-pitch-900 mt-2 flex items-start gap-2.5">
                    <span className="text-lg leading-none">🌟</span>
                    <div>
                      <strong className="font-heading font-bold">Aktivní režim talentů U21:</strong> Skaut v terénu posuzuje mladé hráče podle toho, <em>kam to můžou dotáhnout</em> (podle stropu a potenciálu), ne podle dnešní formy dospělého fotbalu. V hlášení odhadne jejich strop.
                    </div>
                  </div>
                ) : null}
              </div>

              <div>
                <div className="text-sm text-muted font-heading uppercase mb-1.5">Kam jezdit</div>
                <ChoiceGroup ariaLabel="Kam jezdit" columns={3} value={String(radius)} onChange={(v) => setRadius(Number(v))}
                  options={data.options.radiusTiers.map((t) => ({ value: String(t.km), label: `${t.km} km`, hint: t.km <= 15 ? "okolí" : t.km <= 30 ? "sousední okresy" : "daleko" }))} />
                <div className="text-sm text-muted mt-1.5">Cestovné {formatKc(tier.weeklyCost)} týdně. Čím dál, tím víc klubů, ale hráčům se nechce tak daleko dojíždět.</div>
              </div>

              <div>
                <div className="text-sm text-muted font-heading uppercase mb-1.5">Jak dlouho</div>
                <ChoiceGroup ariaLabel="Jak dlouho" size="sm" value={String(weeks)} onChange={(v) => setWeeks(Number(v))}
                  options={data.options.weeks.map((w) => ({ value: String(w), label: plural(w, "týden", "týdny", "týdnů") }))} />
              </div>

              <div className="rounded-xl bg-white/70 border border-gray-100 px-3 py-2 text-sm">
                Celkem až <span className="font-heading font-bold tabular-nums">{formatKc(tier.weeklyCost * weeks)}</span> za cestovné.
                Každý týden objede pár klubů a pošle nejvýš jedno hlášení. Když nikoho nenajde, napíše ti to.
              </div>

              <button onClick={startArea} className="w-full py-3 rounded-xl font-heading font-bold bg-pitch-500 text-white hover:bg-pitch-600 transition-colors">
                {youth ? "Poslat skauta hledat talenty (U21)" : "Poslat skauta hledat hráče"}
              </button>
            </div>
          )}

          {missionTab === "match" && (
            <div className="space-y-4">
              <div>
                <div className="text-sm text-muted font-heading uppercase mb-1.5">Vyber soupeře z ligy</div>
                {data.opponents && data.opponents.length > 0 ? (
                  <select
                    value={targetTeamId}
                    onChange={(e) => setTargetTeamId(e.target.value)}
                    className="select w-full !py-2.5 !text-base !font-heading font-bold"
                  >
                    {data.opponents.map((opp) => (
                      <option key={opp.id} value={opp.id}>
                        {opp.name} {opp.city ? `(${opp.city})` : ""}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-sm text-muted bg-surface p-3 rounded-xl">
                    V lize zatím nejsou žádní soupeři k dispozici.
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-white/70 border border-gray-100 p-3 space-y-2 text-sm">
                <div className="font-heading font-bold text-ink">Co skaut zjistí:</div>
                <ul className="list-disc list-inside space-y-1 text-muted">
                  <li>Rozestavení soupeře a jeho hlavní taktický styl</li>
                  <li>Klíčového hráče, na kterého je potřeba si dát pozor</li>
                  <li>Slabé místo v defenzivě či sestavě</li>
                </ul>
                <div className="text-pitch-700 font-heading font-bold pt-1">
                  ★ Zápasový bonus: +2 k technice a +3 k morálce tvého týmu proti tomuto soupeři po dobu 14 dní.
                </div>
              </div>

              <div className="rounded-xl bg-white/70 border border-gray-100 px-3 py-2 text-sm flex items-center justify-between">
                <span className="text-muted">Náklady mise:</span>
                <span className="font-heading font-bold tabular-nums text-ink">500 Kč (doba 2 dny)</span>
              </div>

              <button
                onClick={startMatch}
                disabled={!targetTeamId}
                className="w-full py-3 rounded-xl font-heading font-bold bg-pitch-500 text-white hover:bg-pitch-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Vyslat na rozbor soupeře (500 Kč)
              </button>
            </div>
          )}

          <div className="text-xs text-muted bg-surface/60 p-2.5 rounded-lg">
            💡 <strong>Hledáš konkrétního hráče?</strong> Otevři profil daného hráče kdekoli ve hře a klikni na tlačítko <strong>Poslat skauta</strong>.
          </div>
        </div>
      )}

      </div>

      {/* Hlášení všech skautů v jedné tabulce (stejná jako v Přestupech); karta jen od md,
          na telefonu je seznam hráčů sám kartou. */}
      <div className="md:p-5 md:bg-[var(--color-surface)] md:rounded-[var(--radius-card)] md:shadow-[var(--shadow-card)]">
        <div className="mb-3 px-1 md:px-0"><SectionLabel>Hlášení všech skautů ({reportPlayers.length})</SectionLabel></div>
        {reportScouts.length > 1 && (
          <ChoiceGroup ariaLabel="Skaut" size="sm" className="mb-3" value={reportScout} onChange={setReportScout}
            options={[
              { value: "all", label: `Všichni ${reportPlayers.length}` },
              ...reportScouts.map(([name, n]) => ({ value: name, label: `${name || "Bývalý skaut"} ${n}` })),
            ]} />
        )}
        <PlayerBrowseTable
          rows={reportPlayers
            .filter((p) => reportScout === "all" || p.scouts.includes(reportScout))
            .map((p) => reportToRow(p, () => setOpenReport(p.latest.id)))}
          color={clubColor} onColorText={clubColorText} ratingColor={readableOnLight(clubColor)}
          columns={{ club: true, potential: true, scout: true, value: false, action: true }} defaultSort="rating"
          emptyText={scoutsList.length > 0 ? "Zatím nic. Skaut píše v pondělí." : "Bez skauta žádná hlášení. Najmi ho v Zaměstnancích."} />
      </div>

      {data.pastReports.length > 0 && (
        <ListCard className="max-w-3xl mx-auto" title="Starší hlášení" count={data.pastReports.length}
          controls={
            <button onClick={() => setShowPast((v) => !v)} className="text-meta font-bold text-pitch-600 hover:underline min-h-11 px-2">
              {showPast ? "Skrýt" : "Ukázat"}
            </button>
          }>
          {showPast && data.pastReports.map((r) => <ReportRow key={r.id} r={r} onOpen={() => setOpenReport(r.id)} />)}
        </ListCard>
      )}

      {openReport && (
        <ScoutReportSheet teamId={teamId} reportId={openReport} onClose={() => setOpenReport(null)} onChanged={load} />
      )}
      {dialog}
    </div>
  );
}
