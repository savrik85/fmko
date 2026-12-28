"use client";

/** Rozhodnutí o jednom případu: o co klub žádá, důvod a tlačítka Povolit a Zamítnout. */

import { useState } from "react";
import { apiAction, apiFetch } from "@/lib/api";
import { Button, EntityLink, Modal, PositionBadge } from "@/components/ui";
import { olderPlayersRequest } from "@/lib/u21-older-players";
import { untilDay } from "@/lib/weekday-text";
import type { OpenCase } from "./types";

/** Server chce u zamítnutí důvod aspoň takhle dlouhý. */
const MIN_REASON = 10;

/** O co klub žádá a co k tomu patří. Stojí v řádku na stole i v okně s rozhodnutím. */
export function CaseSubject({ c }: { c: OpenCase }) {
  const [request, alternative] = olderPlayersRequest(c.details);
  return (
    <span className="block text-sm text-ink">
      <span className="block">{request}</span>
      <span className="block my-2 space-y-1.5">
        {c.details.players.map((p) => (
          <span key={p.id} className="flex items-center gap-2">
            <PositionBadge position={p.position} />
            <span className="min-w-0 break-words">
              <EntityLink type="player" id={p.id}>{p.name}</EntityLink>, {p.age} let, hodnocení {p.rating}
            </span>
          </span>
        ))}
      </span>
      <span className="block">{alternative}</span>
      {c.clubComment && <span className="block mt-2 break-words">Klub vzkazuje: „{c.clubComment}“</span>}
    </span>
  );
}

export function CaseDecision({ c, teamId, gameDate, onClose, onSaved }: {
  c: OpenCase; teamId: string; gameDate: string | null; onClose: () => void; onSaved: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const tooShort = reason.trim().length < MIN_REASON;

  const decide = async (decision: "grant" | "reject") => {
    setSaving(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/competition/cases/${c.id}/decision`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, reason }),
    }), "Rozhodnutí se nepodařilo uložit");
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Modal isOpen onClose={onClose} title="Výjimka pro starší hráče" closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="text-lg font-heading break-words">Výjimka pro starší hráče: {c.team.name}</div>
        <CaseSubject c={c} />

        <p className="text-sm text-muted">
          Po povolení hrají za U21 nejvýš pět kol a pak se vrátí do áčka. Další výjimku už klub letos nedostane.
          Když {untilDay(c.decideBy, gameDate)} nerozhodneš, žádost platí.
        </p>

        <label className="block text-sm text-muted">
          Důvod (k zamítnutí povinný, uvidí ho celá soutěž)
          <textarea className="input w-full mt-1" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="Proč ano, nebo proč ne?" />
        </label>
        {tooShort && <p className="text-sm text-muted">K zamítnutí napiš aspoň {MIN_REASON} znaků.</p>}

        <div className="flex gap-2">
          <Button size="lg" variant="secondary" className="flex-1" disabled={saving || tooShort} onClick={() => decide("reject")}>Zamítnout</Button>
          <Button size="lg" className="flex-1" disabled={saving} onClick={() => decide("grant")}>{saving ? "Ukládám…" : "Povolit"}</Button>
        </div>
      </div>
    </Modal>
  );
}
