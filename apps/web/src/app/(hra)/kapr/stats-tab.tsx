"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/api";
import {
  ChoiceGroup, DataTable, EntityCell, ErrorBox, ListCard, ListRow, PositionBadge, ProgressBar, RowGroup, RowIcon, RowValue, SectionLoading, ShowMore, useTabParam, type DataColumn,
} from "@/components/ui";
import type { CarpClub, CarpMatch, CarpOverview } from "@/lib/golden-carp";
import {
  decimal, isKeeper, minGoals, minKeeperMatches, minShots, percent, placeOf, points, rankPlayers, rankTeams, roundsPlayed, saveRate,
  type CarpStats, type RecordKey, type StatPlayer, type StatTeam,
} from "@/lib/golden-carp-stats";
import { pocet as counted } from "@/lib/referee-info";
import { Crest } from "./parts";

const SECTIONS = ["hraci", "brankari", "tymy", "muj-tym", "rekordy"] as const;
type Section = (typeof SECTIONS)[number];
const SECTION_LABEL: Record<Section, string> = { hraci: "Hráči", brankari: "Brankáři", tymy: "Týmy", "muj-tym": "Můj tým", rekordy: "Rekordy" };

const goalsOf = (n: number) => counted(n, "gól", "góly", "gólů");
const assistsOf = (n: number) => counted(n, "nahrávka", "nahrávky", "nahrávek");
const matchesOf = (n: number) => counted(n, "zápas", "zápasy", "zápasů");
const shotsOf = (n: number) => counted(n, "střela", "střely", "střel");
const savesOf = (n: number) => counted(n, "zákrok", "zákroky", "zákroků");

interface BoardRow { key: string; href: string; mine: boolean; title: ReactNode; meta?: ReactNode; value: ReactNode; sub?: ReactNode }

const FIRST_ROWS = 5;
const MORE_ROWS = 10;

/** Žebříček: prvních pět, zbytek na klepnutí. Když mezi nimi nikdo z mých není, přidá se pod ně nejlepší z nich i s pořadím. */
function Board({ title, note, rows, mineLabel }: { title: string; note?: string; rows: BoardRow[]; mineLabel: string }) {
  const [shown, setShown] = useState(FIRST_ROWS);
  if (rows.length === 0) return null;
  const best = rows.findIndex((r) => r.mine);
  const line = (r: BoardRow, i: number) => (
    <ListRow key={r.key} href={r.href} chevron={false} leading={<span className={`text-body font-bold tabular-nums ${i === 0 ? "text-gold-700" : "text-muted"}`}>{i + 1}</span>}
      title={<span className={r.mine ? "text-pitch-600" : ""}>{r.title}</span>} meta={r.meta} trailing={<RowValue sub={r.sub}>{r.value}</RowValue>} />
  );
  return (
    <ListCard title={title} count={note}>
      {rows.slice(0, shown).map(line)}
      {best >= shown && <><RowGroup label={mineLabel} />{line(rows[best], best)}</>}
      <ShowMore shown={Math.min(shown, rows.length)} total={rows.length} step={MORE_ROWS} onMore={() => setShown((n) => n + MORE_ROWS)} />
    </ListCard>
  );
}

interface Context { stats: CarpStats; clubs: Map<string, CarpClub>; matches: Map<string, CarpMatch>; teamId: string; rounds: number }

function PlayerBoard({ ctx, title, note, players, value, sub }: { ctx: Context; title: string; note?: string; players: StatPlayer[]; value: (p: StatPlayer) => ReactNode; sub?: (p: StatPlayer) => ReactNode }) {
  return (
    <Board title={title} note={note} mineLabel="Nejlepší z tvého týmu" rows={players.map((p) => {
      const club = ctx.clubs.get(p.teamId);
      return {
        key: p.id, href: `/hrac/${p.id}`, mine: p.teamId === ctx.teamId, title: p.name, value: value(p), sub: sub?.(p),
        meta: <span className="inline-flex items-center gap-1.5 align-middle">{club && <Crest club={club} size={14} />}{club?.name}</span>,
      };
    })} />
  );
}

