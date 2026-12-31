"use client";

/** Výběr mojí ligy: moji hráči a jestli je pustím, co z toho klub má a kdo jede. */

import { useState, type ReactNode } from "react";
import { ElevenCard, type Eleven } from "@/components/players/eleven-card";
import { ChoiceGroup, DataTable, EntityCell, EntityLink, ListCard, ListEmpty, ListRow, matchRatingTone, PositionBadge, RatingPill, ratingTone, RowIcon, RowValue, StatusChip } from "@/components/ui";
import { apiAction, apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";
import { goalsCount, markOf, matchesCount, POSITION_NAME, yearsOld, type MySquad, type SquadPlayer, type VeteranOverview } from "@/lib/veterans";

const JSON_HEADERS = { "Content-Type": "application/json" };
type Send = (path: string, body: Record<string, unknown>, failure: string) => Promise<boolean>;

/** Odešle změnu a načte stránku znovu. */
export function useVeteranAction(teamId: string, reload: () => Promise<void>): { busy: boolean; send: Send } {
  const [busy, setBusy] = useState(false);
  const send: Send = async (path, body, failure) => {
    setBusy(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/veterans/${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) }), failure);
    await reload();
    setBusy(false);
    return ok;
  };
  return { busy, send };
}

/** Co klub za puštěné hráče dostává, vpravo co už má. */
export function RewardsCard({ data, mine }: { data: VeteranOverview; mine: MySquad }) {
  const { rules } = data;
  const { club } = mine;
  const finished = data.cup?.status === "finished";
  const prize = data.groups.find((g) => g.number === mine.group)?.prize;
  const got = (value: number, text: string) => (club.starts || finished ? <RowValue tone={value > 0 ? "plus" : undefined}>{text}</RowValue> : undefined);
  const fees = club.money - club.prize;
  return (
    <ListCard title="Co z toho klub má" count={club.starts ? `tvoji hráči nastoupili ${club.starts}×` : undefined}>
      <ListRow leading={<RowIcon>💰</RowIcon>} title={`${formatKc(rules.fee)} za zápas hráče`} trailing={got(fees, formatKc(fees))} />
      <ListRow leading={<RowIcon>🏘️</RowIcon>} title={`+${rules.favor} přízeň obce za zápas hráče`} detail="Roste s ní dotace a od 55 obec nabídne, že zaplatí většinu opravy trávníku." trailing={got(club.favor, `+${club.favor}`)} />
      <ListRow leading={<RowIcon>🎓</RowIcon>} title="Mladí se učí rychleji"
        detail={`Hráči do 21 let o ${rules.youthPct} % za každý zápas veterána, nejvýš o ${rules.youthPctMax} %, do konce sezóny.${club.teaching.names.length ? ` Učí je ${club.teaching.names.join(", ")}.` : ""}`}
        trailing={got(club.teaching.pct, `+${club.teaching.pct} %`)} />
      {prize && (
        <ListRow leading={<RowIcon>🏆</RowIcon>} title="Odměna za umístění"
          detail={`${formatKc(prize.winner)} za první místo, ${formatKc(prize.runnerUp)} za druhé. Dělí se podle zápasů hráčů. Vítězům přibude i pohár a reputace.`}
          trailing={finished ? got(club.prize, formatKc(club.prize)) : undefined} />
      )}
    </ListCard>
  );
}

const REASON: Record<NonNullable<SquadPlayer["reason"]>, string> = { refused: "nepustili ho", injured: "zraněný", busy: "hraje za klub" };

function StateChip({ p }: { p: SquadPlayer }) {
  if (p.going) return <StatusChip tone="ok">Jede</StatusChip>;
  if (p.reason) return <StatusChip tone={p.reason === "busy" ? "neutral" : "warn"}>{p.reason === "refused" ? "Zůstává doma" : p.reason === "injured" ? "Zraněný" : "Hraje za klub"}</StatusChip>;
  return <StatusChip>Náhradník</StatusChip>;
}

