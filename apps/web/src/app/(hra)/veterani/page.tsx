"use client";

/** Liga veteránů: výběry lig z hráčů od 33 let. Co je zrovna na řadě, můj výběr, skupiny, zápasy a střelci. */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";
import { plural } from "@/lib/plural";
import { dayOf, untilOf, VETERAN_COLOR, whenOf, type MySquad, type VeteranMatch, type VeteranOverview } from "@/lib/veterans";
import { RoundPager } from "@/components/match/round-pager";
import { Button, EntityLink, ErrorBox, ListCard, ListEmpty, ListRow, PageHeader, PageLoading, RowValue, Tabs, useTabParam } from "@/components/ui";
import { ElectionCard, ReleaseCard, RewardsCard, SquadCard, SquadNameSheet, useVeteranAction, VeteransCard } from "./my-squad";
import { GroupCard, isMine, MatchBlock, SquadCrest } from "./parts";

const TAB_KEYS = ["vyber", "skupiny", "zapasy", "strelci"] as const;

function Hero({ data }: { data: VeteranOverview }) {
  const { matches, groups } = data;
  const squads = groups.reduce((sum, g) => sum + g.table.length, 0);
  return (
    <div className="relative overflow-hidden px-5 py-6 text-white" style={{ background: `linear-gradient(120deg, ${VETERAN_COLOR}, #8A6236)` }}>
      <div className="absolute -right-2 -bottom-7 text-[120px] leading-none font-heading font-[800] text-white/15 pointer-events-none select-none" aria-hidden="true">{data.rules.minAge}+</div>
      <div className="relative">
        <div className="text-sm text-white/80">Soutěž výběrů všech lig</div>
        <div className="mt-1 text-3xl font-heading font-[800] leading-none">Liga veteránů</div>
        <div className="mt-2 text-sm text-white/85">
          Hráči od {data.rules.minAge} let, {squads} {plural(squads, "výběr", "výběry", "výběrů")}
          {matches.length > 0 && <span className="block">{dayOf(matches[0].kickoffAt)} až {dayOf(matches[matches.length - 1].kickoffAt)}</span>}
        </div>
      </div>
    </div>
  );
}

/** Skupin je tolik, na kolik vyjdou ligy. Když je jediná, nemá smysl o skupině mluvit. */
const isGrouped = (data: VeteranOverview) => data.groups.length > 1;
const nextOf = (data: VeteranOverview, mine: MySquad) => data.matches.find((m) => m.status === "scheduled" && isMine(m, mine.squadId));
/** Výběr má odehráno. Skupiny nejsou stejně velké, ostatní tou dobou můžou ještě hrát. */
const isDone = (data: VeteranOverview, mine: MySquad) => data.cup!.status === "finished" || (data.cup!.status === "playing" && !nextOf(data, mine));
const opponentOf = (m: VeteranMatch, squadId: string) => (m.home.squadId === squadId ? m.away : m.home);

/** Výběr mojí ligy: jak se jmenuje, co je zrovna na řadě a co s tím můžu udělat. */
function StatusCard({ data, teamId, reload }: { data: VeteranOverview; teamId: string; reload: () => Promise<void> }) {
  const [naming, setNaming] = useState(false);
  const mine = data.mine;
  if (!mine) return <div className="px-4 py-4 text-sm text-ink/80">Tvoje liga letos výběr nemá. Zápasy ostatních si ale pustit můžeš.</div>;
  return (
    <>
      <ListRow leading={<SquadCrest squad={mine} size={36} />} title={mine.name} meta={mine.league}
        trailing={mine.isCoach && data.cup!.status !== "finished" ? <Button size="sm" variant="secondary" onClick={() => setNaming(true)}>Přejmenovat</Button> : undefined} />
      <Stage data={data} mine={mine} teamId={teamId} reload={reload} />
      {naming && <SquadNameSheet mine={mine} teamId={teamId} reload={reload} onClose={() => setNaming(false)} />}
    </>
  );
}