function TeamBoard({ ctx, title, note, teams, value, sub }: { ctx: Context; title: string; note?: string; teams: StatTeam[]; value: (t: StatTeam) => ReactNode; sub?: (t: StatTeam) => ReactNode }) {
  return (
    <Board title={title} note={note} mineLabel="Tvůj tým" rows={teams.map((t) => {
      const club = ctx.clubs.get(t.teamId);
      return {
        key: t.teamId, href: `/tym/${t.teamId}`, mine: t.teamId === ctx.teamId, value: value(t), sub: sub?.(t),
        title: <span className="flex items-center gap-2">{club && <Crest club={club} size={20} />}<span className="min-w-0">{club?.name ?? "Klub"}</span></span>,
      };
    })} />
  );
}

const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">{children}</div>;

function PlayersSection({ ctx }: { ctx: Context }) {
  const { players } = ctx.stats;
  const shots = minShots(ctx.rounds), goals = minGoals(ctx.rounds);
  const accuracy = (p: StatPlayer) => percent(p.goals, p.shots);
  const pace = (p: StatPlayer) => p.minutes / p.goals;
  const both = (p: StatPlayer) => `${p.goals} + ${p.assists}`;
  return (
    <Grid>
      <PlayerBoard ctx={ctx} title="Střelci" note="o Zlatou šupinu" players={rankPlayers(players, (p) => p.goals)} value={(p) => p.goals} sub={(p) => matchesOf(p.matches)} />
      <PlayerBoard ctx={ctx} title="Nahrávky" players={rankPlayers(players, (p) => p.assists)} value={(p) => p.assists} sub={(p) => matchesOf(p.matches)} />
      <PlayerBoard ctx={ctx} title="Góly a nahrávky" players={rankPlayers(players, points)} value={points} sub={both} />
      <PlayerBoard ctx={ctx} title="Nejvíc střel" players={rankPlayers(players, (p) => p.shots)} value={(p) => p.shots} sub={(p) => goalsOf(p.goals)} />
      <PlayerBoard ctx={ctx} title="Úspěšnost střelby" note={`aspoň ${shots} střel`.replace(/ ([34]) střel$/, " $1 střely")} players={rankPlayers(players.filter((p) => p.shots >= shots), accuracy)}
        value={(p) => `${accuracy(p)} %`} sub={(p) => `${p.goals} z ${p.shots}`} />
      <PlayerBoard ctx={ctx} title="Nejrychleji k gólu" note={`aspoň ${goalsOf(goals)}`} players={rankPlayers(players.filter((p) => p.goals >= goals), pace, "low")}
        value={(p) => `${decimal(pace(p))} min`} sub={(p) => `na gól, ${goalsOf(p.goals)}`} />
      <PlayerBoard ctx={ctx} title="Nad 35 let" note="o Starýho sumce" players={rankPlayers(players.filter((p) => p.age >= 35), points)} value={points} sub={(p) => `${both(p)}, ${p.age} let`} />
      <PlayerBoard ctx={ctx} title="Do 19 let" note="o Plůdka" players={rankPlayers(players.filter((p) => p.age <= 19), points)} value={points} sub={(p) => `${both(p)}, ${p.age} let`} />
      <PlayerBoard ctx={ctx} title="Nejvíc na palubovce" players={rankPlayers(players.filter((p) => !isKeeper(p)), (p) => p.minutes)} value={(p) => `${Math.round(p.minutes)} min`} sub={(p) => matchesOf(p.matches)} />
      <PlayerBoard ctx={ctx} title="Tyčky a břevna" players={rankPlayers(players, (p) => p.posts)} value={(p) => p.posts} sub={(p) => `z ${p.shots} střel`} />
      <PlayerBoard ctx={ctx} title="Tresty" players={rankPlayers(players, (p) => p.suspensions)} value={(p) => p.suspensions} sub={(p) => matchesOf(p.matches)} />
      <PlayerBoard ctx={ctx} title="Kiksy" note="na parketách v Kulturáku" players={rankPlayers(players, (p) => p.slips)} value={(p) => p.slips} sub={(p) => matchesOf(p.matches)} />
      <PlayerBoard ctx={ctx} title="Penalty po remíze" players={rankPlayers(players, (p) => p.kicksScored)} value={(p) => p.kicksScored} sub={(p) => `z ${p.kicks}`} />
    </Grid>
  );
}

