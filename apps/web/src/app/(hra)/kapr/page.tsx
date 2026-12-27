"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTeam } from "@/context/team-context";
import { apiAction, apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";
import {
  Button, ChoiceGroup, DataTable, EntityCell, ErrorBox, ListCard, ListEmpty, ListRow, PageHeader, PageLoading, RowIcon, RowValue, StatusChip, Tabs, useTabParam,
} from "@/components/ui";
import {
  BRACKETS, CARP_COLOR, STAGES, carpDate, carpDay, carpTime, matchTitle, type CarpGroup, type CarpMatch, type CarpOverview, type FinalPlace, type ScoutTask,
} from "@/lib/golden-carp";
import { CarpMark, Crest, MatchBlock, isMine } from "./parts";
import { StatsTab } from "./stats-tab";
import { PlanCard, RosterCard } from "./team-tab";

const TAB_KEYS = ["dnes", "taktika", "tym", "tabulky", "statistiky", "skauti", "pravidla", "kluby"] as const;
const PLACE: Record<FinalPlace, string> = {
  winner: "Zlatý kapr je tvůj!", final: "Stříbro z Kapra", third: "Bronz z Kapra", fourth: "Čtvrté místo v Kaprovi", qf: "Čtvrtfinále Kapra", r16: "Osmifinále Kapra",
  salad_winner: "Vítěz Bramborového salátu", salad_final: "Druhé místo v Bramborovém salátu", salad_third: "Třetí místo v Bramborovém salátu", salad_fourth: "Čtvrté místo v Bramborovém salátu", salad_qf: "Čtvrtfinále Bramborového salátu", salad_r16: "Osmifinále Bramborového salátu",
};
/** Řádky odměn: jak se místo jmenuje v pavouku. */
const PRIZE_ROW: Record<FinalPlace, string> = {
  winner: "Vítěz", final: "Finalista", third: "Třetí místo", fourth: "Čtvrté místo", qf: "Čtvrtfinalisté", r16: "Osmifinalisté",
  salad_winner: "Vítěz", salad_final: "Finalista", salad_third: "Třetí místo", salad_fourth: "Čtvrté místo", salad_qf: "Čtvrtfinalisté", salad_r16: "Osmifinalisté",
};
const AWARD_ICON: Record<string, string> = { scorer: "🐠", keeper: "🥅", veteran: "🐟", youngster: "🐣" };

function Hero({ data }: { data: CarpOverview }) {
  const carp = data.carp!;
  return (
    <div className="relative overflow-hidden px-5 py-6 text-white" style={{ background: `linear-gradient(120deg, ${CARP_COLOR}, #1B6070)` }}>
      <CarpMark size={190} className="absolute -right-6 -bottom-5 opacity-90 pointer-events-none sm:right-6" />
      <div className="relative max-w-[55%] sm:max-w-[65%]">
        <div className="text-sm text-white/80">Vánoční halový turnaj {carp.year}</div>
        <div className="mt-1 text-3xl font-heading font-[800] leading-none">O zlatého kapra</div>
        <div className="mt-2 text-sm text-white/85"><span className="block">{carpDate(carp.firstDay)} až {carpDate(carp.finalDay)}</span><span className="block">{carp.teamCount} týmů hraje o {formatKc(carp.prizes.total)}</span></div>
      </div>
    </div>
  );
}

/** Přihláška, stav klubu a výsledek. Jedna karta pod záhlavím podle toho, co je zrovna na řadě. */
function StatusCard({ data, teamId, busy, onEntry }: { data: CarpOverview; teamId: string; busy: boolean; onEntry: (join: boolean) => void }) {
  const carp = data.carp!;
  const me = data.me;
  if (carp.status === "registration") {
    const joined = me?.status === "registered";
    return (
      <div className="px-4 py-4 space-y-3">
        <div className="font-heading font-bold text-base">Přihlášky do {carpDay(carp.deadlineAt.slice(0, 10))} {carpTime(carp.deadlineAt)}</div>
        {!me && <p className="text-sm text-muted">Tvůj klub pozvánku na turnaj nemá.</p>}
        {me && !joined && (
          <>
            <p className="text-sm text-ink/80">Startovné {formatKc(carp.entryFee)} se strhne až při losu. Když ho mít nebudeš, vezme se z odměny. Odměnu dostane každý účastník, vítěz {formatKc(carp.prizes.places[0].prize)} a živého kapra.</p>
            <Button size="lg" className="w-full sm:w-auto" disabled={busy} onClick={() => onEntry(true)}>{busy ? "Přihlašuji…" : "Přihlásit klub"}</Button>
          </>
        )}
        {joined && (
          <>
            <div className="rounded-soft border border-pitch-300 bg-pitch-50 px-3 py-2.5 text-sm">
              <span className="font-heading font-bold text-pitch-600">{me.substitute > 0 ? `Jsi ${me.substitute}. náhradník.` : "Tvůj klub je přihlášený."}</span>
              <span className="text-ink/80"> {me.substitute > 0 ? "Když se někdo odhlásí, hraješ. Dozvíš se to při losu." : `Připrav si sestavu a taktiku, první zápas hraješ ${carpDate(carp.firstDay)} ve 12:00.`}</span>
            </div>
            <Button variant="ghost" disabled={busy} onClick={() => onEntry(false)}>{busy ? "Odhlašuji…" : "Odhlásit klub"}</Button>
          </>
        )}
      </div>
    );
  }
  if (carp.status === "finished" && carp.winner) {
    const fate = carp.fate === "river" ? "Kapr plave v Blanici." : carp.fate === "dinner" ? "Kapra snědla kabina." : carp.fate === "bathtub" ? (carp.mascotName ? `Kapr ${carp.mascotName} bydlí ve vaně.` : "Kapr bydlí ve vaně.") : "O osudu kapra se rozhoduje.";
    return (
      <div className="px-4 py-5 text-center space-y-1">
        <div className="text-sm text-muted">Zlatého kapra vyhrál</div>
        <Link href={`/tym/${carp.winner.teamId}`} className="inline-flex items-center gap-2 text-2xl font-heading font-bold hover:underline"><Crest club={carp.winner} size={32} />{carp.winner.name}</Link>
        <div className="text-sm text-ink/80">{fate}</div>
        {carp.saladWinner && <div className="text-sm text-muted">Bramborový salát: <Link href={`/tym/${carp.saladWinner.teamId}`} className="font-bold text-ink hover:underline">{carp.saladWinner.name}</Link></div>}
        {me?.finalPlace && <div className="pt-2"><StatusChip tone="ok">{PLACE[me.finalPlace]}</StatusChip></div>}
      </div>
    );
  }
  if (carp.status === "cancelled") return <div className="px-4 py-4 text-sm text-muted">Letos se nikdo nepřihlásil, turnaj se nehraje.</div>;
  if (carp.status === "drawing") return <div className="px-4 py-4 text-sm text-ink">Přihlášky jsou uzavřené, právě se losuje.</div>;
  if (!me?.inField) return <div className="px-4 py-4 text-sm text-ink/80">Tvůj klub letos nehraje. Záznamy zápasů si ale pustit můžeš.</div>;
  const next = nextMatches(data, teamId);
  if (next.length === 0) return <div className="px-4 py-4 text-sm text-ink/80">{me.alive ? "Dalšího soupeře se dozvíš po dohrání dnešních zápasů." : "Turnaj pro tebe skončil. Záznamy ostatních zápasů si můžeš pustit dál."}</div>;
  return (
    <div className="px-4 py-4 space-y-2">
      <div className="text-sm text-muted">Hraješ {next[0].day === data.today ? "dnes" : carpDay(next[0].day)} · {matchTitle(next[0])}</div>
      {next.map((m) => {
        const opponent = opponentOf(m, teamId);
        return (
          <div key={m.id} className="flex items-center gap-2 font-heading font-bold text-lg">
            <span className="w-12 shrink-0 text-base tabular-nums text-muted">{carpTime(m.kickoffAt)}</span><Crest club={opponent} size={28} /><span className="truncate">{opponent.name}</span>
          </div>
        );
      })}
      <div className="text-sm text-ink/80"><span className="font-bold">{next[0].venue}.</span> {next[0].quirk}</div>
    </div>
  );
}

const opponentOf = (m: CarpMatch, teamId: string) => (m.home.teamId === teamId ? m.away : m.home);

/** Moje nejbližší neodehrané zápasy, všechny z jednoho dne a popořadě. */
function nextMatches(data: CarpOverview, teamId: string): CarpMatch[] {
  const mine = data.matches.filter((m) => isMine(m, teamId) && m.status !== "done").sort((a, b) => a.kickoffAt.localeCompare(b.kickoffAt));
  return mine.filter((m) => m.day === mine[0].day);
}

/** Zápasy, které klub teprve čekají, od nejbližšího. */
const upcoming = (data: CarpOverview, teamId: string) =>
  data.matches.filter((m) => isMine(m, teamId) && m.status !== "done").sort((a, b) => a.kickoffAt.localeCompare(b.kickoffAt));

/** Proti komu bude nejbližší polední a nejbližší večerní zápas. */
function planHints(data: CarpOverview, teamId: string): [string, string] {
  const mine = upcoming(data, teamId);
  const hint = (time: string, when: string) => {
    const m = mine.find((x) => carpTime(x.kickoffAt) === time);
    return m ? `${m.day === data.today ? "dnes" : carpDay(m.day)} ${when} proti ${opponentOf(m, teamId).name}` : when;
  };
  return [hint("12:00", "ve 12:00"), hint("18:00", "v 18:00")];
}

function GroupsTab({ groups, teamId }: { groups: CarpGroup[]; teamId: string }) {
  const sorted = [...groups].sort((a, b) => Number(b.rows.some((r) => r.teamId === teamId)) - Number(a.rows.some((r) => r.teamId === teamId)));
  return (
    <div className="space-y-5">
      {sorted.map((g) => (
        <section key={g.code}>
          <div className="px-1 mb-2">
            <h3 className="font-heading font-bold text-base text-ink">Skupina {g.code}, {g.name}</h3>
            <p className="text-meta text-muted">{g.venue}. {g.quirk}</p>
          </div>
          <ListCard>
            <DataTable rows={g.rows} rowKey={(r) => r.teamId} rowHref={(r) => `/tym/${r.teamId}`} empty="Skupina se teprve losuje."
              rowTone={(r) => ({ own: r.teamId === teamId, bar: r.toCarp ? "up" : undefined })}
              columns={[
                { key: "pos", header: "#", width: "w-10", align: "center", cell: (r) => <span className={`font-bold ${r.toCarp ? "text-pitch-600" : "text-muted"}`}>{r.position}</span> },
                { key: "team", header: "Klub", align: "left", cell: (r) => <EntityCell leading={<Crest club={r} />} name={r.name ?? ""} bold={r.teamId === teamId} meta={`skóre ${r.goalsFor}:${r.goalsAgainst}`} metaMobileOnly /> },
                { key: "played", header: "Z", title: "Zápasy", width: "w-10", cell: (r) => r.played },
                { key: "score", header: "Skóre", width: "w-16", priority: 2, cell: (r) => `${r.goalsFor}:${r.goalsAgainst}` },
                { key: "points", header: "Body", width: "w-14", emphasis: true, cell: (r) => r.points },
              ]} />
          </ListCard>
        </section>
      ))}
      <p className="px-1 text-meta text-muted">Zelený proužek znamená boj o Zlatého kapra, ostatní jdou o Bramborový salát. Po skupině nikdo nekončí.</p>
    </div>
  );
}

function BracketTab({ data, teamId }: { data: CarpOverview; teamId: string }) {
  const stages = ["final", "third", "sf", "qf", "scale", "r16"] as const;
  const knockout = data.matches.filter((m) => m.bracket !== "group");
  const [bracket, setBracket] = useState<"carp" | "salad" | "groups">(() => (knockout.some((m) => m.bracket === "salad" && isMine(m, teamId)) ? "salad" : "carp"));
  return (
    <div className="space-y-5">
      <ChoiceGroup ariaLabel="Pavouk" columns={3} value={bracket} onChange={setBracket}
        options={[{ value: "carp", label: BRACKETS.carp }, { value: "salad", label: BRACKETS.salad }, { value: "groups", label: "Skupiny" }]} />
      {bracket === "groups" ? <GroupsTab groups={data.groups} teamId={teamId} /> : stages.map((s) => <MatchBlock key={s} title={STAGES[s]} matches={knockout.filter((m) => m.bracket === bracket && m.stage === s)} myTeamId={teamId} />)}
    </div>
  );
}

function ScoutsTab({ data, teamId, onSaved }: { data: CarpOverview; teamId: string; onSaved: () => void }) {
  const editable = data.me?.status === "registered" && (data.carp!.status === "registration" || data.me.inField) && data.carp!.status !== "finished";
  const [busy, setBusy] = useState<string | null>(null);
  const change = async (id: string, task: ScoutTask | "home") => {
    setBusy(id);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/golden-carp/scouts/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: task === "home" ? null : task }),
    }), "Úkol skauta se nepodařilo uložit");
    setBusy(null);
    if (ok) onSaved();
  };
  return (
    <div className="space-y-4">
      <p className="px-1 text-sm text-ink/80">
        Skaut stojí {formatKc(500)} za hrací den, strhne se až po odvedené práci. Hlídat hráče může i po tvém vyřazení, dokud ho nepošleš domů.
      </p>
      {data.scouts.length === 0 && (
        <ListCard><ListEmpty icon="🔍">Klub nemá žádného skauta. <Link href="/zamestnanci" className="font-bold text-pitch-600 hover:underline">Najmout zaměstnance</Link></ListEmpty></ListCard>
      )}
      {data.scouts.map((s) => (
        <div key={s.id} className="card p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0"><div className="text-body font-bold text-ink truncate">{s.name}</div><div className="text-meta text-muted">{s.level}</div></div>
            {s.daysWorked > 0 && <StatusChip>{s.daysWorked === 1 ? "1 den v hale" : s.daysWorked < 5 ? `${s.daysWorked} dny v hale` : `${s.daysWorked} dní v hale`}</StatusChip>}
          </div>
          <ChoiceGroup<ScoutTask | "home"> ariaLabel={`Úkol skauta ${s.name}`} columns={3} value={s.task ?? "home"} onChange={(t) => change(s.id, t)}
            options={[
              { value: "home", label: "Zůstane doma", disabled: !editable || busy === s.id },
              { value: "players", label: "Hledat hráče", hint: "večer tip v Telefonu", disabled: !editable || busy === s.id },
              { value: "opponent", label: "Okouknout soupeře", hint: "zpráva před každým zápasem", disabled: !editable || busy === s.id },
            ]} />
        </div>
      ))}
    </div>
  );
}

