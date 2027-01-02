"use client";

/**
 * Dotazy na cenu (2026-11-29): kdo se ptá na mé hráče (odpovím jedním klepnutím) a na koho
 * jsem se ptal já. Odpověď „prodám za X“ platí 48 hodin: nabídka za tu cenu zaplacená naráz
 * projde hned, bez potvrzování.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, apiAction } from "@/lib/api";
import { Button, ErrorBox, ListCard, ListRow, PositionBadge, StatusChip, type ChipTone } from "@/components/ui";
import { MoneyInput } from "@/components/ui/money-input";
import { formatKc } from "@/lib/format";

type Answer = "not_for_sale" | "price" | "make_offer";

export interface InquiryItem {
  id: string;
  status: "pending" | "answered" | "expired" | "cancelled";
  answer: Answer | null;
  quotedPrice: number | null;
  quoteExpiresAt: string | null;
  quoteUsed: boolean;
  expiresAt: string;
  createdAt: string;
  player: { id: string; firstName: string; lastName: string; position: string; age: number; overall: number } | null;
  otherClub: { id: string; name: string };
  playerInterest: number | null;
  /** Běžící nabídka na hráče, na kterého ses ptal. */
  activeOfferId?: string | null;
}

const INTEREST: Record<number, { label: string; tone: ChipTone }> = {
  0: { label: "Nechce odejít", tone: "neutral" },
  1: { label: "Váhá", tone: "neutral" },
  2: { label: "Chce přestoupit", tone: "warn" },
  3: { label: "Velmi chce přestoupit", tone: "danger" },
};

function hoursLeft(iso: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 3_600_000));
}

/** Stav vlastního dotazu slovy a barvou. */
function outgoingStatus(i: InquiryItem): { text: string; tone: ChipTone } {
  if (i.activeOfferId) return { text: "Rozjednáno", tone: "ok" };
  if (i.status === "pending") return { text: "Čeká na odpověď", tone: "neutral" };
  if (i.status === "expired") return { text: "Neodpověděli", tone: "neutral" };
  if (i.answer === "not_for_sale") return { text: "Neprodají", tone: "danger" };
  if (i.answer === "make_offer") return { text: "Pošli nabídku", tone: "warn" };
  if (i.quoteUsed) return { text: "Koupeno za cenu", tone: "ok" };
  if (hoursLeft(i.quoteExpiresAt) <= 0) return { text: "Cena vypršela", tone: "neutral" };
  return { text: `Prodají za ${formatKc(i.quotedPrice ?? 0)}`, tone: "ok" };
}

function IncomingRow({ teamId, item, onDone }: { teamId: string; item: InquiryItem; onDone: () => void }) {
  const [pricing, setPricing] = useState(false);
  const [price, setPrice] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const p = item.player;
  const interest = item.playerInterest != null ? INTEREST[item.playerInterest] : null;

  const send = async (answer: Answer) => {
    if (sending) return;
    setSending(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/inquiries/${item.id}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(answer === "price" ? { answer, price } : { answer }),
    }), "Odpověď na dotaz se nepodařilo odeslat");
    setSending(false);
    if (ok) onDone();
  };
  const priceOk = price != null && price >= 500 && price % 100 === 0;

  return (
    <ListRow
      tone="warn"
      title={p ? (
        <span className="inline-flex items-center gap-2 flex-wrap">
          <Link href={`/hrac/${p.id}`} className="hover:text-pitch-500 underline decoration-pitch-500/20">{p.firstName} {p.lastName}</Link>
          <PositionBadge position={p.position as "GK" | "DEF" | "MID" | "FWD"} />
        </span>
      ) : "Hráč"}
      detail={<>
        <span className="block"><span className="font-bold">{item.otherClub.name}</span> se ptá, jestli ho pustíš a za kolik. Odpovědět můžeš ještě {hoursLeft(item.expiresAt)} h.</span>
        {interest && <span className="block mt-1"><StatusChip tone={interest.tone}>{interest.label}</StatusChip></span>}
        {pricing ? (
          <div className="mt-2 space-y-2">
            <span className="block text-meta text-muted">Cena platí 48 hodin. Nabídka za ni zaplacená naráz projde hned, bez tvého potvrzení.</span>
            <MoneyInput value={price} onChange={setPrice} placeholder="Cena v Kč" autoFocus className="input w-full max-w-[220px]" />
            {price != null && !priceOk && <ErrorBox message="Cena musí být aspoň 500 Kč a v celých stovkách." />}
            <span className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => send("price")} disabled={!priceOk || sending}>{sending ? "Odesílám…" : "Odpovědět"}</Button>
              <Button size="sm" variant="ghost" onClick={() => setPricing(false)} disabled={sending}>Zpět</Button>
            </span>
          </div>
        ) : (
          <span className="flex flex-wrap gap-2 mt-2">
            <Button size="sm" onClick={() => setPricing(true)} disabled={sending}>Prodám za…</Button>
            <Button size="sm" variant="secondary" onClick={() => send("not_for_sale")} disabled={sending}>Neprodám</Button>
            <Button size="sm" variant="ghost" onClick={() => send("make_offer")} disabled={sending}>Ať pošlou nabídku</Button>
          </span>
        )}
      </>}
    />
  );
}