function KeepersSection({ ctx }: { ctx: Context }) {
  const keepers = ctx.stats.players.filter(isKeeper);
  const from = minKeeperMatches(ctx.rounds);
  const steady = keepers.filter((p) => p.matches >= from);
  const note = from > 1 ? `aspoň ${matchesOf(from)}` : undefined;
  const average = (p: StatPlayer) => p.conceded / p.matches;
  return (
    <Grid>
      <PlayerBoard ctx={ctx} title="Úspěšnost zákroků" note={["o Podběrák", note].filter(Boolean).join(", ")} players={rankPlayers(steady, saveRate)} value={(p) => `${saveRate(p)} %`} sub={(p) => `${p.saves} z ${p.saves + p.conceded}`} />
      <PlayerBoard ctx={ctx} title="Nejvíc zákroků" players={rankPlayers(keepers, (p) => p.saves)} value={(p) => p.saves} sub={(p) => matchesOf(p.matches)} />
      <PlayerBoard ctx={ctx} title="Nejmíň inkasovaných" note={note} players={rankPlayers(steady, average, "low")} value={(p) => decimal(average(p))} sub={(p) => `na zápas, ${goalsOf(p.conceded)}`} />
      <PlayerBoard ctx={ctx} title="Čistá konta" players={rankPlayers(keepers, (p) => p.cleanSheets)} value={(p) => p.cleanSheets} sub={(p) => matchesOf(p.matches)} />
    </Grid>
  );
}

const perMatch = (field: "goalsFor" | "goalsAgainst" | "shots") => (t: StatTeam) => t[field] / Math.max(1, t.played);

function TeamsSection({ ctx }: { ctx: Context }) {
  const { teams } = ctx.stats;
  const accuracy = (t: StatTeam) => percent(t.goalsFor, t.shots);
  return (
    <Grid>
      <TeamBoard ctx={ctx} title="Nejlepší útok" note="gólů na zápas" teams={rankTeams(teams, perMatch("goalsFor"))} value={(t) => decimal(perMatch("goalsFor")(t))} sub={(t) => goalsOf(t.goalsFor)} />
      <TeamBoard ctx={ctx} title="Nejlepší obrana" note="inkasovaných na zápas" teams={rankTeams(teams, perMatch("goalsAgainst"), "low")} value={(t) => decimal(perMatch("goalsAgainst")(t))} sub={(t) => goalsOf(t.goalsAgainst)} />
      <TeamBoard ctx={ctx} title="Nejvíc střel" note="na zápas" teams={rankTeams(teams, perMatch("shots"))} value={(t) => decimal(perMatch("shots")(t))} sub={(t) => shotsOf(t.shots)} />
      <TeamBoard ctx={ctx} title="Úspěšnost střelby" teams={rankTeams(teams, accuracy)} value={(t) => `${accuracy(t)} %`} sub={(t) => `${t.goalsFor} z ${t.shots}`} />
      <TeamBoard ctx={ctx} title="Výhry v řadě" teams={rankTeams(teams, (t) => t.winStreak)} value={(t) => t.winStreak} sub={(t) => `celkem ${counted(t.wins, "výhra", "výhry", "výher")}`} />
      <TeamBoard ctx={ctx} title="Čistá konta" teams={rankTeams(teams, (t) => t.cleanSheets)} value={(t) => t.cleanSheets} sub={(t) => matchesOf(t.played)} />
      <TeamBoard ctx={ctx} title="Góly do prázdné" note="když soupeř odvolal brankáře" teams={rankTeams(teams, (t) => t.emptyNetFor)} value={(t) => t.emptyNetFor} />
      <TeamBoard ctx={ctx} title="Nejvíc trestů" teams={rankTeams(teams, (t) => t.suspensions)} value={(t) => t.suspensions} sub={(t) => matchesOf(t.played)} />
      <TeamBoard ctx={ctx} title="Tyčky a břevna" teams={rankTeams(teams, (t) => t.posts)} value={(t) => t.posts} sub={(t) => shotsOf(t.shots)} />
      <TeamBoard ctx={ctx} title="Protočený kádr" note="kolik hráčů nastoupilo" teams={rankTeams(teams, (t) => t.playersUsed)} value={(t) => t.playersUsed} sub={(t) => counted(t.scorers, "střelec", "střelci", "střelců")} />
    </Grid>
  );
}

const dash = (n: number) => (n > 0 ? n : "-");