function Rule({ icon, title, children }: { icon: string; title: string; children: React.ReactNode }) {
  return <ListRow leading={<RowIcon>{icon}</RowIcon>} title={title} detail={children} />;
}

function RulesTab({ data }: { data: CarpOverview }) {
  const { prizes, entryFee } = data.carp!;
  const fees = prizes.total - prizes.fromSponsor;
  return (
    <div className="space-y-5">
      <ListCard title="Propozice">
        <Rule icon="⚽" title="Jak se hraje">Čtyři v poli a brankář, 2× 10 minut. Tým má tři čtveřice, které se střídají. Zápasy se odehrají samy podle toho, co nastavíš předem, a záznam si pustíš, kdy budeš chtít.</Rule>
        <Rule icon="👥" title="Sestava">Na každý zápas si vybereš 15 hráčů z celého kádru, i z dorostu. Na poledne a na večer můžeš mít každou jinou, takže se protočí všichni.</Rule>
        <Rule icon="📅" title="Kdy">Každý hrací den dva zápasy, ve 12:00 a v 18:00. Od 27. do 29. prosince skupiny, 30. prosince osmifinále a čtvrtfinále, na Silvestra volno a 1. ledna semifinále a finále.</Rule>
        <Rule icon="🐟" title="O co">Skupiny jsou čtyři po osmi a v každém ze šesti zápasů máš jiného soupeře. První čtyři jdou na Zlatého kapra, ostatní na Bramborový salát. Remízu ve vyřazovací části rozhodnou penalty.</Rule>
        <Rule icon="🪙" title="Když prohraješ">Po skupině nikdo nekončí a každý odehraje nejmíň osm zápasů. Kdo prohraje osmifinále, hraje ještě o kapří šupinu do peněženky, kdo semifinále, hraje o třetí místo.</Rule>
        <Rule icon="🔁" title="Styly">Klepaná přehraje zalezlé, zalezlí přehrají nátlak a nátlak přehraje klepanou. Nátlak bere nejvíc sil.</Rule>
        <Rule icon="🦵" title="Nohy">Každý zápas bere síly a je to vidět i na kondici v kádru. Odpoledne se jich vrátí jen trochu a přes noc víc, ale nikdy všechny. Kdo tahá turnaj s jednou čtveřicí, ve finále už neběhá. Hráč, kterému dáš volno, si odpočine.</Rule>
        <Rule icon="🏠" title="Haly">Každá skupina má svou halu a každá hala něco vyvádí. Vyřazovací část se hraje ve velké hale v Prachaticích.</Rule>
        <Rule icon="🩹" title="Co zůstane do ligy">Zranění i únava. Po turnaji se kondice každou noc vrací jako po ligovém zápase, zranění platí i v lize. Kdo si v hale zahraje, přestane se zlobit, že sedí na lavičce.</Rule>
      </ListCard>
      <ListCard title="Hlavní sponzor">
        <ListRow leading={<RowIcon>🎣</RowIcon>} title={prizes.sponsor} meta="peníze i živý kapr" trailing={<RowValue>{formatKc(prizes.fromSponsor)}</RowValue>} />
        <ListRow leading={<RowIcon>🎟️</RowIcon>} title="Startovné" meta={`${fees / entryFee} klubů po ${formatKc(entryFee)}`} trailing={<RowValue>{formatKc(fees)}</RowValue>} />
      </ListCard>
      {(["carp", "salad"] as const).map((b) => (
        <ListCard key={b} title={`Odměny: ${BRACKETS[b]}`}>
          {prizes.places.filter((p) => p.place.startsWith("salad_") === (b === "salad")).map((p) => (
            <ListRow key={p.place} dense title={PRIZE_ROW[p.place]} meta={p.place === "winner" ? "a živý kapr k tomu" : p.clubs > 1 ? `${p.clubs} kluby, každý`.replace(/^8 kluby/, "8 klubů") : undefined}
              trailing={<RowValue>{formatKc(p.prize)}</RowValue>} />
          ))}
          <ListRow dense title="Kapří šupina" meta="4 vítězové, navíc k odměně za osmifinále" trailing={<RowValue>{formatKc(prizes.scale)}</RowValue>} />
        </ListCard>
      ))}
    </div>
  );
}

