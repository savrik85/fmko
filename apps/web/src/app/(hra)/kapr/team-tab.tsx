"use client";

import { useEffect, useMemo, useState } from "react";
import { apiAction, apiFetch } from "@/lib/api";
import {
  Button, ChoiceGroup, DataTable, EntityCell, ErrorBox, ListCard, PositionBadge, ProgressBar, SectionLabel, Sheet, StatusChip, StickyActions, Switch,
} from "@/components/ui";
import {
  EVENINGS, SHARES, STYLES, TIMEOUTS, carpTime, legsTone, type CarpOverview, type CarpPlan, type CarpPlayer, type CarpRoster, type Evening, type FirstFourShare, type HallStyle, type TimeoutRule,
} from "@/lib/golden-carp";

type Slot = "K" | "1" | "2" | "3" | "B" | "-";
const FOURS = ["1", "2", "3"] as const;
const FOUR_NAME = { "1": "První", "2": "Druhá", "3": "Třetí" } as const;
const TURN_LABEL = { "1": "Polední zápas", "2": "Večerní zápas" } as const;
/** Brankář, tři čtveřice a dva na lavičku. */
const ROSTER_SIZE = 15;
/** Do úzkého sloupce tabulky. */
const SLOT_SHORT: Record<Slot, string> = { K: "Brána", ...FOUR_NAME, B: "Lavička", "-": "Volno" };
const SLOT_LABEL: Record<Slot, string> = { K: "Brána", "1": "1. čtveřice", "2": "2. čtveřice", "3": "3. čtveřice", B: "Lavička", "-": "Volno" };

function toSlots(roster: CarpRoster | null, players: CarpPlayer[]): Record<string, Slot> {
  const slots: Record<string, Slot> = Object.fromEntries(players.map((p) => [p.id, "-" as Slot]));
  if (!roster) return slots;
  slots[roster.keeper] = "K";
  roster.fours.forEach((ids, i) => ids.forEach((id) => { slots[id] = FOURS[i]; }));
  roster.bench.forEach((id) => { slots[id] = "B"; });
  return slots;
}

/** Nastavení se zamyká jen na chvíli, kdy se zápas odehrává. */
export function PlayingNow() {
  return <ErrorBox variant="light" message="Zrovna hraješ. Sestavu a taktiku změníš, až zápas skončí." />;
}

/** Taktika na jeden z dvou zápasů dne. */
function MatchPlan({ title, hint, style, share, locked, onStyle, onShare }: {
  title: string; hint: string; style: HallStyle | null; share: FirstFourShare; locked: boolean; onStyle: (style: HallStyle | null) => void; onShare: (share: FirstFourShare) => void;
}) {
  return (
    <div className="card p-4 space-y-4">
      <div><h3 className="font-heading font-bold text-base text-ink">{title}</h3><p className="text-meta text-muted">{hint}</p></div>
      <div>
        <SectionLabel>Styl hry</SectionLabel>
        <ChoiceGroup<HallStyle | "captain"> className="mt-2" columns={2} ariaLabel={`Styl hry, ${title}`} value={style ?? "captain"} onChange={(v) => onStyle(v === "captain" ? null : v)}
          options={[
            ...(Object.keys(STYLES) as HallStyle[]).map((s) => ({ value: s, label: STYLES[s].label, hint: `${STYLES[s].hint}, ${STYLES[s].beats}`, disabled: locked })),
            { value: "captain" as const, label: "Nechám na kapitánovi", hint: "vybere podle hráčů a haly", disabled: locked },
          ]} />
      </div>
      <div>
        <SectionLabel>Jak se čtveřice střídají</SectionLabel>
        <ChoiceGroup className="mt-2" columns={3} ariaLabel={`Jak se čtveřice střídají, ${title}`} value={String(share)} onChange={(v) => onShare(Number(v) as FirstFourShare)}
          options={([33, 45, 60] as const).map((s) => ({ value: String(s), ...SHARES[s], disabled: locked }))} />
      </div>
    </div>
  );
}