const FIELD_COLUMNS: DataColumn<StatPlayer>[] = [
  { key: "name", header: "Hráč", cell: (p) => <EntityCell name={p.name} leading={<PositionBadge position={p.position as "GK"} />} meta={[matchesOf(p.matches), p.suspensions > 0 ? counted(p.suspensions, "trest", "tresty", "trestů") : null].filter(Boolean).join(", ")} metaMobileOnly /> },
  { key: "matches", header: "Z", title: "Zápasy", width: "w-10", priority: 2, sortValue: (p) => p.matches, cell: (p) => p.matches },
  { key: "minutes", header: "Min", title: "Minuty na palubovce", width: "w-12", sortValue: (p) => p.minutes, cell: (p) => Math.round(p.minutes) },
  { key: "goals", header: "G", title: "Góly", width: "w-10", emphasis: true, sortValue: (p) => p.goals, cell: (p) => dash(p.goals) },
  { key: "assists", header: "N", title: "Nahrávky", width: "w-10", sortValue: (p) => p.assists, cell: (p) => dash(p.assists) },
  { key: "shots", header: "Stř", title: "Střely", width: "w-12", sortValue: (p) => p.shots, cell: (p) => dash(p.shots) },
  { key: "accuracy", header: "%", title: "Úspěšnost střelby", width: "w-14", priority: 2, sortValue: (p) => percent(p.goals, p.shots), cell: (p) => (p.shots > 0 ? `${percent(p.goals, p.shots)} %` : "-") },
  { key: "posts", header: "Tyč", title: "Tyčky a břevna", width: "w-12", priority: 2, sortValue: (p) => p.posts, cell: (p) => dash(p.posts) },
  { key: "suspensions", header: "Tr", title: "Tresty", width: "w-10", priority: 2, sortValue: (p) => p.suspensions, cell: (p) => dash(p.suspensions) },
];

const KEEPER_COLUMNS: DataColumn<StatPlayer>[] = [
  { key: "name", header: "Brankář", cell: (p) => <EntityCell name={p.name} leading={<PositionBadge position={p.position as "GK"} />} meta={matchesOf(p.matches)} metaMobileOnly /> },
  { key: "matches", header: "Z", title: "Zápasy", width: "w-10", priority: 2, cell: (p) => p.matches },
  { key: "saves", header: "Zák", title: "Zákroky", width: "w-12", cell: (p) => p.saves },
  { key: "rate", header: "%", title: "Úspěšnost zákroků", width: "w-14", emphasis: true, cell: (p) => `${saveRate(p)} %` },
  { key: "conceded", header: "Ink", title: "Inkasované góly", width: "w-12", cell: (p) => p.conceded },
  { key: "clean", header: "Nuly", title: "Čistá konta", width: "w-14", cell: (p) => dash(p.cleanSheets) },
];

function MyTeamSection({ ctx, me }: { ctx: Context; me: StatTeam }) {
  const { teams, players } = ctx.stats;
  const mine = players.filter((p) => p.teamId === ctx.teamId);
  const field = mine.filter((p) => !isKeeper(p) || p.goals + p.shots + p.assists > 0).sort((a, b) => b.goals - a.goals || b.assists - a.assists || b.minutes - a.minutes);
  const keepers = mine.filter(isKeeper).sort((a, b) => b.matches - a.matches);
  const row = (title: string, text: ReactNode, value: (t: StatTeam) => number, direction: "high" | "low" = "high") => (
    <ListRow dense title={title} trailing={<RowValue sub={`${placeOf(teams, me.teamId, value, direction)}. místo`}>{text}</RowValue>} />
  );
  return (
    <div className="space-y-4">
      <ListCard title="Hráči" count={`nastoupilo ${me.playersUsed}`}>
        <DataTable rows={field} rowKey={(p) => p.id} rowHref={(p) => `/hrac/${p.id}`} columns={FIELD_COLUMNS} empty="Zatím nikdo nenastoupil." />
      </ListCard>
      <ListCard title="Brankáři">
        <DataTable rows={keepers} rowKey={(p) => p.id} rowHref={(p) => `/hrac/${p.id}`} columns={KEEPER_COLUMNS} empty="Zatím nikdo nechytal." />
      </ListCard>
      <ListCard title="Tým" count={`mezi ${teams.length} týmy`}>
        {row("Góly na zápas", decimal(perMatch("goalsFor")(me)), perMatch("goalsFor"))}
        {row("Inkasované na zápas", decimal(perMatch("goalsAgainst")(me)), perMatch("goalsAgainst"), "low")}
        {row("Střely na zápas", decimal(perMatch("shots")(me)), perMatch("shots"))}
        {row("Úspěšnost střelby", `${percent(me.goalsFor, me.shots)} %`, (t) => percent(t.goalsFor, t.shots))}
        {row("Čistá konta", me.cleanSheets, (t) => t.cleanSheets)}
        {row("Tyčky a břevna", me.posts, (t) => t.posts)}
        <ListRow dense title="Výhry, remízy, prohry" trailing={<RowValue>{me.wins}-{me.draws}-{me.losses}</RowValue>} />
        <ListRow dense title="Letmý brankář" meta={me.flyingKeeper > 0 ? `do prázdné branky jste dostali ${goalsOf(me.emptyNetAgainst)}` : undefined}
          trailing={<RowValue>{me.flyingKeeper > 0 ? `${me.flyingKeeper}×` : "ani jednou"}</RowValue>} />
        <ListRow dense title="Tresty" trailing={<RowValue>{me.suspensions}</RowValue>} />
      </ListCard>
    </div>
  );
}