/** Kdo jede. Trenéři v pořadí, v jakém se přihlásili, kluby s AI trenérem jen doplní volná místa. */
function EntrantsTab({ data, teamId }: { data: CarpOverview; teamId: string }) {
  const places = data.carp!.teamCount;
  const coaches = data.entrants.filter((e) => !e.isAi);
  const fillers = data.entrants.filter((e) => e.isAi);
  return (
    <div className="space-y-5">
      <ListCard title="Přihlášení trenéři" count={coaches.length}>
        {coaches.length === 0 && <ListEmpty icon="🐟">Zatím se nikdo nepřihlásil. Buď první.</ListEmpty>}
        {coaches.map((e, i) => (
          <ListRow key={e.teamId} dense href={`/tym/${e.teamId}`} leading={<Crest club={e} size={22} />} title={e.name}
            trailing={e.teamId === teamId || i >= places ? <StatusChip tone={i >= places ? undefined : "ok"}>{i >= places ? `${i + 1 - places}. náhradník` : "tvůj klub"}</StatusChip> : undefined} />
        ))}
      </ListCard>
      {fillers.length > 0 && (
        <ListCard title="Kluby s AI trenérem" count={fillers.length}>
          {fillers.map((e) => <ListRow key={e.teamId} dense href={`/tym/${e.teamId}`} leading={<Crest club={e} size={22} />} title={e.name} />)}
        </ListCard>
      )}
      <p className="px-1 text-meta text-muted">Míst je {places} a přednost mají trenéři podle toho, kdo se přihlásil dřív. Kluby s AI trenérem doplní jen volná místa.</p>
    </div>
  );
}

