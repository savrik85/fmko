"use client";

/** Výběr mojí ligy: volba vedoucího, moji hráči a jestli je pustím, co z toho klub má a kdo jede. */

import { useState } from "react";
import Link from "next/link";
import { MAX_SQUAD_NAME_LENGTH, squadNameError } from "@okresni-masina/shared";
import { Portrait } from "../soutez/ui";
import { Button, ChoiceGroup, DataTable, EntityCell, EntityLink, ErrorBox, Input, ListCard, ListEmpty, ListRow, PositionBadge, RowIcon, RowValue, Sheet, StatusChip } from "@/components/ui";
import { apiAction, apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";
import { goalsCount, matchesCount, POSITION_NAME, untilOf, yearsOld, type MySquad, type SquadPlayer, type VeteranOverview } from "@/lib/veterans";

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

/** Vedoucí dává výběru jméno. Místní návrh se propíše do pole, kde jde i přepsat. */
export function SquadNameSheet({ mine, teamId, reload, onClose }: { mine: MySquad; teamId: string; reload: () => Promise<void>; onClose: () => void }) {
  const { busy, send } = useVeteranAction(teamId, reload);
  const [name, setName] = useState(mine.name);
  const error = name.trim() ? squadNameError(name) : null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send("name", { name }, "Název se nepodařilo uložit")) onClose();
  };
  return (
    <Sheet open onClose={onClose} maxWidth="420px" closeOnBackdrop={false} title="Název výběru">
      <form onSubmit={save} className="p-5 space-y-4">
        <div>
          <h3 className="font-heading font-bold text-lg text-ink">Název výběru</h3>
          <p className="text-sm text-muted mt-0.5">Výběru zůstane i do dalších sezón.</p>
        </div>
        {mine.nameIdeas.length > 1 && (
          <ChoiceGroup ariaLabel="Místní názvy" columns={2} value={name} onChange={setName} options={mine.nameIdeas.map((idea) => ({ value: idea, label: idea }))} />
        )}
        <Input label={mine.nameIdeas.length > 1 ? "Nebo vlastní" : "Název"} value={name} maxLength={MAX_SQUAD_NAME_LENGTH} onChange={(e) => setName(e.target.value)} />
        {error && <ErrorBox message={error} />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>Zrušit</Button>
          <Button type="submit" className="flex-1" disabled={busy || !name.trim() || !!error}>{busy ? "Ukládám…" : "Uložit"}</Button>
        </div>
      </form>
    </Sheet>
  );
}

export function ElectionCard({ mine, endsAt, teamId, reload }: { mine: MySquad; endsAt: string; teamId: string; reload: () => Promise<void> }) {
  const { busy, send } = useVeteranAction(teamId, reload);
  const { candidates, standing, myVote } = mine.election;
  return (
    <ListCard title="Kdo výběr povede" count={`hlasuje se do ${untilOf(endsAt)}`}>
      {!candidates.length && <ListEmpty icon="🗳️">Zatím nikdo nekandiduje. Vedoucí vybere hráče i sestavu, a když výběr vyhraje, stoupne mu reputace.</ListEmpty>}
      {candidates.map((c) => (
        <ListRow key={c.teamId} leading={<Portrait avatar={null} name={c.manager ?? c.club} size={36} />}
          title={<Link href={`/manazer/${c.teamId}`} className="hover:underline">{c.manager ?? c.club}</Link>}
          meta={<EntityLink type="team" id={c.teamId}>{c.club}</EntityLink>}
          trailing={<Button size="sm" variant={myVote === c.teamId ? "primary" : "secondary"} disabled={busy} onClick={() => send("vote", { teamId: c.teamId }, "Hlas se nepodařilo uložit")}>{myVote === c.teamId ? "✓ Tvůj hlas" : "Dát hlas"}</Button>} />
      ))}
      <div className="p-4 border-t border-line-soft">
        <Button variant={standing ? "ghost" : "secondary"} className="w-full sm:w-auto" disabled={busy} onClick={() => send("candidacy", { stand: !standing }, "Kandidaturu se nepodařilo uložit")}>
          {standing ? "Stáhnout kandidaturu" : "Kandidovat"}
        </Button>
      </div>
    </ListCard>
  );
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
      <ListRow leading={<RowIcon>🛡️</RowIcon>} title="Jistota po sezóně" detail="Kdo za výběr hrál, nejde do dvojic „Kdo zůstane?“." />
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
                <div className="text-meta text-muted">{[POSITION_NAME[p.position], yearsOld(p.age), p.apps ? matchesCount(p.apps) : null, p.goals ? goalsCount(p.goals) : null].filter(Boolean).join(" · ")}</div>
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

/** Koho by vedoucí mohl z mého klubu vzít. */
export function VeteransCard({ mine, minAge }: { mine: MySquad; minAge: number }) {
  return (
    <ListCard title={`Tvoji hráči od ${minAge} let`} count={mine.club.veterans.length || undefined}>
      {!mine.club.veterans.length && <ListEmpty icon="👴">V kádru nikoho takového nemáš, vedoucí z tvého klubu nemá koho vzít.</ListEmpty>}
      {mine.club.veterans.map((p) => (
        <ListRow key={p.playerId} dense href={`/hrac/${p.playerId}`} title={p.name} meta={`${POSITION_NAME[p.position]} · ${yearsOld(p.age)}`} trailing={<RowValue>{p.rating}</RowValue>} />
      ))}
    </ListCard>
  );
}

/** Celá nominace: kdo na nejbližší zápas jede, kdo je v záloze a proč někdo chybí. Po soutěži kdo hrál. */
export function SquadCard({ mine, teamId, finished }: { mine: MySquad; teamId: string; finished: boolean }) {
  const going = mine.players.filter((p) => p.going).length;
  const rank = (p: SquadPlayer) => (p.going ? 0 : p.reason ? 2 : 1);
  const rows = finished ? mine.players : [...mine.players].sort((a, b) => rank(a) - rank(b));
  return (
    <ListCard title={finished ? "Kdo za výběr hrál" : "Kdo jede"} count={finished ? undefined : going}>
      <DataTable<SquadPlayer> rows={rows} rowKey={(p) => p.playerId} rowHref={(p) => `/hrac/${p.playerId}`} empty="Za výběr zatím nikdo nehrál."
        rowTone={(p) => ({ own: p.clubId === teamId, dim: !finished && !p.going })}
        columns={[
          { key: "name", header: "Hráč", cell: (p) => <EntityCell leading={<PositionBadge position={p.position} />} name={p.name} meta={`${p.club}${!finished && p.reason ? ` · ${REASON[p.reason]}` : ""}`} /> },
          { key: "age", header: "Věk", width: "w-12", priority: 2, cell: (p) => p.age },
          { key: "apps", header: "Z", title: "Zápasy za výběr", width: "w-10", cell: (p) => p.apps },
          { key: "goals", header: "⚽", title: "Góly za výběr", width: "w-10", cell: (p) => p.goals },
        ]} />
    </ListCard>
  );
}
