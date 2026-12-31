"use client";

/** Sestava výběru veteránů: jedenáctka z hráčů, kteří na nejbližší zápas jedou, rozestavení a taktika. */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AUTO_FORMATIONS, pickAutoEleven, type AutoLineupPick } from "@okresni-masina/shared";
import { PitchField } from "@/components/match/pitch-field";
import {
  Button, ChoiceGroup, EntityLink, ErrorBox, ListCard, ListEmpty, ListRow, PageHeader, PageLoading, PositionBadge, RatingPill, ratingTone, Sheet, StatusChip, StickyActions,
} from "@/components/ui";
import { apiAction, apiFetch } from "@/lib/api";
import { FORMATION_SLOTS, POSITION_BG, type FormationSlot } from "@/lib/formation-slots";
import { FORMATION_INFO, HARDNESS_INFO, TACTIC_INFO, type HardnessKey, type TacticKey } from "@/lib/tactic-info";
import { canCoach, POSITION_NAME, VETERAN_COLOR, whenOf, type CoachPlayer } from "@/lib/veterans";
import { useCoachView } from "../use-coach-view";

type Seats = Array<string | null>;
const TACTIC_KEYS: readonly TacticKey[] = ["offensive", "balanced", "defensive", "long_ball", "possession", "pressing"];
const HARDNESS_KEYS: readonly HardnessKey[] = ["fair", "normal", "hard"];

/** Rozsadí jedenáctku na místa rozestavení: v každé řadě zleva v pořadí, v jakém je uložená. */
function seat(formation: string, starters: readonly AutoLineupPick[]): Seats {
  const left = [...starters];
  return FORMATION_SLOTS[formation].map((slot) => {
    const index = left.findIndex((p) => p.matchPosition === slot.pos);
    return index < 0 ? null : left.splice(index, 1)[0].playerId;
  });
}

const surname = (name: string) => name.split(" ").slice(1).join(" ") || name;

