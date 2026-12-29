"use client";

/**
 * Doplacení zbytku splátek za hráče najednou: tlačítko s potvrzením a s důvodem, proč to nejde.
 * Používají ho Závazky i profil hráče. Pondělní splátky běží dál, dokud ho nikdo neklikne.
 */

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Button, ErrorBox, useConfirm } from "@/components/ui";
import { useTeam } from "@/context/team-context";
import { formatKc } from "@/lib/format";

export interface PayableDeal { id: string; playerName: string; otherTeamName: string; remaining: number }

export function PayOffButton({ teamId, deal, onPaid }: { teamId: string; deal: PayableDeal; onPaid: () => void }) {
  const { budget } = useTeam();
  const { confirm, dialog } = useConfirm({ sheet: true });
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (budget === null) return null;
  const left = budget - deal.remaining;

  const payOff = async () => {
    const ok = await confirm({
      title: "Doplatit zbytek najednou?",
      description: `${deal.playerName} bude celý zaplacený a další splátky se už nestrhnou.`,
      details: [
        { label: "Dostane", value: deal.otherTeamName },
        { label: "Zaplatíš", value: `−${formatKc(deal.remaining)}`, color: "text-card-red" },
        { label: "Na účtu ti zbude", value: formatKc(left) },
      ],
      confirmLabel: "Doplatit",
    });
    if (!ok) return;
    setPaying(true);
    setError(null);
    try {
      await apiFetch(`/api/teams/${teamId}/installments/${deal.id}/payoff`, { method: "POST" });
      onPaid();
    } catch (e) {
      console.error("pay off installments:", e);
      setError(e instanceof Error ? e.message : "Doplacení se nepovedlo.");
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="mt-3 space-y-2">
      {dialog}
      <Button variant="secondary" onClick={payOff} disabled={left < 0 || paying}>
        {paying ? "Platím…" : "Doplatit zbytek"}
      </Button>
      {left < 0 && <div className="text-sm text-muted">Na doplacení najednou ti chybí {formatKc(-left)}.</div>}
      {error && <ErrorBox message={error} />}
    </div>
  );
}

/** Co se stalo po doplacení. Dohoda ze seznamu zmizí, bez téhle věty by nebylo vidět, že se to povedlo. */
export function PaidOffNote({ playerName }: { playerName: string }) {
  const note = useRef<HTMLParagraphElement>(null);
  // Věta je nad seznamem a klikalo se dole u hráče, na mobilu by zůstala mimo obrazovku.
  useEffect(() => { note.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [playerName]);
  return <p ref={note} className="text-base text-pitch-600" role="status">{playerName} je doplacený. Další splátky už nebudou.</p>;
}