const RECORDS: Record<RecordKey, { icon: string; title: string; value: (r: CarpStats["records"][number]) => string }> = {
  biggest_win: { icon: "💥", title: "Nejvyšší výhra", value: (r) => `o ${goalsOf(r.value)}` },
  most_goals: { icon: "⚽", title: "Nejvíc gólů v zápase", value: (r) => goalsOf(r.value) },
  comeback: { icon: "🔥", title: "Největší obrat", value: (r) => `z ${r.score}` },
  player_goals: { icon: "🐠", title: "Nejvíc gólů jednoho hráče v zápase", value: (r) => goalsOf(r.value) },
  keeper_saves: { icon: "🥅", title: "Nejvíc zákroků v zápase", value: (r) => savesOf(r.value) },
  most_suspensions: { icon: "🟥", title: "Nejvíc trestů v zápase", value: (r) => counted(r.value, "trest", "tresty", "trestů") },
};
const RECORD_ORDER: RecordKey[] = ["biggest_win", "most_goals", "comeback", "player_goals", "keeper_saves", "most_suspensions"];
const PERIOD = 5;

function RecordsSection({ ctx }: { ctx: Context }) {
  const { totals, players, records, goalsByMinute, venues } = ctx.stats;
  const scorers = players.filter((p) => p.goals > 0);
  const pick = (value: (p: StatPlayer) => number) => [...scorers].sort((a, b) => value(b) - value(a) || b.goals - a.goals)[0];
  const heavy = pick((p) => p.weight ?? 0);
  const people = scorers.length === 0 ? [] : [
    { icon: "👴", title: "Nejstarší střelec", p: pick((p) => p.age), text: (p: StatPlayer) => `${p.age} let` },
    { icon: "🐣", title: "Nejmladší střelec", p: pick((p) => -p.age), text: (p: StatPlayer) => `${p.age} let` },
    ...(heavy.weight ? [{ icon: "🍖", title: "Nejtěžší střelec", p: heavy, text: (p: StatPlayer) => `asi ${p.weight} kg` }] : []),
  ];
  const periods = Array.from({ length: goalsByMinute.length / PERIOD }, (_, i) => ({ from: i * PERIOD + 1, goals: goalsByMinute.slice(i * PERIOD, (i + 1) * PERIOD).reduce((a, b) => a + b, 0) }));
  const busiest = Math.max(...periods.map((p) => p.goals));
  const number = (title: string, value: number, sub?: string) => <ListRow dense title={title} trailing={<RowValue sub={sub}>{value.toLocaleString("cs")}</RowValue>} />;
  return (
    <Grid>
      <ListCard title="Rekordy">
        {RECORD_ORDER.flatMap((key) => {
          const r = records.find((x) => x.key === key);
          const m = r && ctx.matches.get(r.matchId);
          if (!r || !m) return [];
          const who = r.playerId ? players.find((p) => p.id === r.playerId)?.name : null;
          return [<ListRow key={key} href={`/kapr/zapas/${m.id}`} chevron={false} leading={<RowIcon>{RECORDS[key].icon}</RowIcon>} title={who ?? RECORDS[key].title}
            detail={<>{who && <span className="block">{RECORDS[key].title}</span>}{m.home.name} {m.homeScore}:{m.awayScore} {m.away.name}</>} trailing={<RowValue>{RECORDS[key].value(r)}</RowValue>} />];
        })}
        {people.map((x) => (
          <ListRow key={x.title} href={`/hrac/${x.p.id}`} chevron={false} leading={<RowIcon>{x.icon}</RowIcon>} title={x.p.name} detail={`${x.title}, ${ctx.clubs.get(x.p.teamId)?.name ?? "klub"}`} trailing={<RowValue sub={goalsOf(x.p.goals)}>{x.text(x.p)}</RowValue>} />
        ))}
      </ListCard>
      <div className="space-y-4">
        <ListCard title="Turnaj v číslech">
          {number("Zápasy", totals.matches, totals.draws > 0 ? counted(totals.draws, "remíza", "remízy", "remíz") : undefined)}
          {number("Góly", totals.goals, `${decimal(totals.goals / Math.max(1, totals.matches))} na zápas`)}
          {number("Střely", totals.shots, `${percent(totals.goals, totals.shots)} % skončilo gólem`)}
          {number("Zákroky brankářů", totals.saves)}
          {number("Tyčky a břevna", totals.posts)}
          {number("Góly do prázdné branky", totals.emptyNet)}
          {number("Tresty", totals.suspensions)}
          {totals.slips > 0 && number("Kiksy na parketách", totals.slips)}
          {totals.shootouts > 0 && number("Penaltové rozstřely", totals.shootouts)}
          {number("Zranění", totals.injuries)}
        </ListCard>
        <ListCard title="Kdy padají góly">
          {periods.map((p) => (
            <ListRow key={p.from} dense title={`${p.from}. až ${p.from + PERIOD - 1}. minuta`} trailing={<RowValue>{p.goals}</RowValue>}
              meta={<ProgressBar className="mt-1" size="sm" value={p.goals} max={busiest} label={`Góly od ${p.from}. minuty`} />} />
          ))}
        </ListCard>
        <ListCard title="Kde padá nejvíc gólů" count="na zápas">
          {venues.map((v) => <ListRow key={v.name} dense title={v.name} trailing={<RowValue sub={matchesOf(v.matches)}>{decimal(v.goals / v.matches)}</RowValue>} />)}
        </ListCard>
      </div>
    </Grid>
  );
}