function OutgoingRow({ item }: { item: InquiryItem }) {
  const p = item.player;
  const st = outgoingStatus(item);
  const canBuy = !item.activeOfferId && item.answer === "price" && !item.quoteUsed && hoursLeft(item.quoteExpiresAt) > 0 && item.quotedPrice != null && p;
  return (
    <ListRow
      title={p ? (
        <span className="inline-flex items-center gap-2 flex-wrap">
          <Link href={`/hrac/${p.id}`} className="hover:text-pitch-500 underline decoration-pitch-500/20">{p.firstName} {p.lastName}</Link>
          <PositionBadge position={p.position as "GK" | "DEF" | "MID" | "FWD"} />
        </span>
      ) : "Hráč"}
      meta={item.otherClub.name}
      detail={<>
        <span className="block mt-0.5"><StatusChip tone={st.tone}>{st.text}</StatusChip></span>
        {item.activeOfferId && (
          <span className="block mt-2">
            <Link href={`/prestupy/nabidka/${item.activeOfferId}`} className="btn btn-secondary btn-sm">Otevřít nabídku</Link>
          </span>
        )}
        {canBuy && (
          <span className="block mt-2">
            <span className="block text-meta text-muted mb-1.5">Cena platí ještě {hoursLeft(item.quoteExpiresAt)} h.</span>
            <Link href={`/hrac/${p.id}?nabidka=${item.quotedPrice}`} className="btn btn-primary btn-sm">Nabídnout {formatKc(item.quotedPrice!)}</Link>
          </span>
        )}
        {!item.activeOfferId && item.answer === "make_offer" && p && (
          <span className="block mt-2">
            <Link href={`/hrac/${p.id}`} className="btn btn-secondary btn-sm">Poslat nabídku</Link>
          </span>
        )}
      </>}
    />
  );
}

/** Dotazy na cenu v záložce Nabídky. Prázdné seznamy se nekreslí. */
export function InquiriesCard({ teamId }: { teamId: string }) {
  const [data, setData] = useState<{ incoming: InquiryItem[]; outgoing: InquiryItem[] } | null>(null);
  const load = useCallback(() => {
    apiFetch<{ incoming: InquiryItem[]; outgoing: InquiryItem[] }>(`/api/teams/${teamId}/inquiries`)
      .then(setData)
      .catch((e) => { console.error("Načtení dotazů na cenu:", e); setData({ incoming: [], outgoing: [] }); });
  }, [teamId]);
  useEffect(() => { load(); }, [load]);
  if (!data) return null;
  return (
    <>
      {data.incoming.length > 0 && (
        <ListCard title="Dotazy na tvé hráče" count={data.incoming.length}>
          {data.incoming.map((i) => <IncomingRow key={i.id} teamId={teamId} item={i} onDone={load} />)}
        </ListCard>
      )}
      {data.outgoing.length > 0 && (
        <ListCard title="Tvé dotazy na cenu" count={data.outgoing.length}>
          {data.outgoing.map((i) => <OutgoingRow key={i.id} item={i} />)}
        </ListCard>
      )}
    </>
  );
}