function Stage({ data, mine, teamId, reload }: { data: VeteranOverview; mine: MySquad; teamId: string; reload: () => Promise<void> }) {
  const { busy, send } = useVeteranAction(teamId, reload);
  const cup = data.cup!;
  if (cup.status === "voting") {
    return (
      <div className="px-4 py-4 space-y-1">
        <div className="font-heading font-bold text-base">Volí se vedoucí výběru</div>
        <p className="text-sm text-ink/80">Hlasuje se do {untilOf(cup.votingEndsAt)}. Potom vedoucí nominuje {data.rules.squadSize} hráčů a ty rozhodneš, koho z klubu pustíš.</p>
      </div>
    );
  }
  if (isDone(data, mine)) {
    const group = data.groups.find((g) => g.number === mine.group)!;
    const row = group.table.find((r) => r.squadId === mine.squadId)!;
    return (
      <div className="px-4 py-5 text-center space-y-1">
        <div className="text-2xl font-heading font-bold">{cup.status === "finished" && row.place === 1 ? "🏆 " : ""}{row.place}. místo{isGrouped(data) && ` ve skupině ${mine.group}`}</div>
        <div className="text-sm text-ink/80">{mine.club.prize > 0 ? `Tvůj klub z odměny dostal ${formatKc(mine.club.prize)}.` : mine.club.starts > 0 ? `Za puštěné hráče klub dostal ${formatKc(mine.club.money)}.` : "Z tvého klubu za výběr nikdo nehrál."}</div>
        {cup.status === "playing" && <div className="text-sm text-ink/80">Tvůj výběr má odehráno, pořadí se ještě může změnit.</div>}
      </div>
    );
  }
  const next = nextOf(data, mine);
  return (
    <div className="px-4 py-4 space-y-3">
      {cup.status === "nomination"
        ? <div className="font-heading font-bold text-base">Nominace do {untilOf(cup.nominationEndsAt)}</div>
        : next && (
          <div>
            <div className="text-sm text-muted">Další zápas {whenOf(next.kickoffAt)}</div>
            <div className="font-heading font-bold text-lg">{opponentOf(next, mine.squadId).name}</div>
            <div className="text-sm text-muted">{opponentOf(next, mine.squadId).league}</div>
          </div>
        )}
      {mine.isCoach ? (
        <>
          <p className="text-sm text-ink/80">Výběr vedeš ty. {mine.nominated ? "Nominaci můžeš kdykoli změnit." : `Vyber ${data.rules.squadSize} hráčů a náhradníky, jinak je vybere hra.`}</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/veterani/nominace" className="btn btn-primary btn-md">Nominace</Link>
            <Link href="/veterani/sestava" className="btn btn-secondary btn-md">Sestava</Link>
          </div>
        </>
      ) : mine.coach ? (
        <p className="text-sm text-ink/80">Výběr vede <Link href={`/manazer/${mine.coach.teamId}`} className="font-bold text-ink hover:underline">{mine.coach.manager ?? mine.coach.club}</Link>, <EntityLink type="team" id={mine.coach.teamId}>{mine.coach.club}</EntityLink>.</p>
      ) : (
        <>
          <p className="text-sm text-ink/80">Výběr nikdo nevede, hráče i sestavu vybírá hra.</p>
          {mine.canTakeOver && <Button disabled={busy} onClick={() => send("coach", {}, "Výběr se nepodařilo převzít")}>Vést výběr</Button>}
        </>
      )}
    </div>
  );
}

function MatchesTab({ data }: { data: VeteranOverview }) {
  const rounds = [...new Set(data.matches.map((m) => m.round))].sort((a, b) => a - b);
  const current = data.matches.find((m) => m.status === "scheduled")?.round ?? rounds.at(-1);
  return (
    <RoundPager pages={rounds.map((r) => ({ key: String(r), label: `${r}. kolo` }))} initialKey={current ? String(current) : null}>
      {(key) => {
        const matches = data.matches.filter((m) => m.round === Number(key));
        return <MatchBlock title={`${key}. kolo, ${dayOf(matches[0].kickoffAt)}`} matches={matches} mySquadId={data.mine?.squadId} grouped={isGrouped(data)} />;
      }}
    </RoundPager>
  );
}