/** Statistiky turnaje. Načítají se až po otevření záložky, stránka turnaje na ně nečeká. */
export function StatsTab({ data, teamId }: { data: CarpOverview; teamId: string }) {
  const [stats, setStats] = useState<CarpStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [section, setSection] = useTabParam(SECTIONS, "stat");
  useEffect(() => {
    let current = true;
    apiFetch<{ stats: CarpStats | null }>(`/api/teams/${teamId}/golden-carp/stats`)
      .then((r) => { if (current) { setStats(r.stats); setFailed(r.stats === null); } })
      .catch((e) => { console.error("statistiky turnaje:", e); if (current) setFailed(true); });
    return () => { current = false; };
  }, [teamId]);
  const ctx = useMemo<Context | null>(() => stats && ({
    stats, teamId, rounds: roundsPlayed(stats.teams), matches: new Map(data.matches.map((m) => [m.id, m])),
    clubs: new Map(data.matches.flatMap((m) => [m.home, m.away]).map((c) => [c.teamId, c])),
  }), [stats, teamId, data.matches]);

  if (failed) return <ErrorBox message="Statistiky se nepodařilo načíst. Zkus stránku otevřít znovu." />;
  if (!ctx) return <SectionLoading />;
  const me = ctx.stats.teams.find((t) => t.teamId === teamId);
  const sections = SECTIONS.filter((s) => s !== "muj-tym" || me);
  const active = sections.includes(section) ? section : "hraci";
  return (
    <div className="space-y-4">
      <ChoiceGroup<Section> ariaLabel="Čí statistiky" size="sm" columns={sections.length === 5 ? 5 : 4} value={active} onChange={setSection} options={sections.map((s) => ({ value: s, label: SECTION_LABEL[s] }))} />
      {active === "hraci" && <PlayersSection ctx={ctx} />}
      {active === "brankari" && <KeepersSection ctx={ctx} />}
      {active === "tymy" && <TeamsSection ctx={ctx} />}
      {active === "muj-tym" && me && <MyTeamSection ctx={ctx} me={me} />}
      {active === "rekordy" && <RecordsSection ctx={ctx} />}
    </div>
  );
}