/** Taktika na hrací den. Ukládá se hned po klepnutí a platí, dokud ji trenér nezmění. `hints` = kdy a s kým se polední a večerní zápas hraje. */
export function PlanCard({ plan, hints, locked, teamId, onSaved }: { plan: CarpPlan; hints: [string, string]; locked: boolean; teamId: string; onSaved: () => void }) {
  const [draft, setDraft] = useState(plan);
  useEffect(() => setDraft(plan), [plan]);
  const save = async (change: Partial<CarpPlan>) => {
    const next = { ...draft, ...change };
    setDraft(next);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/golden-carp/plan`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) }), "Taktiku se nepodařilo uložit");
    if (ok) onSaved(); else setDraft(draft);
  };
  return (
    <div className="space-y-3">
      {locked ? <PlayingNow /> : <p className="px-1 text-sm text-ink/80">Zápasy se odehrají samy podle tohohle nastavení. Ukládá se hned a platí každý hrací den, dokud ho nezměníš.</p>}
      <MatchPlan title="Polední zápas" hint={hints[0]} style={draft.style} share={draft.share} locked={locked} onStyle={(style) => save({ style })} onShare={(share) => save({ share })} />
      <MatchPlan title="Večerní zápas" hint={hints[1]} style={draft.secondStyle} share={draft.secondShare} locked={locked} onStyle={(secondStyle) => save({ secondStyle })} onShare={(secondShare) => save({ secondShare })} />
      <div className="card p-4 space-y-4">
        <h3 className="font-heading font-bold text-base text-ink">Oba zápasy</h3>
        <div>
          <SectionLabel>Kdy si vzít oddechový čas</SectionLabel>
          <ChoiceGroup className="mt-2" columns={2} ariaLabel="Kdy si vzít oddechový čas" value={draft.timeoutRule} onChange={(v) => save({ timeoutRule: v })}
            options={(Object.keys(TIMEOUTS) as TimeoutRule[]).map((t) => ({ value: t, label: TIMEOUTS[t], disabled: locked }))} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-body font-bold text-ink">Letmý brankář</div>
            <div className="text-meta text-muted">Od 18. minuty při prohrávání: víc šancí, ale prázdná branka.</div>
          </div>
          <Switch checked={draft.flyingKeeper} disabled={locked} onChange={(v) => save({ flyingKeeper: v })} label="Letmý brankář" />
        </div>
        <div>
          <SectionLabel>Večer po zápasech</SectionLabel>
          <ChoiceGroup className="mt-2" columns={3} ariaLabel="Večer po zápasech" value={draft.evening} onChange={(v) => save({ evening: v })}
            options={(Object.keys(EVENINGS) as Evening[]).map((e) => ({ value: e, ...EVENINGS[e], disabled: locked }))} />
        </div>
      </div>
    </div>
  );
}

type Slots = Record<string, Slot>;
type Turn = "1" | "2";

/** Sestava na polední a na večerní zápas, každá zvlášť a z celého kádru. Klepnutím na hráče se vybere, kam patří. */
export function RosterCard({ squad, ownRoster, hints, next, locked, teamId, onSaved }: {
  squad: NonNullable<CarpOverview["squad"]>; ownRoster: boolean; hints: [string, string]; next?: string; locked: boolean; teamId: string; onSaved: () => Promise<void>;
}) {
  // Otevře se sestava na zápas, který se hraje nejdřív.
  const [turn, setTurn] = useState<Turn>(next && carpTime(next) === "18:00" ? "2" : "1");
  // Rozdělaná sestava se při přepnutí na druhý zápas neztratí.
  const [drafts, setDrafts] = useState<Partial<Record<Turn, Slots>>>({});
  const [picked, setPicked] = useState<string | null>(null);
  const [swapFor, setSwapFor] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const evening = turn === "2", sameAsNoon = evening && !squad.eveningRoster;
  const initial = useMemo(() => toSlots((evening && squad.eveningRoster) || squad.roster, squad.players), [squad, evening]);
  const draft = drafts[turn];
  const slots = useMemo<Slots>(() => Object.fromEntries(squad.players.map((p) => [p.id, draft?.[p.id] ?? initial[p.id]])), [squad, draft, initial]);
  const setSlots = (change: (prev: Slots) => Slots) => setDrafts((all) => ({ ...all, [turn]: change(slots) }));
  const forget = () => setDrafts((all) => ({ ...all, [turn]: undefined }));

  const count = (s: Slot) => Object.values(slots).filter((x) => x === s).length;
  const total = squad.players.length - count("-");
  const dirty = squad.players.some((p) => slots[p.id] !== initial[p.id]);
  // Po zraněních může klubu dojít dech: třetí čtveřice smí být kratší, jen když už není koho přidat.
  const nobodyLeft = !squad.players.some((p) => p.position !== "GK" && (slots[p.id] === "B" || slots[p.id] === "-"));
  const badFour = FOURS.find((f) => count(f) > 4 || (count(f) < 4 && !(f === "3" && nobodyLeft)));
  const problem = count("K") !== 1 ? "Do brány patří právě jeden hráč."
    : badFour ? `${FOUR_NAME[badFour]} čtveřice není úplná nebo má někoho navíc (${count(badFour)} ze 4).`
    : total > ROSTER_SIZE ? `V sestavě je ${total} hráčů, vejde se ${ROSTER_SIZE}.` : null;

  const close = () => { setPicked(null); setSwapFor(null); };
  const put = (id: string, slot: Slot) => {
    setSlots((prev) => {
      const next = { ...prev, [id]: slot };
      // Brána je jen jedna: původní gólman si vymění místo s novým.
      if (slot === "K") for (const p of squad.players) if (p.id !== id && prev[p.id] === "K") next[p.id] = prev[id];
      return next;
    });
    close();
  };
  /** Plné místo: nejdřív se zeptá, s kým si hráč místo vymění. */
  const choose = (id: string, slot: Slot) => {
    const from = slots[id];
    if (slot === from) return close();
    const full = ((slot === "1" || slot === "2" || slot === "3") && count(slot) >= 4) || (slot === "B" && from === "-" && total >= ROSTER_SIZE);
    if (full) setSwapFor(slot); else put(id, slot);
  };
  const swap = (id: string, other: string) => {
    setSlots((prev) => ({ ...prev, [id]: prev[other], [other]: prev[id] }));
    close();
  };
  const send = async (roster: { same: true } | { keeper: string; fours: string[][]; bench: string[] }) => {
    setBusy(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/golden-carp/roster`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ turn: Number(turn), ...roster }),
    }), "Sestavu se nepodařilo uložit");
    if (ok) { await onSaved(); forget(); }
    setBusy(false);
  };
  const save = () => {
    const ids = (s: Slot) => squad.players.filter((p) => slots[p.id] === s).map((p) => p.id);
    return send({ keeper: ids("K")[0], fours: FOURS.map(ids), bench: ids("B") });
  };

  const order: Record<Slot, number> = { K: 0, "1": 1, "2": 2, "3": 3, B: 4, "-": 5 };
  // Řadí se podle uložené sestavy, ne podle rozdělané: řádek při klepnutí neuteče pod prstem.
  const rows = [...squad.players].sort((a, b) => order[initial[a.id]] - order[initial[b.id]] || b.hall - a.hall);
  const player = squad.players.find((p) => p.id === picked);

  return (
    <div className="space-y-3">
      {locked && <PlayingNow />}
      <ChoiceGroup<Turn> ariaLabel="Na který zápas sestava je" columns={2} value={turn} onChange={(t) => { setTurn(t); close(); }}
        options={(["1", "2"] as const).map((t, i) => ({ value: t, label: TURN_LABEL[t], hint: drafts[t] ? "neuložené změny" : hints[i] }))} />
      {sameAsNoon && !dirty && <p className="px-1 text-sm text-ink/80">Večer nastoupí stejní hráči jako v poledne. Jakmile tu něco změníš a uložíš, má večerní zápas vlastní sestavu.</p>}
      {evening && squad.eveningRoster && !dirty && !locked && (
        <div className="flex items-center justify-between gap-3 px-1">
          <p className="text-sm text-ink/80">Večerní zápas má vlastní sestavu.</p>
          <Button variant="secondary" size="sm" onClick={() => send({ same: true })} disabled={busy}>Vzít polední</Button>
        </div>
      )}
      <ListCard title="Celý kádr" count={`hraje ${total} z ${ROSTER_SIZE}`}>
        <DataTable<CarpPlayer>
          rows={rows} rowKey={(p) => p.id} onRowClick={locked ? undefined : (p) => setPicked(p.id)}
          rowTone={(p) => ({ selected: picked === p.id })}
          empty="Klub teď nemá nikoho, kdo by mohl hrát."
          columns={[
            { key: "name", header: "Hráč", cell: (p) => <EntityCell name={p.name} meta={`${p.age} let${p.goals ? ` · ${p.goals} ⚽` : ""}`} leading={<PositionBadge position={p.position as "GK"} />} /> },
            { key: "hall", header: "Hala", title: "Jak se hráč hodí do haly", width: "w-14", emphasis: true, sortValue: (p) => (p.position === "GK" ? p.keeper : p.hall), cell: (p) => (p.position === "GK" ? p.keeper : p.hall) },
            { key: "rating", header: "Tráva", title: "Běžné hodnocení na velkém hřišti", width: "w-14", priority: 2, sortValue: (p) => p.rating, cell: (p) => p.rating },
            { key: "legs", header: "Nohy", title: "Kolik má hráč sil", width: "w-14", sortValue: (p) => p.legs, cell: (p) => <span className="block"><span className="tabular-nums">{p.legs}</span><ProgressBar size="sm" value={p.legs} tone={legsTone(p.legs)} label={`Nohy ${p.name}`} /></span> },
            { key: "slot", header: "Kde", width: "w-20", title: "Která čtveřice, brána, nebo lavička", cell: (p) => <StatusChip tone={slots[p.id] === "-" ? "neutral" : slots[p.id] === "B" ? "warn" : "ok"}>{SLOT_SHORT[slots[p.id]]}</StatusChip> },
          ]} />
      </ListCard>
      <p className="px-1 text-meta text-muted">
        Na každý zápas můžeš vzít kohokoli z kádru a sestava platí každý hrací den, dokud ji nezměníš. V hale rozhoduje technika a hlava, tělo tolik ne.
        {evening ? " Nohy ukazují stav teď, kdo hraje v poledne, bude jich večer mít míň." : " Unavení hráči se do rána zotaví jen zčásti."}
        {!ownRoster && (!evening || sameAsNoon) && " Tuhle sestavu navrhl kapitán a bude ji před zápasy měnit podle toho, kdo má síly."}
      </p>
      <Sheet open={!!player} onClose={close} title={player?.name}>
        {player && (
          <div className="px-4 pt-4 pb-6 space-y-3">
            <h2 className="font-heading font-bold text-lg text-ink">{player.name}</h2>
            {swapFor === null ? (
              <>
                <p className="text-meta text-muted">Hala {player.position === "GK" ? player.keeper : player.hall}, nohy {player.legs}, {player.age} let. Kam patří?</p>
                <ChoiceGroup<Slot> ariaLabel={`Kam patří ${player.name}`} columns={2} value={slots[player.id]} onChange={(s) => choose(player.id, s)}
                  options={(["1", "2", "3", "K", "B", "-"] as Slot[]).map((s) => ({ value: s, label: SLOT_LABEL[s] }))} />
              </>
            ) : (
              <>
                <p className="text-meta text-muted">{swapFor === "B" ? "Sestava je plná." : `${SLOT_LABEL[swapFor]} je plná.`} S kým si místo vymění?</p>
                <ChoiceGroup<string> ariaLabel="S kým si místo vymění" columns={2} value={null} onChange={(other) => swap(player.id, other)}
                  options={squad.players.filter((p) => slots[p.id] === swapFor).map((p) => ({ value: p.id, label: p.name, hint: `hala ${p.hall}, nohy ${p.legs}` }))} />
              </>
            )}
          </div>
        )}
      </Sheet>
      {dirty && problem && <ErrorBox message={problem} />}
      {dirty && (
        <StickyActions>
          <Button variant="secondary" onClick={() => { forget(); close(); }} disabled={busy}>Zpět</Button>
          <Button onClick={save} disabled={busy || !!problem}>{busy ? "Ukládám…" : evening ? "Uložit na večer" : "Uložit na poledne"}</Button>
        </StickyActions>
      )}
    </div>
  );
}
