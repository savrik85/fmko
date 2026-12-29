"use client";

import { MoneyInput, formatAmount } from "@/components/ui/money-input";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { arrivalLabel, formatTermsSummary, type ArrivalWindow, type TransferTerms } from "@okresni-masina/shared";
import { TransferTermsFields, type TermsValue } from "@/components/transfers/transfer-terms";
import { SheetDialog, ChoiceGroup } from "@/components/ui";
import { MessageDialog } from "./MessageDialog";
import { formatKc } from "@/lib/format";

type DialogKind = "accept" | "counter" | "reject" | null;

export function ActionBar({
  onAccept, onCounter, onReject,
  currentAmount, defaultCounter, terms, termsNegotiable, arrivalWindow = null, adminFee, payNow,
  canAfford, waiting, role, hideCounter, rejectWarning, initialDialog = null, saleDeductions = null, hasSwap = false, swap = null,
}: {
  onAccept: (message: string) => Promise<void>;
  onCounter: (amount: number, message: string, terms: TermsValue | null, swapIds: string[] | null) => Promise<void>;
  onReject: (message: string) => Promise<void>;
  currentAmount: number;
  defaultCounter: number;
  /** Podmínky posledního návrhu. */
  terms: TransferTerms;
  /** U trvalého přestupu mezi lidmi jde v protinávrhu měnit i splátky a procenta. */
  termsNegotiable: boolean;
  /** Kdy jde v protinávrhu domluvit pozdější příchod; null = jen hned. */
  arrivalWindow?: ArrivalWindow | null;
  adminFee: number;
  /** Kolik kupující zaplatí při přijetí hned. */
  payNow: number;
  canAfford: boolean;
  waiting: boolean;
  role: "buyer" | "seller";
  hideCounter?: boolean; // virtuální klub o ceně nejedná
  rejectWarning?: string | null; // varování, když hráč o přestup stojí
  initialDialog?: DialogKind;
  /** Prodávající za hráče sám splácí nebo slíbil procenta: co se mu z ceny hned strhne. */
  saleDeductions?: { settle: number; settleTo: string; sellOnPct: number; sellOnTo: string; sellOn: number; withSwap: boolean } | null;
  /** U výměny hráčů jde i nulový doplatek. */
  hasSwap?: boolean;
  /**
   * Výměna v protinávrhu (jen trvalý přestup mezi kluby ve hře): klub kupujícího a hráči na výměnu
   * v posledním návrhu. Kupující je mění, prodávající si o ně řekne.
   */
  swap?: { buyerTeamId: string; currentIds: string[]; targetPlayerId: string } | null;
}) {
  const [dialog, setDialog] = useState<DialogKind>(initialDialog);

  if (waiting) {
    return (
      <div className="text-center py-3">
        <div className="font-heading font-bold text-muted text-sm uppercase tracking-wider">
          ⏳ Čeká se na odpověď soupeře
        </div>
      </div>
    );
  }

  const acceptDisabled = role === "buyer" && !canAfford;

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            disabled={acceptDisabled}
            onClick={() => setDialog("accept")}
            className="flex-1 sm:flex-none min-w-[140px] px-4 py-2.5 rounded-soft font-heading font-bold bg-pitch-500 text-white hover:bg-pitch-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Přijmout
          </button>
          {!hideCounter && (
          <button
            onClick={() => setDialog("counter")}
            className="flex-1 sm:flex-none min-w-[120px] px-4 py-2.5 rounded-soft font-heading font-bold bg-gold-500 text-white hover:bg-gold-600 transition-colors"
          >
            Protinabídka
          </button>
          )}
          <button
            onClick={() => setDialog("reject")}
            className="flex-1 sm:flex-none min-w-[120px] px-4 py-2.5 rounded-soft font-heading font-bold bg-gray-100 text-muted hover:bg-gray-200 transition-colors"
          >
            Odmítnout
          </button>
        </div>
        <div className="text-center text-sm text-muted tabular-nums">
          {role === "buyer"
            ? `Přijetím zaplatíš hned ${formatKc(payNow)}${terms.installments > 0 ? `, zbytek ve ${terms.installments} týdenních splátkách` : ""}.`
            : `Kupující při přijetí pošle hned ${formatKc(payNow - adminFee)}${terms.installments > 0 ? `, zbytek ve ${terms.installments} týdenních splátkách` : ""}.`}
        </div>
        {terms.arrival && (
          <div className="text-center text-sm text-ink">
            {role === "buyer"
              ? `Hráč přijde ${arrivalLabel(terms.arrival)}, do té doby hraje u prodávajícího. Dohoda je závazná, zrušit ji nejde.`
              : `Hráč odejde ${arrivalLabel(terms.arrival)}. Do té doby hraje u tebe a mzdu mu platíš ty. Dohoda je závazná, zrušit ji nejde.`}
          </div>
        )}
        {saleDeductions && (
          <div className="mx-auto w-full max-w-sm rounded-xl bg-gold-50 border border-gold-300/60 px-3 py-2 text-sm tabular-nums">
            <div className="font-heading font-bold mb-1">Z ceny se ti hned strhne</div>
            {saleDeductions.settle > 0 && (
              <div className="flex justify-between gap-3"><span>Doplacení splátek pro {saleDeductions.settleTo}</span><span className="font-heading font-bold">{formatKc(saleDeductions.settle)}</span></div>
            )}
            {saleDeductions.sellOnPct > 0 && (
              <div className="flex justify-between gap-3"><span>{saleDeductions.sellOnPct} % pro {saleDeductions.sellOnTo}</span><span className="font-heading font-bold">{formatKc(saleDeductions.sellOn)}{saleDeductions.withSwap ? " a víc" : ""}</span></div>
            )}
            <div className="flex justify-between gap-3 border-t border-gold-300/60 mt-1 pt-1">
              <span>Zůstane ti z ceny</span>
              <span className="font-heading font-bold">{formatKc(currentAmount - saleDeductions.settle - saleDeductions.sellOn)}</span>
            </div>
            {saleDeductions.withSwap && (
              <div className="text-muted mt-1">U výměny se procenta počítají i z tržní ceny hráče, kterého dostaneš.</div>
            )}
          </div>
        )}
        {role === "buyer" && !canAfford && (
          <div className="text-center text-sm text-red-600 italic">
            {terms.installments > 0 ? "Nemáš dost peněz ani na zálohu" : "Nemáš dostatek prostředků na přijetí této nabídky"}
          </div>
        )}
      </div>

      {dialog === "accept" && (
        <MessageDialog
          title="Přijmout nabídku?"
          description={currentAmount > 0 ? formatTermsSummary(terms) : hasSwap ? "Výměna hráčů bez doplatku" : "Zdarma"}
          confirmLabel="Přijmout"
          confirmColor="pitch"
          onCancel={() => setDialog(null)}
          onConfirm={async (msg) => { await onAccept(msg); setDialog(null); }}
        />
      )}
      {dialog === "reject" && (
        <MessageDialog
          title="Odmítnout nabídku?"
          description={rejectWarning ?? ""}
          confirmLabel="Odmítnout"
          confirmColor="red"
          onCancel={() => setDialog(null)}
          onConfirm={async (msg) => { await onReject(msg); setDialog(null); }}
        />
      )}
      {dialog === "counter" && (
        <CounterDialog
          initial={defaultCounter}
          allowZero={hasSwap}
          initialTerms={termsNegotiable ? { upfrontPct: terms.upfrontPct, installments: terms.installments, sellOnPct: terms.sellOnPct, arrival: terms.arrival ?? null } : null}
          arrivalWindow={arrivalWindow}
          onCancel={() => setDialog(null)}
          swap={swap}
          role={role}
          onConfirm={async (amount, msg, t, swapIds) => { await onCounter(amount, msg, t, swapIds); setDialog(null); }}
        />
      )}
    </>
  );
}

