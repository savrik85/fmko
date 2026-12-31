"use client";

/** Nominace výběru veteránů: 16 hráčů a náhradníci v pořadí, v jakém za odmítnuté pojedou. */

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button, ChoiceGroup, EntityLink, ErrorBox, IconButton, ListCard, ListEmpty, ListRow, PageHeader, PageLoading, PositionBadge, RatingPill, ratingTone, ShowMore, StickyActions,
} from "@/components/ui";
import { apiAction, apiFetch } from "@/lib/api";
import { canCoach, VETERAN_COLOR, whenOf, yearsOld, type CoachPlayer, type VeteranRules } from "@/lib/veterans";
import { useCoachView } from "../use-coach-view";

type Line = "all" | CoachPlayer["position"];
const LINES: ReadonlyArray<{ value: Line; label: string }> = [
  { value: "all", label: "Všichni" }, { value: "GK", label: "Brankáři" }, { value: "DEF", label: "Obránci" }, { value: "MID", label: "Záložníci" }, { value: "FWD", label: "Útočníci" },
];
const PAGE = 25;

/** Proč nominace ještě nejde uložit, nebo null. Stejná pravidla hlídá server. */
function problemOf(squad: CoachPlayer[], rules: VeteranRules): string | null {
  if (squad.length < rules.squadSize) return `Chybí ještě ${rules.squadSize - squad.length}, celkem jich má být ${rules.squadSize}.`;
  if (squad.filter((p) => p.position === "GK").length < rules.minKeepers) return "Ve výběru musí být aspoň dva brankáři.";
  return null;
}

