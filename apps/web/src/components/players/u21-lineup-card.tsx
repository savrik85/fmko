"use client";

/**
 * Sestava U21: na co se hraje, formace a až pět hráčů, kteří mají nastoupit v základu. Zbytek doplní hra.
 * Uložený výběr platí do odvolání, takže se trenér nemusí starat před každým kolem a karta
 * začíná zabalená: co je nastavené, řekne jedním řádkem.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AUTO_FORMATIONS, MAX_MUST_PLAY } from "@okresni-masina/shared";
import { apiAction, apiFetch } from "@/lib/api";
import {
  ABSENCE_LABEL, lineupOutlook, lineupSummary, toggleMustPlay,
  type ChosenStatus, type U21LineupChoice, type U21LineupView,
} from "@/lib/u21-lineup";
import { Button, ChoiceGroup, CollapsibleCard, ErrorBox, ListRow, PositionBadge, SectionLabel, SectionLoading, Sheet, StatusChip } from "@/components/ui";

const MOVED_TO: Record<string, string> = { DEF: "V obraně", MID: "V záloze", FWD: "V útoku", GK: "V bráně" };
const ROWS = [
  { position: "GK", label: "Brankáři" }, { position: "DEF", label: "Obránci" },
  { position: "MID", label: "Záložníci" }, { position: "FWD", label: "Útočníci" },
];
const BY_PLAYERS = "auto";
const PRIORITIES = [
  { value: "result" as const, label: "Na výsledek", hint: "hrají nejlepší" },
  { value: "chances" as const, label: "Šanci všem", hint: "kdo seděl, dostane přednost" },
];

function ChosenChip({ status }: { status: ChosenStatus }) {
  if (!status) return null;
  if (status.kind === "out") {
    const reason = ABSENCE_LABEL[status.absence];
    return <StatusChip tone="danger">{reason[0].toUpperCase() + reason.slice(1)}</StatusChip>;
  }
  return status.moved ? <StatusChip tone="warn">{MOVED_TO[status.slot]}</StatusChip> : <StatusChip tone="ok">V základu</StatusChip>;
}

/** `squadVersion` se změní, když se změní kádr (povolání do áčka, poslání do U21): karta se načte znovu. */
export function U21LineupCard({ teamId, squadVersion }: { teamId: string; squadVersion: unknown }) {
  const [view, setView] = useState<U21LineupView | null>(null);
  /** Neuložené změny, null = platí to, co je uložené. */
  const [draft, setDraft] = useState<U21LineupChoice | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);

  const load = useCallback(async () => {
    try {
      const fresh = await apiFetch<U21LineupView>(`/api/teams/${teamId}/u21/lineup`);
      const here = new Set(fresh.squad.map((p) => p.id));
      setView(fresh);
      setDraft((d) => d && { ...d, mustPlay: d.mustPlay.filter((id) => here.has(id)) });
      setFailed(false);
    } catch (e) {
      console.error("načtení sestavy U21:", e);
      setFailed(true);
    }
  }, [teamId]);
  useEffect(() => { load(); }, [load, squadVersion]);

  const choice = draft ?? view;
  const outlook = useMemo(() => (view && choice ? lineupOutlook(view, choice) : null), [view, choice]);

  if (failed && !view) return <ErrorBox message="Sestavu U21 se nepodařilo načíst. Obnov stránku." />;
  if (!view || !choice || !outlook) return <SectionLoading />;

  const chances = choice.priority === "chances";
  const dirty = choice.formation !== view.formation || choice.priority !== view.priority
    || choice.mustPlay.length !== view.mustPlay.length || choice.mustPlay.some((id) => !view.mustPlay.includes(id));
  const isSet = view.formation !== null || view.mustPlay.length > 0 || view.priority !== "result";
  const change = (next: Partial<U21LineupChoice>) => setDraft({ formation: choice.formation, mustPlay: choice.mustPlay, priority: choice.priority, ...next });

  const save = async () => {
    setSaving(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/u21/lineup`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ formation: choice.formation, mustPlay: choice.mustPlay, priority: choice.priority }),
    }), "Sestavu U21 se nepodařilo uložit");
    if (ok) {
      setView({ ...view, formation: choice.formation, mustPlay: choice.mustPlay, priority: choice.priority });
      setDraft(null);
    }
    setSaving(false);
  };

  return (
    <CollapsibleCard title="Sestava U21" summary={dirty ? "Neuložené změny." : lineupSummary(view)} startCollapsed>
      <div className="space-y-4">
        <div>
          <SectionLabel>Jak skládat jedenáctku</SectionLabel>
          <ChoiceGroup className="mt-2" columns={2} ariaLabel="Jak skládat jedenáctku U21" value={choice.priority}
            onChange={(priority) => change({ priority })} options={PRIORITIES} />
        </div>

        <div>
          <SectionLabel>Formace</SectionLabel>
          <ChoiceGroup className="mt-2" ariaLabel="Formace U21" value={choice.formation ?? BY_PLAYERS}
            onChange={(v) => change({ formation: v === BY_PLAYERS ? null : v })}
            options={[{ value: BY_PLAYERS, label: "Podle hráčů" }, ...AUTO_FORMATIONS.map((f) => ({ value: f as string, label: f }))]} />
          {!choice.formation && outlook.formation && (
            <p className="text-sm text-muted mt-2">Pro příští zápas vychází {outlook.formation}.</p>
          )}
        </div>

        <div>
          <SectionLabel>Musí hrát ({choice.mustPlay.length} z {MAX_MUST_PLAY})</SectionLabel>
          {outlook.chosen.length > 0 && (
            <div className="mt-2 -mx-3 border-y border-line-soft">
              {outlook.chosen.map(({ player, status }) => (
                <ListRow key={player.id} leading={<PositionBadge position={player.position} />}
                  title={`${player.firstName} ${player.lastName}`} meta={`${player.age} let, hodnocení ${player.rating}`}
                  trailing={<ChosenChip status={status} />} />
              ))}
            </div>
          )}
          <p className="text-sm text-muted mt-2">
            {outlook.chosen.length === 0
              ? `Vyber až ${MAX_MUST_PLAY} hráčů, kteří nastoupí v základu, i když jsou slabší než ostatní.`
              : view.match
                ? [
                  outlook.chosen.some((c) => c.status?.kind === "starts" && c.status.moved) && "Na své místo se nevejdou všichni, zkus jinou formaci.",
                  outlook.chosen.some((c) => c.status?.kind === "out") && "Kdo teď nemůže, ve výběru zůstane a vrátí se, až bude moct.",
                  "Zbytek sestavy doplní hra.",
                ].filter(Boolean).join(" ")
                : "Další zápas U21 zatím není v rozpisu. Výběr bude platit, až se zase začne hrát."}
          </p>
          <Button variant="secondary" className="mt-3 w-full sm:w-auto" onClick={() => setPicking(true)}>
            {choice.mustPlay.length ? "Změnit výběr" : "Vybrat hráče"}
          </Button>
        </div>

        {outlook.rows.length > 0 && (
          <div>
            <SectionLabel>Příště nastoupí</SectionLabel>
            <dl className="mt-2 space-y-1 text-sm">
              {outlook.rows.map(({ label, players }) => (
                <div key={label} className="flex gap-2">
                  <dt className="w-16 shrink-0 text-muted">{label}</dt>
                  <dd className="min-w-0">
                    {players.length === 0 ? "nikdo" : players.map(({ player, chance }, i) => (
                      <span key={player.id}>
                        {i > 0 && ", "}
                        <Link href={`/hrac/${player.id}`} className={`hover:underline ${chance ? "font-bold text-pitch-600" : "text-ink"}`}>{player.lastName}</Link>
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
            {chances && outlook.rows.some((r) => r.players.some((p) => p.chance)) && (
              <p className="text-sm text-muted mt-2">Zeleně je, kdo by na výsledek nehrál.</p>
            )}
          </div>
        )}

        <div className="space-y-2">
          <Button size="lg" className="w-full" disabled={!dirty || saving} onClick={save}>
            {saving ? "Ukládám…" : dirty || !isSet ? "Uložit" : "Uloženo"}
          </Button>
          <p className="text-sm text-muted">Platí pro všechny zápasy U21, dokud to nezměníš.</p>
        </div>
      </div>

      <PlayerPicker open={picking} onClose={() => setPicking(false)} view={view} mustPlay={choice.mustPlay}
        onChange={(mustPlay) => change({ mustPlay })} />
    </CollapsibleCard>
  );
}

/** Kádr U21 po řadách, klepnutím se hráč vybere nebo zruší. */
function PlayerPicker({ open, onClose, view, mustPlay, onChange }: {
  open: boolean; onClose: () => void; view: U21LineupView; mustPlay: string[]; onChange: (mustPlay: string[]) => void;
}) {
  const [full, setFull] = useState(false);
  const toggle = (id: string) => {
    const next = toggleMustPlay(view.squad, mustPlay, id);
    setFull(next === mustPlay);
    if (next !== mustPlay) onChange(next);
  };
  return (
    <Sheet open={open} onClose={onClose} title="Kdo musí hrát">
      <div className="px-4 pt-3 sm:pt-5 pb-2 space-y-4">
        <h3 className="font-heading font-bold text-lg text-ink">Kdo musí hrát</h3>
        {ROWS.map(({ position, label }) => {
          const players = view.squad.filter((p) => p.position === position);
          return players.length > 0 && (
            <div key={position}>
              <SectionLabel>{label}</SectionLabel>
              <ChoiceGroup className="mt-2" multiple columns={2} ariaLabel={label} value={mustPlay} onChange={toggle}
                options={players.map((p) => ({
                  value: p.id, label: `${p.firstName} ${p.lastName}`,
                  hint: `${p.age} let, hodnocení ${p.rating}${p.absence ? `, ${ABSENCE_LABEL[p.absence]}` : ""}`,
                }))} />
            </div>
          );
        })}
      </div>
      <div className="sticky bottom-0 bg-paper border-t border-line px-4 pt-3 space-y-2" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom, 0px))" }}>
        {full && <p role="status" className="text-sm text-warn font-semibold">Vybrat jde nejvýš {MAX_MUST_PLAY} hráčů. Nejdřív někoho odeber.</p>}
        <Button size="lg" className="w-full" onClick={onClose}>Hotovo ({mustPlay.length} z {MAX_MUST_PLAY})</Button>
      </div>
    </Sheet>
  );
}