function Results({ data, onStats }: { data: CarpOverview; onStats: () => void }) {
  return (
    <>
      {data.awards.length > 0 && (
        <ListCard title="Ceny pro hráče">
          {data.awards.map((a) => <ListRow key={a.key} href={`/hrac/${a.playerId}`} leading={<RowIcon>{AWARD_ICON[a.key] ?? "🏅"}</RowIcon>} title={`${a.name}: ${a.playerName}`} meta={`${a.what}, ${a.teamName}`} />)}
        </ListCard>
      )}
      {data.scorers.length > 0 && (
        <ListCard title="Střelci" controls={<Button variant="ghost" size="sm" onClick={onStats}>Všechny statistiky</Button>}>
          {data.scorers.slice(0, 5).map((s, i) => <ListRow key={s.player_id} dense href={`/hrac/${s.player_id}`} leading={<span className="text-meta font-bold text-muted">{i + 1}.</span>} title={s.name} meta={s.team} trailing={<RowValue sub={`${s.matches} z.`}>{s.goals}</RowValue>} />)}
        </ListCard>
      )}
    </>
  );
}

function TodayTab({ data, teamId, onStats }: { data: CarpOverview; teamId: string; onStats: () => void }) {
  const days = [...new Set(data.matches.map((m) => m.day))].sort();
  const current = days.find((d) => data.matches.some((m) => m.day === d && m.status !== "done")) ?? days.at(-1);
  const previous = days.filter((d) => current && d < current && data.matches.some((m) => m.day === d && m.status === "done")).at(-1);
  const of = (day?: string): CarpMatch[] => data.matches.filter((m) => m.day === day);
  const over = data.carp?.status === "finished";
  return (
    <div className="space-y-5">
      {over && <Results data={data} onStats={onStats} />}
      {current && <MatchBlock title={over ? "Finálový den" : current === data.today ? "Hraje se dnes" : `Hraje se ${carpDay(current)}`} matches={of(current)} myTeamId={teamId} showStage />}
      {previous && <MatchBlock title={`Výsledky ${carpDay(previous)}`} matches={of(previous)} myTeamId={teamId} showStage />}
      {!over && <Results data={data} onStats={onStats} />}
    </div>
  );
}