export default function VeteranNominationPage() {
  const router = useRouter();
  const { teamId, view, error, reload } = useCoachView();
  const [squad, setSquad] = useState<string[]>([]);
  const [reserves, setReserves] = useState<string[]>([]);
  const [line, setLine] = useState<Line>("all");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);

  const fill = (ids: string[], size: number) => { setSquad(ids.slice(0, size)); setReserves(ids.slice(size)); };
  // Kdo z ligy mezitím odešel, v seznamu hráčů už není a do nominace se nevrací.
  useEffect(() => {
    if (!view) return;
    const known = new Set(view.players.map((p) => p.playerId));
    fill((view.order.length ? view.order : view.suggestion).filter((id) => known.has(id)), view.rules.squadSize);
  }, [view]);

  const byId = useMemo(() => new Map((view?.players ?? []).map((p) => [p.playerId, p])), [view]);
  const header = <PageHeader compact name="Nominace" color={VETERAN_COLOR}>{null}</PageHeader>;
  if (error) return <>{header}<div className="page-container"><ErrorBox message={error} /></div></>;
  if (!view || !teamId) return <PageLoading />;

  const { rules } = view;
  const editable = canCoach(view);
  const list = (ids: string[]) => ids.map((id) => byId.get(id)).filter((p): p is CoachPlayer => !!p);
  const chosen = [...squad, ...reserves];
  const fromClub = (clubId: string) => list(chosen).filter((p) => p.clubId === clubId).length;
  const problem = problemOf(list(squad), rules);
  const others = view.players.filter((p) => !chosen.includes(p.playerId) && (line === "all" || p.position === line));

  const add = (id: string) => (squad.length < rules.squadSize ? setSquad([...squad, id]) : setReserves([...reserves, id]));
  const drop = (id: string) => { setSquad(squad.filter((x) => x !== id)); setReserves(reserves.filter((x) => x !== id)); };
  /** Náhradník výš v pořadí; první jde do výběru, když je v něm místo. */
  const raise = (index: number) => {
    const id = reserves[index];
    if (squad.length < rules.squadSize) { setSquad([...squad, id]); setReserves(reserves.filter((x) => x !== id)); return; }
    setReserves(reserves.map((x, i) => (i === index - 1 ? id : i === index ? reserves[index - 1] : x)));
  };
  const save = async () => {
    setBusy(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/veterans/nomination`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ players: chosen }) }), "Nominaci se nepodařilo uložit");
    setBusy(false);
    if (ok) router.push("/veterani"); else await reload();
  };

  // Stav patří pod jméno: vpravo by na mobilu nezbylo místo na jméno ani na klub.
  const row = (p: CoachPlayer, trailing: React.ReactNode, note?: string) => (
    <ListRow key={p.playerId} leading={<PositionBadge position={p.position} />}
      title={<EntityLink type="player" id={p.playerId}>{p.name}</EntityLink>}
      detail={<>
        <EntityLink type="team" id={p.clubId}>{p.club}</EntityLink> · <span className="whitespace-nowrap">{yearsOld(p.age)} · kondice {p.condition}</span>{note && ` · ${note}`}
        {p.injured && <span className="font-semibold text-gold-700"> · zraněný</span>}
        {p.refused && <span className="font-semibold text-gold-700"> · klub ho nepustil</span>}
      </>}
      trailing={<><RatingPill value={p.rating} tone={ratingTone(p.rating)} />{trailing}</>} />
  );
  const lineOrder = { GK: 0, DEF: 1, MID: 2, FWD: 3 };

  return (
    <>
      {header}
      <div className="page-container space-y-5">
        <p className="px-1 text-sm text-ink/80">
          {rules.squadSize} hráčů od {rules.minAge} let, aspoň {rules.minKeepers === 2 ? "dva" : rules.minKeepers} brankáři, z jednoho klubu nejvýš {rules.maxPerClub === 2 ? "dva" : rules.maxPerClub} i s náhradníky.
          {view.status === "nomination" && ` Zavírá se ${whenOf(view.nominationEndsAt)}.`}
          {view.players.some((p) => p.position === "GK" && p.age < rules.minAge) && ` Brankářů od ${rules.minAge} let má liga málo, smí proto i mladší.`}
          {editable && !view.saved && " Hra ti navrhla nejsilnější výběr."}
        </p>
        <ListCard title="Výběr" count={`${squad.length} z ${rules.squadSize}`}>
          {!squad.length && <ListEmpty icon="👴">Vyber hráče ze seznamu dole.</ListEmpty>}
          {list(squad).sort((a, b) => lineOrder[a.position] - lineOrder[b.position] || b.rating - a.rating)
            .map((p) => row(p, editable && <IconButton label={`Vyřadit, ${p.name}`} size="sm" onClick={() => drop(p.playerId)}>✕</IconButton>))}
        </ListCard>
        <ListCard title="Náhradníci" count={`${reserves.length} z ${rules.maxReserves}, jedou v tomhle pořadí`}>
          {!reserves.length && <ListEmpty icon="🪑">Bez náhradníků vybere za odmítnuté hráče hra.</ListEmpty>}
          {list(reserves).map((p, i) => row(p, editable && (
            <span className="flex">
              {(i > 0 || squad.length < rules.squadSize) && <IconButton label={`Posunout výš, ${p.name}`} size="sm" onClick={() => raise(i)}>↑</IconButton>}
              <IconButton label={`Vyřadit, ${p.name}`} size="sm" onClick={() => drop(p.playerId)}>✕</IconButton>
            </span>
          )))}
        </ListCard>
        {editable && (
          <ListCard title="Další hráči ligy" count={others.length}>
            <div className="px-4 py-3 border-b border-line-soft">
              <ChoiceGroup<Line> ariaLabel="Pozice" size="sm" value={line} onChange={(v) => { setLine(v); setShown(PAGE); }} options={LINES} />
            </div>
            {!others.length && <ListEmpty icon="👴">Na téhle pozici už nikdo další není.</ListEmpty>}
            {others.slice(0, shown).map((p) => {
              const clubFull = fromClub(p.clubId) >= rules.maxPerClub;
              const full = clubFull || chosen.length >= rules.squadSize + rules.maxReserves;
              return row(p, <IconButton label={`Přidat, ${p.name}`} size="sm" disabled={full} onClick={() => add(p.playerId)}>＋</IconButton>,
                clubFull ? `z klubu už jsou ${rules.maxPerClub === 2 ? "dva" : rules.maxPerClub}` : undefined);
            })}
            <ShowMore shown={Math.min(shown, others.length)} total={others.length} step={PAGE} onMore={() => setShown((n) => n + PAGE)} />
          </ListCard>
        )}
        {editable && problem && <ErrorBox message={problem} />}
        {editable && (
          <StickyActions>
            <Button variant="secondary" disabled={busy} onClick={() => fill(view.suggestion, rules.squadSize)}>Navrhnout</Button>
            <Button disabled={busy || !!problem} onClick={save}>{busy ? "Ukládám…" : "Uložit nominaci"}</Button>
          </StickyActions>
        )}
      </div>
    </>
  );
}