/** Moji nominovaní hráči. Rozhodnutí jde kdykoli změnit, bez odpovědi hráč jede. */
export function ReleaseCard({ mine, teamId, reload }: { mine: MySquad; teamId: string; reload: () => Promise<void> }) {
  const { busy, send } = useVeteranAction(teamId, reload);
  const own = mine.players.filter((p) => p.clubId === teamId);
  if (!own.length) return <ListCard title="Tvoji hráči ve výběru"><ListEmpty icon="👴">Z tvého klubu teď v nominaci nikdo není.</ListEmpty></ListCard>;
  return (
    <ListCard title="Tvoji hráči ve výběru" count="bez odpovědi jedou">
      <div className="divide-y divide-line-soft">
        {own.map((p) => (
          <div key={p.playerId} className="px-4 py-3 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <EntityLink type="player" id={p.playerId} className="text-body font-bold">{p.name}</EntityLink>
                <div className="text-meta text-muted">{[POSITION_NAME[p.position], yearsOld(p.age), `hodnocení ${p.rating}`, `kondice ${p.condition} %`, p.apps ? matchesCount(p.apps) : null, p.goals ? goalsCount(p.goals) : null, p.avg !== null ? `známka ${markOf(p.avg)}` : null].filter(Boolean).join(" · ")}</div>
              </div>
              <StateChip p={p} />
            </div>
            <ChoiceGroup<"go" | "stay"> ariaLabel={`Pustit do výběru, ${p.name}`} columns={2} value={p.release === "released" ? "go" : p.release === "refused" ? "stay" : null}
              onChange={(v) => void send("release", { playerId: p.playerId, go: v === "go" }, "Rozhodnutí se nepodařilo uložit")}
              options={[
                { value: "go", label: "Pustit", hint: "zlepší mu to náladu", disabled: busy || !p.canDecide },
                { value: "stay", label: "Nepustit", hint: "naštve ho to", disabled: busy || !p.canDecide },
              ]} />
          </div>
        ))}
      </div>
    </ListCard>
  );
}

/** Koho z mého klubu může výběr vzít. */
export function VeteransCard({ mine, minAge }: { mine: MySquad; minAge: number }) {
  return (
    <ListCard title={`Tvoji hráči od ${minAge} let`} count={mine.club.veterans.length || undefined}>
      {!mine.club.veterans.length && <ListEmpty icon="👴">V kádru nikoho takového nemáš, z tvého klubu nemá kdo jet.</ListEmpty>}
      {mine.club.veterans.map((p) => (
        <ListRow key={p.playerId} dense href={`/hrac/${p.playerId}`} title={p.name} meta={`${POSITION_NAME[p.position]} · ${yearsOld(p.age)}`} trailing={<RatingPill value={p.rating} tone={ratingTone(p.rating)} />} />
      ))}
    </ListCard>
  );
}

/** Karty: „2× žlutá“ jako barevný obdélníček s počtem. */
export function CardMarks({ yellow, red }: { yellow: number; red: number }) {
  if (!yellow && !red) return <>-</>;
  const mark = (count: number, color: string, label: string) => count > 0 && (
    <span className="inline-flex items-center gap-1" title={`${label}: ${count}`}><span className={`inline-block w-2.5 h-3.5 rounded-[1px] ${color}`} />{count > 1 && count}</span>
  );
  return <span className="inline-flex items-center gap-1.5">{mark(yellow, "bg-gold-400", "Žluté karty")}{mark(red, "bg-card-red", "Červené karty")}</span>;
}

/** Kdo by teď za výběr nastoupil. Stejnou jedenáctku postaví i zápas. */
function StartingElevenCard({ eleven }: { eleven: Eleven }) {
  return <ElevenCard title="Základní jedenáctka" eleven={eleven} note="Vybírá se podle hodnocení, známek a formy." />;
}

/** Jedenáctka vedle dvou karet, na telefonu mezi nimi. Bez jedenáctky jsou karty pod sebou. */
export function BesideEleven({ eleven, top, bottom }: { eleven: Eleven | null; top: ReactNode; bottom: ReactNode }) {
  if (!eleven) return <>{top}{bottom}</>;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 lg:grid-rows-[auto_1fr] gap-5 items-start">
      <div className="min-w-0">{top}</div>
      <div className="min-w-0 lg:row-span-2"><StartingElevenCard eleven={eleven} /></div>
      <div className="min-w-0">{bottom}</div>
    </div>
  );
}

