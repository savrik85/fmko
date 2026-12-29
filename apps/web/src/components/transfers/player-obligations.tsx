"use client";

/**
 * Smluvní závazky k jednomu hráči z pohledu mého klubu: co za něj splácím nebo mi kdo splácí
 * a komu patří procenta z jeho příštího přestupu. Cizímu klubu server nic nevrátí, takže se
 * karta neukáže.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { SectionLabel } from "@/components/ui";
import { PaidOffNote, PayOffButton } from "@/components/transfers/pay-off-button";
import { CPU_CLUB_ID } from "@okresni-masina/shared";
import { formatKc } from "@/lib/format";

interface Deal {
  id: string; playerName: string; otherTeamId: string; otherTeamName: string; totalAmount: number; remaining: number;
  installmentAmount: number; installmentsPaid: number; installmentsTotal: number; nextPayment: number;
}
interface Clause { otherTeamId: string; otherTeamName: string; pct: number }
interface PlayerObligations { paying: Deal | null; receiving: Deal | null; sellOnOwed: Clause | null; sellOnClaim: Clause | null }


function Team({ id, name }: { id: string; name: string }) {
  if (id === CPU_CLUB_ID) return <span className="font-heading font-bold">{name}</span>;
  return <Link href={`/tym/${id}`} className="font-heading font-bold hover:text-pitch-500 underline decoration-pitch-500/20">{name}</Link>;
}

export function PlayerObligationsCard({ teamId, playerId }: { teamId: string; playerId: string }) {
  const [data, setData] = useState<PlayerObligations | null>(null);
  const [paidOff, setPaidOff] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<PlayerObligations>(`/api/teams/${teamId}/players/${playerId}/obligations`)
      .then(setData)
      .catch((e) => console.error("load player obligations:", e));
  }, [teamId, playerId]);
  useEffect(() => { setPaidOff(null); load(); }, [load]);

  if (!data || (!paidOff && !data.paying && !data.receiving && !data.sellOnOwed && !data.sellOnClaim)) return null;
  const { paying, receiving, sellOnOwed, sellOnClaim } = data;

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-2">
        <SectionLabel>Smluvní závazky</SectionLabel>
        <Link href="/prestupy?tab=squad&tym=zavazky" className="text-sm text-muted hover:text-pitch-500 underline decoration-pitch-500/20">Všechny závazky</Link>
      </div>
      {paidOff && <div className="mb-3"><PaidOffNote playerName={paidOff} /></div>}
      <ul className="space-y-2 text-sm">
        {paying && (
          <li>
            Splácíš ho klubu <Team id={paying.otherTeamId} name={paying.otherTeamName} />: cena {formatKc(paying.totalAmount)},
            zbývá <span className="font-heading font-bold tabular-nums">{formatKc(paying.remaining)}</span>,
            příští pondělí {formatKc(paying.nextPayment)} (splátka {paying.installmentsPaid + 1} z {paying.installmentsTotal}).
            <span className="block text-muted">Když ho prodáš, zbytek se doplatí hned z ceny prodeje.</span>
            <PayOffButton teamId={teamId} deal={paying} onPaid={() => { setPaidOff(paying.playerName); load(); }} />
          </li>
        )}
        {receiving && (
          <li>
            <Team id={receiving.otherTeamId} name={receiving.otherTeamName} /> ti za něj splácí: cena {formatKc(receiving.totalAmount)},
            zbývá <span className="font-heading font-bold tabular-nums">{formatKc(receiving.remaining)}</span>,
            příští pondělí {formatKc(receiving.nextPayment)} (splátka {receiving.installmentsPaid + 1} z {receiving.installmentsTotal}).
          </li>
        )}
        {sellOnOwed && (
          <li>
            Až ho prodáš, <Team id={sellOnOwed.otherTeamId} name={sellOnOwed.otherTeamName} /> dostane{" "}
            <span className="font-heading font-bold">{sellOnOwed.pct} %</span> z ceny.
            <span className="block text-muted">Propustit ho kvůli tomu nejde. Když odejde sám zadarmo, procenta propadnou.</span>
          </li>
        )}
        {sellOnClaim && (
          <li>
            Až ho <Team id={sellOnClaim.otherTeamId} name={sellOnClaim.otherTeamName} /> prodá, dostaneš{" "}
            <span className="font-heading font-bold">{sellOnClaim.pct} %</span> z ceny.
          </li>
        )}
      </ul>
    </div>
  );
}
