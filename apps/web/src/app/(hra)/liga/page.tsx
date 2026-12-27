"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { SectionLabel, BadgePreview, PositionBadge, PageHeader, Tabs, DataTable, EntityCell, ListCard, ListRow, ListEmpty, RowGroup, RowIcon, ResultChip, type DataColumn, type MatchOutcome, SectionLoading, TableSkeleton, Skeleton, ErrorBox } from "@/components/ui";
import type { BadgePattern } from "@/components/ui";
import { PreseasonNotice } from "@/components/team/preseason-notice";
import { LeagueStatsTab, type StatsData } from "@/components/league/league-stats";
import { HeroBackdrop } from "@/components/ui/hero-backdrop";
import { HERO_BUTTON, HeroActions, HeroNavButton, heroTone } from "@/components/ui/hero-kit";
import { useLeagueOptions } from "@/components/league/use-league-options";
import { clubNameInLeague, findLeague, groupByDistrict, leagueIdFor, leagueTitle, type LeagueOption, type LeagueSquad } from "@/lib/league-options";
import { CoachName } from "@/components/manager/coach-name";
import { FixtureGroup, FixtureRow, type FixtureSide } from "@/components/match/fixture-row";
import { TeamName } from "@/components/manager/team-name";

// ═══ Types ═══

interface Standing {
  pos: number; teamId: string | null; team: string;
  played: number; wins: number; draws: number; losses: number;
  gf: number; ga: number; points: number; form: string[];
  isAi?: boolean; hasCarp?: boolean;
  primaryColor?: string; secondaryColor?: string; badgePattern?: string;
}

interface LeagueRound {
  round: number; scheduledAt: string | null;
  matches: Array<{
    id: string; status: string;
    homeTeamId: string; homeName: string; homeColor: string; homeSecondary: string; homeBadge: string; homeScore: number | null;
    awayTeamId: string; awayName: string; awayColor: string; awaySecondary: string; awayBadge: string; awayScore: number | null;
  }>;
}

// ═══ Helpers ═══


interface LeagueMovement { promotion: boolean; relegation: boolean }
const NO_MOVEMENT: LeagueMovement = { promotion: false, relegation: false };

function ini(n: string) { return n.split(" ").map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase(); }

function formatDate(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleDateString("cs", { day: "numeric", month: "numeric" });
}


/** 1 gól, 2–4 góly, jinak gólů. */

type Tab = "tabulka" | "rozpis" | "vysledky" | "statistiky" | "zpravodaj";

interface NewsArticle { id: string; type: string; headline: string; body: string; icon: string; date: string; gameWeek?: number | null }

// ═══ Minulé sezóny (archiv) ═══

interface PastStanding { pos: number; teamId: string; teamName: string; points: number; wins: number; draws: number; losses: number; gf: number; ga: number; gd: number; played: number }
interface BestElevenEntry { playerId: string; name: string; position: string; teamName: string }
interface AwardsSnapshot {
  champion?: { teamId: string; name: string | null } | null;
  playerOfSeason?: { id: string | null; name: string | null; reason: string | null };
  topScorer?: { id: string | null; name: string | null; goals: number };
  managerOfSeason?: { teamId: string | null; name: string | null; coachIsAi?: boolean; reason: string | null };
  discovery?: { id: string | null; name: string | null; reason: string | null };
  bestEleven?: BestElevenEntry[];
}
interface PastSeasonStats {
  matchesPlayed: number; totalGoals: number; goalsPerMatch: number;
  biggestWin?: { homeTeam: string; awayTeam: string; homeScore: number; awayScore: number } | null;
  recordAttendance?: { value: number; homeTeam: string } | null;
  totalBeer?: number;
  wildestMatch?: { homeTeam: string; awayTeam: string; cards: number } | null;
  totalYellowCards: number; totalRedCards: number;
  longestWinStreak?: { teamName: string; length: number } | null;
}
interface HistoryEntry {
  id: string; leagueId: string; leagueName: string; seasonNumber: number;
  finalStandings: PastStanding[] | null; awards: AwardsSnapshot | null; seasonStats: PastSeasonStats | null;
}

// ═══ Main Page ═══

export default function LigaPageWrapper() {
  return <Suspense><LigaPage /></Suspense>;
}

const TAB_LABELS: Record<Tab, string> = { tabulka: "Tabulka", rozpis: "Rozpis", vysledky: "Výsledky", statistiky: "Statistiky", zpravodaj: "Zpravodaj" };
const BASE_TABS: Tab[] = ["tabulka", "rozpis", "vysledky", "statistiky"];

