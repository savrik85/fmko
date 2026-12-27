"use client";

/** Přeřazení rozhodčího na U21: co trest udělá, kdy skončí a povinný důvod. */

import { useState } from "react";
import { apiAction, apiFetch } from "@/lib/api";
import { Button, Modal } from "@/components/ui";
import { comma } from "@/lib/referee-decision";
import type { RefereeData, RefereeRow } from "./types";
import { plural } from "./ui";

/** Server chce odůvodnění aspoň takhle dlouhé. */
const MIN_REASON = 10;

export function MoveToU21Form({ referee, teamId, rule, onClose, onSaved }: {
  referee: RefereeRow; teamId: string; rule: RefereeData["u21"]; onClose: () => void; onSaved: () => void;
}) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const tooShort = note.trim().length < MIN_REASON;
  if (!rule.window) return null;
  const { rounds, untilWeek } = rule.window;

  const submit = async () => {
    setSaving(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/competition/referee-u21`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refereeId: referee.refereeId, note }),
    }), "Rozhodčího se nepodařilo přeřadit");
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Modal isOpen onClose={onClose} title="Přeřazení na U21" closeOnBackdrop={false}>
      <div className="p-5 space-y-4">
        <div className="text-lg font-heading">Přeřadit na U21: {referee.name}</div>
        <p className="text-sm text-muted">
          Přestane pískat ligu dospělých, pohár i turnaje a na U21 dostane zápas každé kolo.
          Ligový zápas, který mu los už přidělil, dopíská.
        </p>

        <div className="rounded-lg bg-paper p-3 text-sm space-y-1">
          <div className="font-semibold">Kdy se vrátí</div>
          <div>Jakmile bude mít z posledních {rule.matches} zápasů U21 průměr {comma(rule.grade)} nebo lepší.</div>
          <div>Nejpozději po {untilWeek}. kole, tedy za {rounds} {plural(rounds, "kolo", "kola", "kol")}.</div>
        </div>

        <div className="rounded-lg bg-paper p-3 text-sm space-y-1">
          <div className="font-semibold">Přijdeš o část důvěry</div>
          <div>Víc než za stopku, míň než za vyškrtnutí. Kdo ti nevěří, odnese si ze školení jen polovinu. Když se vrátí dřív díky známkám, kus důvěry ti vrátí.</div>
          <div className="text-muted">Letos ti {plural(rule.remaining, "zbývá", "zbývají", "zbývá")} {rule.remaining} přeřazení.</div>
        </div>

        <label className="block text-sm text-muted">
          Odůvodnění (povinné, v listině ho uvidí celá soutěž)
          <textarea className="input w-full mt-1" rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Co se má na U21 zlepšit?" />
        </label>
        {tooShort && <p className="text-sm text-muted">Napiš aspoň {MIN_REASON} znaků.</p>}

        <div className="flex gap-2">
          <Button size="lg" variant="secondary" className="flex-1" onClick={onClose}>Zrušit</Button>
          <Button size="lg" className="flex-1" disabled={saving || tooShort} onClick={submit}>{saving ? "Odesílám…" : "Přeřadit na U21"}</Button>
        </div>
      </div>
    </Modal>
  );
}