interface SwapCandidate { id: string; first_name: string; last_name: string; position: string; age: number; overall_rating: number }

const POS_SHORT: Record<string, string> = { GK: "BRA", DEF: "OBR", MID: "ZÁL", FWD: "ÚTO" };

function CounterDialog({ initial, allowZero, initialTerms, arrivalWindow, swap, role, onCancel, onConfirm }: {
  initial: number;
  allowZero: boolean;
  /** null = podmínky se nevyjednávají (hostování). */
  initialTerms: TermsValue | null;
  arrivalWindow: ArrivalWindow | null;
  swap: { buyerTeamId: string; currentIds: string[]; targetPlayerId: string } | null;
  role: "buyer" | "seller";
  onCancel: () => void;
  onConfirm: (amount: number, message: string, terms: TermsValue | null, swapIds: string[] | null) => Promise<void>;
}) {
  const [v, setV] = useState<number | null>(initial);
  const [terms, setTerms] = useState<TermsValue | null>(initialTerms);
  const [msg, setMsg] = useState("");
  const [slots, setSlots] = useState<string[]>(() => [swap?.currentIds[0] ?? "", swap?.currentIds[1] ?? ""]);
  const [candidates, setCandidates] = useState<SwapCandidate[] | null>(null);

  const buyerTeamId = swap?.buyerTeamId ?? null;
  const targetPlayerId = swap?.targetPlayerId ?? null;
  useEffect(() => {
    if (!buyerTeamId) return;
    apiFetch<SwapCandidate[]>(`/api/teams/${buyerTeamId}/players`)
      .then((list) => setCandidates(list.filter((p) => p.id !== targetPlayerId).sort((a, b) => b.overall_rating - a.overall_rating)))
      .catch((e) => { console.error("Hráči kupujícího na výměnu:", e); setCandidates([]); });
  }, [buyerTeamId, targetPlayerId]);

  const swapIds = swap ? slots.filter(Boolean) : null;
  const zeroOk = swapIds ? swapIds.length > 0 : allowZero;
  const withSwap = (swapIds?.length ?? 0) > 0;
  // S výměnou přijde hráč hned. Jinak platí zvolený den, a když ho změnit nejde, zůstane domluvený (klíč se neposílá).
  const termsToSend = (): TermsValue | null => {
    if (!terms) return null;
    const { arrival, ...rest } = terms;
    if (withSwap) return { ...rest, arrival: null };
    return arrivalWindow ? { ...rest, arrival: arrival ?? null } : rest;
  };
  const label = (p: SwapCandidate) => `${p.first_name} ${p.last_name} · ${POS_SHORT[p.position] ?? p.position} · ${p.age} let · ${p.overall_rating}`;

  return (
    <SheetDialog open title="Protinabídka" confirmLabel="Poslat" variant="gold" confirmDisabled={v == null || (v === 0 && !zeroOk)}
      onCancel={onCancel}
      onConfirm={async () => { if (v != null && (v > 0 || zeroOk)) await onConfirm(v, msg.trim(), termsToSend(), swapIds); }}>
      <label className="text-sm text-muted font-heading uppercase">Nová částka (Kč)</label>
      <MoneyInput
        value={v}
        onChange={setV}
        autoFocus
        className="w-full mt-1 px-3 py-2.5 rounded-xl border border-gray-200 bg-white font-heading font-bold text-lg tabular-nums text-center focus:outline-none focus:ring-2 focus:ring-pitch-500/30 focus:border-pitch-500"
      />
      {/* U výměny bez doplatku by všechny předvolby vyšly na nulu. */}
      {initial >= 100 && (
        <ChoiceGroup ariaLabel="Rychlá částka" size="sm" className="justify-center mt-2" value={v != null ? String(v) : null}
          onChange={(x) => setV(Number(x))}
          options={[...new Set([0.8, 1, 1.2, 1.5].map((mul) => Math.round((initial * mul) / 100) * 100))]
            .map((preset) => ({ value: String(preset), label: formatAmount(preset) }))} />
      )}
      {terms && (
        <div className="mt-4">
          <TransferTermsFields amount={v} value={terms} onChange={setTerms} arrivalWindow={arrivalWindow}
            arrivalBlocked={withSwap ? "S výměnou hráčů přijde hráč vždy hned." : null} />
        </div>
      )}
      {swap && (
        <div className="mt-4">
          <label className="text-sm text-muted font-heading uppercase">
            {role === "buyer" ? "Tvoji hráči na výměnu (volitelné, nejvýš 2)" : "Chceš k tomu hráče kupujícího? (volitelné, nejvýš 2)"}
          </label>
          {candidates === null ? (
            <div className="text-sm text-muted mt-1">Načítám hráče…</div>
          ) : (
            [0, 1].map((i) => (
              <select key={i} className="select w-full mt-1" value={slots[i]}
                aria-label={`Hráč na výměnu ${i + 1}`}
                onChange={(e) => setSlots((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}>
                <option value="">— bez výměny —</option>
                {candidates.filter((p) => p.id === slots[i] || !slots.includes(p.id)).map((p) => (
                  <option key={p.id} value={p.id}>{label(p)}</option>
                ))}
              </select>
            ))
          )}
        </div>
      )}
      <div className="mt-3">
        <label className="text-sm text-muted font-heading uppercase">Zpráva (volitelné)</label>
        <textarea
          value={msg}
          onChange={(e) => setMsg(e.target.value.slice(0, 200))}
          rows={2}
          placeholder="např. Klub přistupuje vstřícně..."
          className="input !w-full mt-1 !px-3 !py-2 !text-sm resize-none"
        />
        <div className="text-sm text-muted text-right mt-0.5 tabular-nums">{msg.length}/200</div>
      </div>
    </SheetDialog>
  );
}