/**
 * Zobrazená liga i záložka jsou v adrese (`?liga=&tab=`). Návrat z klubu nebo ze zápasu tak
 * skončí tam, kde hráč byl, a na cizí ligu jde poslat odkaz. Bez `liga` je to vlastní liga.
 */
function LigaPage() {
  const { teamId, district: ownDistrict, primaryColor, secondaryColor } = useTeam();
  const searchParams = useSearchParams();
  const requestedLeagueId = searchParams.get("liga");
  const requestedTab = searchParams.get("tab");

  const { leagues, own, loading: loadingLeagues } = useLeagueOptions(teamId);
  const viewedLeagueId = requestedLeagueId && requestedLeagueId !== own.leagueId ? requestedLeagueId : null;
  const selection = findLeague(leagues, viewedLeagueId ?? own.leagueId);
  const squad = selection?.squad ?? "senior";

  // Zpravodaj vlastní ligy má svou stránku a U21 ho nemá, jen výsledky kol.
  const tabs: Tab[] = viewedLeagueId && selection?.squad === "senior" ? [...BASE_TABS, "zpravodaj"] : BASE_TABS;
  const tab = tabs.find((t) => t === requestedTab) ?? "tabulka";

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [seasonView, setSeasonView] = useState<number | "current">("current");
  useEffect(() => {
    apiFetch<{ history: HistoryEntry[] }>("/api/season-history")
      .then((d) => setHistory(d.history ?? []))
      .catch((e) => console.error("fetch season history:", e));
  }, []);

  // Přes history API, ne router: přepnutí je hned a `useSearchParams` o něm ví.
  const show = (params: { leagueId?: string | null; tab?: Tab }) => {
    const url = new URL(window.location.href);
    if (params.leagueId !== undefined) {
      if (params.leagueId && params.leagueId !== own.leagueId) url.searchParams.set("liga", params.leagueId);
      else url.searchParams.delete("liga");
      setSeasonView("current");
    }
    if (params.tab) url.searchParams.set("tab", params.tab);
    window.history.replaceState(null, "", url);
  };

  // Listuje se ligami áček, nebo ligami U21, podle toho, co je zobrazené. Vlastní okres je první.
  const pool = groupByDistrict(leagues, squad, ownDistrict).flatMap((g) => g.leagues);
  const index = pool.findIndex((l) => l.id === selection?.league.id);
  const canBrowse = pool.length > 1 && index >= 0;
  const prev = canBrowse ? pool[(index - 1 + pool.length) % pool.length] : null;
  const next = canBrowse ? pool[(index + 1) % pool.length] : null;
  const titleOf = (league: LeagueOption) => leagueTitle({ league, squad });
  const open = (league: LeagueOption, inSquad: LeagueSquad = squad) => show({ leagueId: leagueIdFor(league, inSquad) });

  const color = primaryColor || "#2D5F2D";
  const tone = heroTone(color);
  const season = selection?.league.season_number;
  const shownLeagueId = viewedLeagueId ?? own.leagueId;
  const pastSeasons = history.filter((h) => h.leagueId === shownLeagueId).sort((a, b) => b.seasonNumber - a.seasonNumber);
  const pastEntry = typeof seasonView === "number" ? pastSeasons.find((h) => h.seasonNumber === seasonView) ?? null : null;

  return (
    <>
    <PageHeader compact name="Liga" badge={null}>{null}</PageHeader>
    {/* Hlavička jako u hráče, klubu a obce: název a listování ligami šipkami. */}
    {selection && (
      <div className="hero-gradient hero-detail px-3 sm:px-8 py-3 sm:py-5" style={{ backgroundColor: color }}>
        <HeroBackdrop primary={color} secondary={secondaryColor} />
        <div className="max-w-[1280px] mx-auto">
          <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-2 sm:gap-y-3">
            {prev && (
              <HeroNavButton tone={tone} direction="prev" label={`Předchozí liga: ${titleOf(prev)}`} className="hidden sm:flex" onClick={() => open(prev)} />
            )}
            <div className="flex-1 min-w-0">
              <h1 className={`font-heading font-extrabold ${tone.text} text-lg sm:text-3xl leading-tight`}>{leagueTitle(selection)}</h1>
              <div className={`${tone.muted} text-[13px] sm:text-sm sm:mt-0.5`}>
                Okres {selection.league.district}
                {season != null && <> &middot; sezóna {season}</>}
                {next && <> &middot; <span className="tabular-nums">{index + 1} / {pool.length}</span></>}
              </div>
            </div>
            {prev && next && (
              <div className="flex sm:hidden gap-1.5 shrink-0">
                <HeroNavButton tone={tone} direction="prev" label={`Předchozí liga: ${titleOf(prev)}`} className="flex" onClick={() => open(prev)} />
                <HeroNavButton tone={tone} direction="next" label={`Další liga: ${titleOf(next)}`} className="flex" onClick={() => open(next)} />
              </div>
            )}
            {next && (
              <HeroNavButton tone={tone} direction="next" label={`Další liga: ${titleOf(next)}`} className="hidden sm:flex" onClick={() => open(next)} />
            )}
          </div>
          {selection.league.u21_league_id && (
            <HeroActions tone={tone}>
              <button onClick={() => open(selection.league, squad === "u21" ? "senior" : "u21")} className={`${HERO_BUTTON} flex-1 sm:flex-initial ${tone.button}`}>
                {squad === "u21" ? "🏆 Liga áček" : "🧒 Liga U21"}
              </button>
            </HeroActions>
          )}
        </div>
      </div>
    )}
    <div className="page-container space-y-5">
      {!viewedLeagueId && <PreseasonNotice />}

      {/* Přepínače — liga + sezóna na jednom řádku */}
      {loadingLeagues ? (
        <div className="grid grid-cols-2 gap-3">
          {[0, 1].map((i) => <div key={i} className="space-y-2"><div className="py-px"><Skeleton className="h-3 w-16" /></div><Skeleton className="h-11 rounded-control" /></div>)}
        </div>
      ) : (pool.length > 1 || pastSeasons.length > 0) && (
        <div className="grid grid-cols-2 gap-3 items-end">
          {pool.length > 1 && (
            <div className="min-w-0">
              <span className="block text-micro text-muted font-heading font-bold uppercase tracking-wide mb-1">Liga</span>
              <select aria-label="Liga" className="select w-full" value={selection?.league.id ?? ""}
                onChange={(e) => { const picked = pool.find((l) => l.id === e.target.value); if (picked) open(picked); }}>
                {pool.map((l) => <option key={l.id} value={l.id}>{titleOf(l)}{l.id === own.leagueId ? " (moje)" : ""}</option>)}
              </select>
            </div>
          )}
          {pastSeasons.length > 0 && (
            <div className="min-w-0">
              <span className="block text-micro text-muted font-heading font-bold uppercase tracking-wide mb-1">Sezóna</span>
              <select aria-label="Sezóna" className="select w-full"
                value={seasonView === "current" ? "current" : String(seasonView)}
                onChange={(e) => setSeasonView(e.target.value === "current" ? "current" : Number(e.target.value))}>
                <option value="current">Aktuální</option>
                {pastSeasons.map((h) => <option key={h.id} value={h.seasonNumber}>Sezóna {h.seasonNumber} (archiv)</option>)}
              </select>
            </div>
          )}
        </div>
      )}

      {pastEntry ? (
        <PastSeasonView entry={pastEntry} myTeamId={teamId} />
      ) : (
        <>
          <Tabs value={tab} onChange={(t) => show({ tab: t })} ariaLabel="Liga" dense
            items={tabs.map((key) => ({ key, label: TAB_LABELS[key] }))} />
          {teamId && (
            <LeagueContent key={viewedLeagueId ?? "own"} teamId={teamId} leagueId={viewedLeagueId}
              squad={squad} ownTeamIds={[teamId, own.u21TeamId]} tab={tab} />
          )}
        </>
      )}
    </div>
    </>
  );
}