function ScorersTab({ data }: { data: VeteranOverview }) {
  return (
    <ListCard title="Střelci">
      {!data.scorers.length && <ListEmpty icon="⚽">Střelci se objeví po prvním kole.</ListEmpty>}
      {data.scorers.map((s, i) => (
        <ListRow key={`${s.playerId}-${s.squad}`} dense href={`/hrac/${s.playerId}`} leading={<span className="text-meta font-bold text-muted">{i + 1}.</span>}
          title={s.name} meta={`${s.club} · ${s.squad}`} trailing={<RowValue sub={`${s.apps} z.`}>{s.goals}</RowValue>} />
      ))}
    </ListCard>
  );
}

function MineTab({ data, teamId, reload }: { data: VeteranOverview; teamId: string; reload: () => Promise<void> }) {
  const cup = data.cup!;
  const mine = data.mine!;
  const done = isDone(data, mine);
  const latest = data.matches.filter((m) => m.status === "simulated" && isMine(m, mine.squadId)).reverse();
  return (
    <div className="space-y-5">
      {cup.status === "voting" && mine.election.open && <ElectionCard mine={mine} endsAt={cup.votingEndsAt} teamId={teamId} reload={reload} />}
      {cup.status === "playing" && !done && <ReleaseCard mine={mine} teamId={teamId} reload={reload} />}
      <RewardsCard data={data} mine={mine} />
      {(cup.status === "voting" || cup.status === "nomination") && <VeteransCard mine={mine} minAge={data.rules.minAge} />}
      <MatchBlock title="Výsledky výběru" matches={latest} mySquadId={mine.squadId} grouped={isGrouped(data)} showDay />
      {(cup.status === "playing" || cup.status === "finished") && <SquadCard mine={mine} teamId={teamId} finished={done} />}
    </div>
  );
}

export default function VeteransPage() {
  const { teamId } = useTeam();
  const [data, setData] = useState<VeteranOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [tabParam, setTab] = useTabParam(TAB_KEYS);

  const load = useCallback(async () => {
    if (!teamId) return;
    try {
      setData(await apiFetch<VeteranOverview>(`/api/teams/${teamId}/veterans`));
      setFailed(false);
    } catch (e) {
      console.error("načtení Ligy veteránů:", e);
      setFailed(true);
    }
  }, [teamId]);
  useEffect(() => { void load(); }, [load]);

  if (!data && !failed) return <PageLoading />;
  const header = <PageHeader compact name="Liga veteránů" color={VETERAN_COLOR}>{null}</PageHeader>;
  if (!data || !teamId) return <>{header}<div className="page-container"><ErrorBox message="Ligu veteránů se nepodařilo načíst. Zkus stránku otevřít znovu." /></div></>;
  if (!data.cup) {
    return <>{header}<div className="page-container"><ListCard><ListEmpty icon="👴">Liga veteránů začne s novou sezónou. Každá liga pošle výběr hráčů od {data.rules.minAge} let a jeho vedoucího si zvolí manažeři.</ListEmpty></ListCard></div></>;
  }
  const items = [
    ...(data.mine ? [{ key: "vyber" as const, label: "Tvůj výběr" }] : []),
    { key: "skupiny" as const, label: isGrouped(data) ? "Skupiny" : "Tabulka" },
    { key: "zapasy" as const, label: "Zápasy" },
    { key: "strelci" as const, label: "Střelci" },
  ];
  const tab = items.some((i) => i.key === tabParam) ? tabParam : items[0].key;
  return (
    <>
      {header}
      <div className="page-container space-y-5">
        <div className="card overflow-hidden"><Hero data={data} /><StatusCard data={data} teamId={teamId} reload={load} /></div>
        <Tabs value={tab} onChange={setTab} ariaLabel="Liga veteránů" items={items} />
        {tab === "vyber" && data.mine && <MineTab data={data} teamId={teamId} reload={load} />}
        {tab === "skupiny" && <div className="space-y-5">{data.groups.map((g) => <GroupCard key={g.number} group={g} grouped={isGrouped(data)} mySquadId={data.mine?.squadId} />)}</div>}
        {tab === "zapasy" && <MatchesTab data={data} />}
        {tab === "strelci" && <ScorersTab data={data} />}
      </div>
    </>
  );
}