export default function GoldenCarpPage() {
  const { teamId } = useTeam();
  const [data, setData] = useState<CarpOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tabParam, setTab] = useTabParam(TAB_KEYS);

  const load = useCallback(async () => {
    if (!teamId) return;
    try {
      setData(await apiFetch<CarpOverview>(`/api/teams/${teamId}/golden-carp`));
      setFailed(false);
    } catch (e) {
      console.error("načtení turnaje O zlatého kapra:", e);
      setFailed(true);
    }
  }, [teamId]);
  useEffect(() => { void load(); }, [load]);
  const changeEntry = async (join: boolean) => {
    setBusy(true);
    await apiAction(apiFetch(`/api/teams/${teamId}/golden-carp/entry`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ join }) }), join ? "Klub se nepodařilo přihlásit" : "Klub se nepodařilo odhlásit");
    await load();
    setBusy(false);
  };

  if (!data && !failed) return <PageLoading />;
  const header = <PageHeader compact name="O zlatého kapra" detail="Vánoční halový turnaj" color={CARP_COLOR}>{null}</PageHeader>;
  if (!data || !teamId) return <>{header}<div className="page-container"><ErrorBox message="Turnaj se nepodařilo načíst. Zkus stránku otevřít znovu." /></div></>;
  if (!data.carp) {
    return <>{header}<div className="page-container"><ListCard><ListEmpty icon="🐟">Halový turnaj O zlatého kapra se hraje mezi svátky. Pozvánka ti přijde do Telefonu.</ListEmpty></ListCard></div></>;
  }
  const drawn = data.groups.length > 0;
  const knockout = data.matches.some((m) => m.bracket !== "group");
  const joined = data.me?.status === "registered" && (!drawn || data.me.inField);
  const items = [
    ...(drawn ? [{ key: "dnes" as const, label: "Zápasy" }] : []),
    ...(joined && (!drawn || data.me?.alive) ? [{ key: "taktika" as const, label: "Taktika" }] : []),
    ...(joined ? [{ key: "tym" as const, label: "Sestava" }] : []),
    ...(drawn ? [{ key: "tabulky" as const, label: knockout ? "Pavouk" : "Skupiny" }] : []),
    ...(data.matches.some((m) => m.status === "done") ? [{ key: "statistiky" as const, label: "Statistiky" }] : []),
    ...(joined ? [{ key: "skauti" as const, label: "Skauti" }] : []),
    { key: "pravidla" as const, label: "Pravidla" },
    // Po losu jsou všechny kluby vidět ve skupinách.
    ...(drawn ? [] : [{ key: "kluby" as const, label: "Přihlášení" }]),
  ];
  // Kdo ještě není přihlášený, vidí rovnou pravidla, ne prázdnou taktiku.
  const tab = items.some((i) => i.key === tabParam) ? tabParam : items[0].key;
  return (
    <>
      {header}
      <div className="page-container space-y-5">
        <div className="card overflow-hidden"><Hero data={data} /><StatusCard data={data} teamId={teamId} busy={busy} onEntry={changeEntry} /></div>
        {data.incident && (
          <ListCard title="Správce haly čeká na odpověď">
            <ListRow href={data.me?.convId ? `/telefon/${data.me.convId}` : "/telefon"} leading={<RowIcon>💬</RowIcon>} detail={data.incident.text} trailing={<StatusChip tone="warn">do {carpDate(data.incident.until.slice(0, 10))} {carpTime(data.incident.until)}</StatusChip>} />
          </ListCard>
        )}
        {items.length > 1 && <Tabs value={tab} onChange={setTab} ariaLabel="Turnaj O zlatého kapra" items={items} />}
        {tab === "dnes" && <TodayTab data={data} teamId={teamId} onStats={() => setTab("statistiky")} />}
        {tab === "taktika" && data.me && <PlanCard plan={data.me.plan} hints={planHints(data, teamId)} locked={data.me.playing} teamId={teamId} onSaved={load} />}
        {tab === "tym" && (data.squad && data.me
          ? <RosterCard squad={data.squad} ownRoster={data.me.ownRoster} hints={planHints(data, teamId)} next={upcoming(data, teamId)[0]?.kickoffAt} locked={data.me.playing} teamId={teamId} onSaved={load} />
          : <ListCard><ListEmpty icon="👥">Turnaj pro tebe skončil, sestavu už nikdo nepotřebuje.</ListEmpty></ListCard>)}
        {tab === "tabulky" && (knockout ? <BracketTab data={data} teamId={teamId} /> : <GroupsTab groups={data.groups} teamId={teamId} />)}
        {tab === "statistiky" && <StatsTab data={data} teamId={teamId} />}
        {tab === "skauti" && <ScoutsTab data={data} teamId={teamId} onSaved={load} />}
        {tab === "pravidla" && <RulesTab data={data} />}
        {tab === "kluby" && <EntrantsTab data={data} teamId={teamId} />}
      </div>
    </>
  );
}