/** Obsah záložek jedné ligy. Při změně ligy se připojí znovu (`key`), takže se data dvou lig nepomíchají. */
function LeagueContent({ teamId, leagueId, squad, ownTeamIds, tab }: {
  teamId: string;
  /** `null` = vlastní liga áčka. */
  leagueId: string | null;
  squad: LeagueSquad;
  ownTeamIds: Array<string | null>;
  tab: Tab;
}) {
  const [table, setTable] = useState<{ standings: Standing[]; movement: LeagueMovement } | null>(null);
  const [rounds, setRounds] = useState<LeagueRound[] | null>(null);
  const [stats, setStats] = useState<StatsData | null>(null);
  const [news, setNews] = useState<NewsArticle[] | null>(null);
  const [failedTab, setFailedTab] = useState<Tab | null>(null);

  const dataTab: Tab = tab === "vysledky" ? "rozpis" : tab;
  const loaded = { tabulka: table, rozpis: rounds, vysledky: rounds, statistiky: stats, zpravodaj: news }[dataTab] !== null;

  useEffect(() => {
    if (loaded) return;
    let cancelled = false;
    const league = leagueId ? encodeURIComponent(leagueId) : null;
    const leagueQuery = league ? `?leagueId=${league}` : "";
    const load = async () => {
      if (dataTab === "tabulka") {
        const d = await apiFetch<{ standings: Standing[]; movement?: LeagueMovement }>(league ? `/api/leagues/${league}/standings` : `/api/teams/${teamId}/standings`);
        if (!cancelled) setTable({ standings: d.standings, movement: d.movement ?? NO_MOVEMENT });
      } else if (dataTab === "rozpis") {
        const d = await apiFetch<{ rounds: LeagueRound[] }>(`/api/teams/${teamId}/league-schedule${leagueQuery}`);
        if (!cancelled) setRounds(d.rounds);
      } else if (dataTab === "statistiky") {
        const d = await apiFetch<StatsData>(`/api/teams/${teamId}/league-stats${leagueQuery}`);
        if (!cancelled) setStats(d);
      } else if (league) {
        const d = await apiFetch<{ articles: NewsArticle[] }>(`/api/leagues/${league}/news`);
        if (!cancelled) setNews(d.articles);
      }
    };
    setFailedTab(null);
    load().catch((e) => {
      console.error(`načtení ligy (${dataTab}):`, e);
      if (!cancelled) setFailedTab(dataTab);
    });
    return () => { cancelled = true; };
  }, [dataTab, loaded, leagueId, teamId]);

  if (failedTab === dataTab) return <ErrorBox message="Ligu se nepodařilo načíst. Přepni záložku nebo obnov stránku." />;
  if (tab === "tabulka") return table ? <StandingsTab {...table} squad={squad} ownTeamIds={ownTeamIds} /> : <TableSkeleton rows={14} columns={5} />;
  if (tab === "statistiky") return <LeagueStatsTab data={stats} loaded={stats !== null} />;
  if (tab === "zpravodaj") return <NewsTab articles={news} />;
  return <ScheduleTab rounds={rounds} squad={squad} ownTeamIds={ownTeamIds} showAll={tab === "rozpis"} />;
}