/** Celá nominace: kdo na nejbližší zápas jede, kdo je v záloze a proč někdo chybí. Po soutěži kdo hrál. */
export function SquadCard({ players, teamId, finished }: { players: SquadPlayer[]; teamId: string | null; finished: boolean }) {
  const going = players.filter((p) => p.going);
  const average = (value: (p: SquadPlayer) => number) => Math.round(going.reduce((sum, p) => sum + value(p), 0) / Math.max(1, going.length));
  const rank = (p: SquadPlayer) => (p.going ? 0 : p.reason ? 2 : 1);
  // Na telefonu je místo jen na dvě známky: před prvním zápasem ta z klubu, potom ta za výběr.
  const played = players.some((p) => p.apps > 0);
  const [clubColumn, squadColumn] = played ? [2, 1] as const : [1, 2] as const;
  const rows = finished ? players : [...players].sort((a, b) => rank(a) - rank(b));
  return (
    <ListCard title={finished ? "Kdo za výběr hrál" : "Kdo jede"} count={finished ? undefined : `${going.length}, průměrné hodnocení ${average((p) => p.rating)}, věk ${average((p) => p.age)}`}>
      <DataTable<SquadPlayer> rows={rows} rowKey={(p) => p.playerId} rowHref={(p) => `/hrac/${p.playerId}`} empty="Za výběr zatím nikdo nehrál."
        rowTone={(p) => ({ own: p.clubId === teamId, dim: !finished && !p.going })}
        columns={[
          { key: "name", header: "Hráč", cell: (p) => <EntityCell leading={<PositionBadge position={p.position} />} name={p.name} meta={`${p.club}${!finished && p.reason ? ` · ${REASON[p.reason]}` : ""}`} /> },
          { key: "age", header: "Věk", width: "w-12", priority: 2, sortValue: (p) => p.age, cell: (p) => p.age },
          { key: "rating", header: "Hod.", title: "Hodnocení", width: "w-14", sortValue: (p) => p.rating, cell: (p) => <RatingPill value={p.rating} tone={ratingTone(p.rating)} /> },
          ...(finished ? [] : [{ key: "clubMark", header: "Klub", title: "Průměrná známka z posledních zápasů za klub", width: "w-14", priority: clubColumn, sortValue: (p: SquadPlayer) => p.clubMark ?? 0,
            cell: (p: SquadPlayer) => (p.clubMark === null ? "-" : <RatingPill value={markOf(p.clubMark)} tone={matchRatingTone(p.clubMark)} />) }]),
          { key: "condition", header: "Kon", title: "Kondice, zhruba", width: "w-16", priority: 2, sortValue: (p) => p.condition, cell: (p) => <span className="whitespace-nowrap">{p.condition} %</span> },
          { key: "apps", header: "Z", title: "Zápasy za výběr", width: "w-10", priority: 2, sortValue: (p) => p.apps, cell: (p) => p.apps },
          { key: "goals", header: "⚽", title: "Góly za výběr", width: "w-10", priority: squadColumn, sortValue: (p) => p.goals, cell: (p) => p.goals },
          { key: "assists", header: "A", title: "Asistence za výběr", width: "w-10", priority: 2, sortValue: (p) => p.assists, cell: (p) => p.assists },
          { key: "cards", header: "Karty", title: "Žluté a červené karty za výběr", width: "w-14", priority: 2, sortValue: (p) => p.yellow + p.red * 10, cell: (p) => <CardMarks yellow={p.yellow} red={p.red} /> },
          { key: "avg", header: "Zn.", title: "Průměrná známka za výběr", width: "w-14", priority: squadColumn, sortValue: (p) => p.avg ?? 0, cell: (p) => (p.avg === null ? "-" : <RatingPill value={markOf(p.avg)} tone={matchRatingTone(p.avg)} />) },
        ]} />
    </ListCard>
  );
}