export default function VeteranLineupPage() {
  const router = useRouter();
  const { teamId, view, error, reload } = useCoachView();
  const [formation, setFormation] = useState<string>(AUTO_FORMATIONS[0]);
  const [tactic, setTactic] = useState<TacticKey>("balanced");
  const [hardness, setHardness] = useState<HardnessKey>("normal");
  const [seats, setSeats] = useState<Seats>([]);
  const [picking, setPicking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const filled = useRef(false);

  useEffect(() => {
    // Podruhé se data načítají, když se uložení nepovedlo: rozdělaná sestava zůstává.
    if (!view || filled.current) return;
    filled.current = true;
    const start = view.lineup ?? { ...view.autoLineup, tactic: "balanced", hardness: "normal" };
    setFormation(start.formation);
    setTactic(start.tactic as TacticKey);
    setHardness(start.hardness as HardnessKey);
    setSeats(seat(start.formation, start.starters));
  }, [view]);

  const byId = useMemo(() => new Map((view?.players ?? []).map((p) => [p.playerId, p])), [view]);
  const header = <PageHeader compact name="Sestava výběru" color={VETERAN_COLOR}>{null}</PageHeader>;
  if (!view && error) return <>{header}<div className="page-container"><ErrorBox message={error} /></div></>;
  if (!view || !teamId) return <PageLoading />;
  const editable = canCoach(view);
  if (!editable || view.going.length < 11) {
    const reason = !editable ? "Sestava teď nastavit nejde."
      : view.order.length ? "Na další zápas nejede ani jedenáct hráčů. Doplň nominaci." : "Nejdřív ulož nominaci, sestava se skládá z hráčů, kteří jedou.";
    return (
      <>
        {header}
        <div className="page-container space-y-5">
          <ListCard><ListEmpty icon="📋" action={editable ? <Link href="/veterani/nominace" className="btn btn-primary btn-md">Nominace</Link> : undefined}>{reason}</ListEmpty></ListCard>
        </div>
      </>
    );
  }

  const travelling = view.going.map((id) => byId.get(id)).filter((p): p is CoachPlayer => !!p);
  const slots = FORMATION_SLOTS[formation];
  const missing = seats.filter((id) => !id || !view.going.includes(id)).length;
  const bench = travelling.filter((p) => !seats.includes(p.playerId));

  const changeFormation = (next: string) => {
    const { picks } = pickAutoEleven(travelling.map((p) => ({ id: p.playerId, position: p.position, rating: p.rating })), null, { formation: next });
    setFormation(next);
    setSeats(seat(next, picks));
  };
  /** Hráč, který už v sestavě je, si s vybraným místem prohodí pozici. */
  const place = (id: string) => {
    if (picking === null) return;
    const from = seats.indexOf(id);
    setSeats(seats.map((current, i) => (i === picking ? id : i === from ? seats[picking] : current)));
    setPicking(null);
  };
  const send = async (lineup: unknown) => {
    setBusy(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/veterans/lineup`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lineup }) }), "Sestavu se nepodařilo uložit");
    setBusy(false);
    if (ok) router.push("/veterani"); else await reload();
  };
  const save = () => send({ formation, tactic, hardness, starters: slots.map((slot, i) => ({ playerId: seats[i], matchPosition: slot.pos })) });

  const inSlot = picking === null ? null : slots[picking];
  const pickTitle = inSlot ? `Kdo nastoupí jako ${POSITION_NAME[inSlot.pos]}` : "Kdo nastoupí";
  const choices = inSlot ? [...travelling].sort((a, b) => Number(b.position === inSlot.pos) - Number(a.position === inSlot.pos) || b.rating - a.rating) : [];

  return (
    <>
      {header}
      <div className="page-container space-y-5">
        <p className="px-1 text-sm text-ink/80">
          {view.nextMatch && `Další zápas ${whenOf(view.nextMatch.kickoffAt)}, soupeř ${(view.nextMatch.home.squadId === view.squad.squadId ? view.nextMatch.away : view.nextMatch.home).name}. `}
          Sestava platí i na další zápasy. Kdo nepojede, za toho nastoupí nejlepší náhradník.
        </p>
        <ListCard title="Jak se bude hrát">
          <div className="p-4 space-y-4">
            <Choice label="Rozestavení" hint={FORMATION_INFO[formation].description}>
              <ChoiceGroup ariaLabel="Rozestavení" columns={6} size="sm" value={formation} onChange={changeFormation} options={AUTO_FORMATIONS.map((f) => ({ value: f, label: f }))} />
            </Choice>
            <Choice label="Taktika" hint={TACTIC_INFO[tactic].description}>
              <ChoiceGroup<TacticKey> ariaLabel="Taktika" columns={6} size="sm" value={tactic} onChange={setTactic} options={TACTIC_KEYS.map((k) => ({ value: k, label: TACTIC_INFO[k].label }))} />
            </Choice>
            <Choice label="Tvrdost hry" hint={HARDNESS_INFO[hardness].description}>
              <ChoiceGroup<HardnessKey> ariaLabel="Tvrdost hry" columns={3} size="sm" value={hardness} onChange={setHardness} options={HARDNESS_KEYS.map((k) => ({ value: k, label: HARDNESS_INFO[k].label }))} />
            </Choice>
          </div>
        </ListCard>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
          <div className="min-w-0">
            <PitchField>
              {slots.map((slot, i) => <Spot key={i} slot={slot} player={seats[i] ? byId.get(seats[i]) ?? null : null} travels={!!seats[i] && view.going.includes(seats[i])} onPick={() => setPicking(i)} />)}
            </PitchField>
            <p className="mt-2 text-sm text-muted">Klepnutím na místo vybereš, kdo na něm nastoupí.</p>
          </div>
          <ListCard title="Lavička" count={bench.length} className="min-w-0">
            {bench.map((p) => (
              <ListRow key={p.playerId} dense leading={<PositionBadge position={p.position} />} title={<EntityLink type="player" id={p.playerId}>{p.name}</EntityLink>} meta={p.club}
                trailing={<RatingPill value={p.rating} tone={ratingTone(p.rating)} />} />
            ))}
          </ListCard>
        </div>
        {missing > 0 && <ErrorBox message={missing === 1 ? "Jedno místo je volné nebo hráč na něm nejede." : `Volná místa nebo hráči, kteří nejedou: ${missing}.`} />}
        <StickyActions>
          {view.lineup && <Button variant="secondary" disabled={busy} onClick={() => send(null)}>Nechat na hře</Button>}
          <Button disabled={busy || missing > 0} onClick={save}>{busy ? "Ukládám…" : "Uložit sestavu"}</Button>
        </StickyActions>
      </div>
      <Sheet open={picking !== null} onClose={() => setPicking(null)} title={pickTitle}>
        <h3 className="px-4 pt-3 pb-2 font-heading text-lg font-bold text-ink sm:pt-5">{pickTitle}</h3>
        <div style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom, 0px))" }}>
          {choices.map((p) => (
            <ListRow key={p.playerId} onClick={() => place(p.playerId)} chevron={false} leading={<PositionBadge position={p.position} />} title={p.name} meta={`kondice ${p.condition} · ${p.club}`}
              trailing={<>{seats.includes(p.playerId) && <StatusChip tone="ok">V základu</StatusChip>}<RatingPill value={p.rating} tone={ratingTone(p.rating)} /></>} />
          ))}
        </div>
      </Sheet>
    </>
  );
}

function Choice({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-meta font-bold text-ink-light">{label}</div>
      {children}
      <p className="text-meta text-muted">{hint}</p>
    </div>
  );
}

/** Místo na hřišti. Stejné kolečko jako v Sestavě a v rozboru U21, v něm hodnocení hráče. */
function Spot({ slot, player, travels, onPick }: { slot: FormationSlot; player: CoachPlayer | null; travels: boolean; onPick: () => void }) {
  const moved = player && player.position !== slot.pos;
  return (
    <button type="button" onClick={onPick} aria-label={player ? `Vyměnit, ${player.name}` : "Vybrat hráče"}
      className="absolute -translate-x-1/2 -translate-y-1/2 group z-10 flex flex-col items-center" style={{ left: `${slot.x}%`, top: `${slot.y}%` }}>
      <span className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-white font-heading font-[800] text-sm sm:text-base shadow-md transition-transform group-hover:scale-110 ${
        player ? POSITION_BG[slot.pos] : "border-2 border-dashed border-white/80 bg-black/10"} ${player && !travels ? "ring-2 ring-card-red opacity-60" : moved ? "ring-2 ring-orange-400/60" : ""}`}>
        {player ? player.rating : "?"}
      </span>
      <span className={`relative mt-0.5 text-xs sm:text-sm font-heading font-bold leading-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] ${player && !travels ? "line-through" : ""}`}>
        {player ? surname(player.name) : "Chybí"}
        {moved && travels && <span className="absolute left-full top-0 ml-0.5" title="Hraje mimo svou pozici">⚠️</span>}
      </span>
    </button>
  );
}