// ═══ Zpravodaj cizí ligy ═══

function NewsTab({ articles }: { articles: NewsArticle[] | null }) {
  if (!articles) return <SectionLoading />;
  return (
    <ListCard title="Zpravodaj" count={articles.length || undefined}>
      {articles.length === 0 && <ListEmpty icon="📰">Zatím žádné zprávy.</ListEmpty>}
      {articles.map((a) => {
        const when = `${a.date ? formatDate(a.date) : ""}${a.gameWeek ? ` ${a.gameWeek}. kolo` : ""}`.trim();
        const results = a.type === "round_results" ? parseRoundResults(a.body) : [];
        // Výsledky kola jsou zápasy: stejný řádek zápasu jako v rozpisu, nadpis článku nad nimi.
        if (results.length > 0) {
          return (
            <div key={a.id}>
              <RowGroup label={<>{a.icon} {a.headline}</>} aside={when || undefined} />
              {results.map((r, i) => {
                const [h, aw] = r.score.split(":").map(Number);
                return (
                  <FixtureRow key={i} home={{ name: r.home }} away={{ name: r.away }}
                    score={{ home: h, away: aw }} winner={h > aw ? "home" : aw > h ? "away" : null} />
                );
              })}
            </div>
          );
        }
        return (
          <ListRow key={a.id}
            leading={<RowIcon>{a.icon}</RowIcon>}
            title={a.headline}
            meta={when || undefined}
            detail={<ArticleBody article={a} />} />
        );
      })}
    </ListCard>
  );
}

// ═══ Minulá sezóna (archiv) ═══

function PastSeasonView({ entry, myTeamId }: { entry: HistoryEntry; myTeamId: string | null }) {
  const a = entry.awards;
  const s = entry.seasonStats;
  return (
    <div className="space-y-5">
      {/* Ocenění */}
      {a && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {a.champion?.name && <PastAward icon="🏆" label="Mistr"><PastTeamLink teamId={a.champion.teamId} name={a.champion.name} /></PastAward>}
          {a.playerOfSeason?.name && <PastAward icon="⭐" label="Hráč sezóny" reason={a.playerOfSeason.reason}><span className="font-heading font-bold">{a.playerOfSeason.name}</span></PastAward>}
          {a.topScorer?.name && <PastAward icon="👟" label="Král střelců"><span className="font-heading font-bold">{a.topScorer.name}</span><span className="text-muted text-sm"> · {a.topScorer.goals} gólů</span></PastAward>}
          {a.managerOfSeason?.name && <PastAward icon="🎩" label="Trenér sezóny" reason={a.managerOfSeason.reason}><span className="font-heading font-bold"><CoachName name={a.managerOfSeason.name} isAi={a.managerOfSeason.coachIsAi === true} /></span></PastAward>}
          {a.discovery?.name && <PastAward icon="🌱" label="Objev sezóny" reason={a.discovery.reason}><span className="font-heading font-bold">{a.discovery.name}</span></PastAward>}
        </div>
      )}

      {/* Konečná tabulka */}
      {entry.finalStandings && entry.finalStandings.length > 0 && (
        <ListCard title="Konečná tabulka">
          <DataTable
            rows={entry.finalStandings} rowKey={(r) => r.teamId}
            rowHref={(r) => `/tym/${r.teamId}`}
            rowTone={(r) => ({ own: r.teamId === myTeamId })}
            empty="Konečná tabulka téhle sezóny se nedochovala."
            columns={[
              { key: "pos", header: "#", width: "w-10", align: "center",
                cell: (r) => <span className={`font-bold ${r.pos === 1 ? "text-gold-700" : "text-muted"}`}>{r.pos}</span> },
              { key: "team", header: "Klub", align: "left",
                cell: (r) => <EntityCell name={r.teamName} bold={r.teamId === myTeamId}
                  meta={`${r.wins}-${r.draws}-${r.losses} · ${r.gf}:${r.ga}`} metaMobileOnly /> },
              { key: "played", header: "Z", title: "Zápasy", width: "w-10", cell: (r) => r.played },
              { key: "record", header: "V-R-P", width: "w-20", priority: 2, cell: (r) => `${r.wins}-${r.draws}-${r.losses}` },
              { key: "score", header: "Skóre", width: "w-16", priority: 2, cell: (r) => `${r.gf}:${r.ga}` },
              { key: "points", header: "Body", width: "w-14", emphasis: true, cell: (r) => r.points },
            ]} />
        </ListCard>
      )}

      {/* Nejlepší jedenáctka */}
      {a?.bestEleven && a.bestEleven.length > 0 && (
        <div>
          <SectionLabel>Nejlepší jedenáctka</SectionLabel>
          <div className="flex flex-wrap gap-2">
            {a.bestEleven.map((p) => (
              <div key={p.playerId} className="bg-gray-50 rounded-soft px-3 py-1.5 text-sm">
                <span className="text-micro font-heading font-bold text-pitch-600 uppercase mr-1.5">{p.position}</span>
                <span className="font-heading font-bold">{p.name}</span>
                <span className="text-muted text-xs"> · {p.teamName}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sezona v číslech */}
      {s && (
        <div>
          <SectionLabel>Sezona v číslech</SectionLabel>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
            <PastStat label="Branek celkem" value={`${s.totalGoals}`} sub={`${s.goalsPerMatch} / zápas`} />
            {s.totalBeer != null && s.totalBeer > 0 && <PastStat label="🍺 Vypito piv" value={`${s.totalBeer.toLocaleString("cs")}`} sub="za sezónu" />}
            {s.recordAttendance && <PastStat label="👥 Nejvíc lidí" value={`${s.recordAttendance.value}`} sub={s.recordAttendance.homeTeam} />}
            {s.wildestMatch && <PastStat label="🟥 Nejdivočejší zápas" value={`${s.wildestMatch.cards} karet`} sub={`${s.wildestMatch.homeTeam} ${s.wildestMatch.awayTeam}`} />}
            {s.biggestWin && <PastStat label="Nejvyšší výhra" value={`${s.biggestWin.homeScore}:${s.biggestWin.awayScore}`} sub={`${s.biggestWin.homeTeam} ${s.biggestWin.awayTeam}`} />}
            <PastStat label="Zápasů" value={`${s.matchesPlayed}`} />
            {s.longestWinStreak && <PastStat label="Nejdelší série" value={`${s.longestWinStreak.length}×`} sub={s.longestWinStreak.teamName} />}
          </div>
        </div>
      )}
    </div>
  );
}

function PastTeamLink({ teamId, name, highlight }: { teamId?: string | null; name?: string | null; highlight?: boolean }) {
  if (!name) return <span>-</span>;
  if (!teamId) return <span className="font-heading font-bold">{name}</span>;
  return <Link href={`/tym/${teamId}`} className={`font-heading font-bold hover:text-pitch-500 transition-colors ${highlight ? "text-pitch-600" : ""}`}>{name}</Link>;
}

function PastAward({ icon, label, reason, children }: { icon: string; label: string; reason?: string | null; children: React.ReactNode }) {
  return (
    <div className="bg-gray-50 rounded-soft px-3 py-2">
      <div className="text-micro font-heading font-bold text-muted uppercase">{icon} {label}</div>
      <div className="text-base">{children}</div>
      {reason && <div className="text-xs text-muted mt-0.5 italic">„{reason}"</div>}
    </div>
  );
}

function PastStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-gray-50 rounded-soft px-3 py-2">
      <div className="text-micro font-heading font-bold text-muted uppercase">{label}</div>
      <div className="font-heading font-bold tabular-nums whitespace-nowrap">{value}</div>
      {sub && <div className="text-xs text-muted truncate">{sub}</div>}
    </div>
  );
}

// ═══ Article body renderer ═══

/** Výsledky kola vytažené z textu článku („X porazil Y 2:1“). */
function parseRoundResults(body: string): Array<{ home: string; away: string; score: string }> {
  const re = /(.+?)\s+(?:porazil|remizoval\s+s|zvítězil\s+nad)\s+(.+?)\s+(\d+:\d+)/g;
  return Array.from(body.matchAll(re)).map((m) => ({
    home: m[1].replace(/^\.\s*/, "").trim(), away: m[2].trim(), score: m[3],
  }));
}

function ArticleBody({ article }: { article: NewsArticle }) {
  if (article.type === "interview") {
    let meta: { article?: string } = {};
    try { meta = JSON.parse(article.body); } catch (e) { console.error("parse interview body:", e); }
    const text = meta.article ?? article.body;
    return (
      <div className="text-sm text-muted mt-1 space-y-1">
        {text.split("\n").filter(Boolean).map((p, i) => <p key={i}>{p}</p>)}
      </div>
    );
  }
  // Výsledky kola s rozpoznanými zápasy vykresluje seznam nad tímhle (FixtureRow),
  // sem se dostane jen článek, ze kterého se zápasy vytáhnout nepodařilo.
  return <p className="text-sm text-muted mt-1 whitespace-pre-wrap">{article.body}</p>;
}

// ═══ Tabulka ═══

function StandingsTab({ standings, movement, squad, ownTeamIds }: {
  standings: Standing[]; movement: LeagueMovement; squad: LeagueSquad; ownTeamIds: Array<string | null>;
}) {
  const totalTeams = standings.length;
  const isOwn = (r: Standing) => r.teamId !== null && ownTeamIds.includes(r.teamId);
  const columns: DataColumn<Standing>[] = [
    { key: "pos", header: "#", width: "w-10", align: "center", sortValue: (r) => r.pos, firstDir: "asc",
      cell: (r) => <span className={`font-bold ${r.pos === 1 ? "text-gold-700" : "text-muted"}`}>{r.pos}</span> },
    { key: "team", header: "Klub", align: "left", sortValue: (r) => r.team,
      cell: (r) => (
        <EntityCell
          leading={<BadgePreview primary={r.primaryColor || "#2D5F2D"} secondary={r.secondaryColor || "#FFF"}
            pattern={(r.badgePattern as BadgePattern) || "shield"} initials={ini(clubNameInLeague(r.team, squad))} size={24} />}
          name={<TeamName name={clubNameInLeague(r.team, squad)} isAi={r.isAi === true} hasCarp={r.hasCarp === true} wrap />} bold={isOwn(r)}
          meta={`${r.wins}-${r.draws}-${r.losses} · ${r.gf}:${r.ga}`} metaMobileOnly />
      ) },
    { key: "played", header: "Z", title: "Zápasy", width: "w-10", sortValue: (r) => r.played, cell: (r) => r.played },
    { key: "wins", header: "V", title: "Výhry", width: "w-10", priority: 2, sortValue: (r) => r.wins, cell: (r) => r.wins },
    { key: "draws", header: "R", title: "Remízy", width: "w-10", priority: 2, sortValue: (r) => r.draws, cell: (r) => r.draws },
    { key: "losses", header: "P", title: "Prohry", width: "w-10", priority: 2, sortValue: (r) => r.losses, cell: (r) => r.losses },
    { key: "gd", header: "Skóre", width: "w-16", priority: 2, sortValue: (r) => r.gf - r.ga, cell: (r) => `${r.gf}:${r.ga}` },
    { key: "form", header: "Forma", width: "w-32", priority: 3,
      cell: (r) => (
        <span className="inline-flex gap-1">
          {(r.form ?? []).slice(0, 5).map((f, i) => <ResultChip key={i} result={f as MatchOutcome} />)}
        </span>
      ) },
    { key: "points", header: "Body", width: "w-14", emphasis: true, sortValue: (r) => r.points, cell: (r) => r.points },
  ];

  return (
    <ListCard>
      <DataTable columns={columns} rows={standings} rowKey={(r) => r.teamId ?? String(r.pos)}
        rowHref={(r) => (r.teamId ? `/tym/${r.teamId}` : undefined)}
        rowTone={(r) => ({
          own: isOwn(r),
          bar: movement.promotion && r.pos <= 2 ? "up" : movement.relegation && r.pos >= totalTeams - 1 ? "down" : undefined,
        })}
        empty="Tabulka se naplní po prvním odehraném kole." emptyIcon="🏆" />
      {/* Legenda jen pro postup a sestup, které liga opravdu má */}
      {standings.length > 0 && (movement.promotion || movement.relegation) && (
        <div className="flex items-center gap-4 px-4 py-2 border-t border-line text-meta text-muted">
          {movement.promotion && <span className="flex items-center gap-1.5"><span className="w-[3px] h-3 bg-pitch-500" /> Postup</span>}
          {movement.relegation && <span className="flex items-center gap-1.5"><span className="w-[3px] h-3 bg-card-red" /> Sestup</span>}
        </div>
      )}
    </ListCard>
  );
}

// ═══ Rozpis / Výsledky ═══

function ScheduleTab({ rounds, squad, ownTeamIds, showAll }: {
  rounds: LeagueRound[] | null; squad: LeagueSquad; ownTeamIds: Array<string | null>; showAll: boolean;
}) {
  if (!rounds) return <SectionLoading />;

  const displayRounds = showAll
    ? rounds
    : rounds.filter((r) => r.matches.some((m) => m.status === "simulated")).reverse();

  if (displayRounds.length === 0) {
    return <div className="card p-8 text-center text-muted">{showAll ? "Rozpis není dostupný" : "Žádné odehrané zápasy"}</div>;
  }

  const side = (id: string, name: string, color: string, secondary: string, badge: string): FixtureSide => ({
    name: clubNameInLeague(name, squad), href: id ? `/tym/${id}` : null, color,
    crest: { pattern: badge, primary: color, secondary, initials: null, symbol: null },
  });
  return (
    <div className="space-y-4">
      {displayRounds.map((round) => (
        <FixtureGroup key={round.round} title={`${round.round}. kolo`} note={round.scheduledAt ? formatDate(round.scheduledAt) : undefined}>
          {round.matches.map((m) => {
            const isPlayed = m.status === "simulated" && m.homeScore != null && m.awayScore != null;
            const isMine = ownTeamIds.includes(m.homeTeamId) || ownTeamIds.includes(m.awayTeamId);
            return (
              <FixtureRow key={m.id}
                home={side(m.homeTeamId, m.homeName, m.homeColor, m.homeSecondary, m.homeBadge)}
                away={side(m.awayTeamId, m.awayName, m.awayColor, m.awaySecondary, m.awayBadge)}
                score={isPlayed ? { home: m.homeScore!, away: m.awayScore! } : null}
                kickoff="vs"
                winner={isPlayed ? (m.homeScore! > m.awayScore! ? "home" : m.awayScore! > m.homeScore! ? "away" : null) : null}
                href={isPlayed ? `/zapas/${m.id}` : null}
                accent={isMine ? "var(--color-pitch-500)" : null} />
            );
          })}
        </FixtureGroup>
      ))}
    </div>
  );
}

// ═══ Statistiky ═══
