"use client";

/**
 * Co může komisař s jedním rozhodčím udělat: školení, licence, stopka, přeřazení na U21, vyškrtnutí.
 *
 * Všechno je na jednom místě, protože listina má skoro čtyřicet jmen a čtyři
 * tlačítka u každého by se na mobilu nedala číst.
 */

import { useState } from "react";
import { apiAction, apiFetch } from "@/lib/api";
import { Button, ChoiceGroup, Modal, SectionLabel, StatusChip } from "@/components/ui";
import { gainText, pauseBlocked, u21Blocked, u21Progress } from "@/lib/referee-decision";
import { trustTone, trustWord } from "@/lib/referee-info";
import { czk, formatDate } from "./ui";
import type { CourseKind, RefereeData, RefereeRow, RefereeTraining } from "./types";

/** Důvod, proč teď školit nejde, nebo null. Server hlídá totéž znovu. */
export function courseBlocked(r: RefereeRow, t: RefereeTraining): string | null {
  if (r.course) return r.course.status === "running" ? null : "Letošní školení už má za sebou. Další jde až příští sezónu.";
  if (r.trust?.refuses) return "Školení od tebe odmítá. Musí nejdřív vychladnout, každé odehrané kolo trochu.";
  if (t.budget <= 0) return "Grémium zatím neschválilo rozpočet na školení.";
  if (t.spent + t.price > t.budget) return `Rozpočet na školení je vyčerpaný (${czk(t.spent)} z ${czk(t.budget)}).`;
  if (t.running >= t.maxRunning) return `Najednou se můžou školit nejvýš ${t.maxRunning} rozhodčí. Počkej, až někdo skončí.`;
  return null;
}

export function GrantLicenceButton({ referee, teamId, onSaved }: { referee: RefereeRow; teamId: string; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/competition/referee-licences`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refereeId: referee.refereeId }),
    }), "Licenci se nepodařilo udělit");
    setSaving(false);
    if (ok) onSaved();
  };
  return <Button disabled={saving} onClick={submit}>{saving ? "Ukládám…" : `Udělit licenci ${referee.nextLicence}`}</Button>;
}

export function RefereeDecision({ referee, data, teamId, onPause, onU21, onBan, onClose, onSaved }: {
  referee: RefereeRow; data: RefereeData; teamId: string; onPause: () => void; onU21: () => void;
  /** Chybí, když vyškrtnutí teď nejde. */
  onBan?: () => void; onClose: () => void; onSaved: () => void;
}) {
  const [kind, setKind] = useState<CourseKind | null>(null);
  const [saving, setSaving] = useState(false);
  const { training } = data;
  const blocked = courseBlocked(referee, training);
  const pauseReason = pauseBlocked(referee, data);
  const u21Reason = u21Blocked(referee, data);
  const reasons = [...new Set([pauseReason, u21Reason])].filter((reason): reason is string => reason !== null);
  const running = referee.course?.status === "running" ? referee.course : null;
  const trust = referee.trust?.value ?? 0;

  const sendToCourse = async () => {
    if (!kind) return;
    setSaving(true);
    const ok = await apiAction(apiFetch(`/api/teams/${teamId}/competition/referee-courses`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refereeId: referee.refereeId, kind }),
    }), "Školení se nepodařilo objednat");
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Modal isOpen onClose={onClose} title={referee.name}>
      <div className="p-5 space-y-5">
        <div className="space-y-1.5 text-sm">
          <div className="text-lg font-heading">{referee.name}</div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted">Jak ti důvěřuje</span>
            <StatusChip tone={trustTone(trust)}>{trustWord(trust)}</StatusChip>
          </div>
          {referee.trust?.reason && <p className="text-muted italic">„{referee.trust.reason}“</p>}
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted">Zkušenost</span>
            <strong className="tabular-nums">{referee.experience} ze 100</strong>
          </div>
          {referee.licence && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Licence</span><strong>{referee.licence}</strong>
            </div>
          )}
        </div>

        {referee.nextLicence && (
          <div>
            <p className="text-sm mb-2">Na licenci {referee.nextLicence} už má zkušenosti. Když bude čekat déle než čtrnáct dní, začne ti věřit míň.</p>
            <GrantLicenceButton referee={referee} teamId={teamId} onSaved={onSaved} />
          </div>
        )}

        <div>
          <SectionLabel>Školení</SectionLabel>
          {running ? (
            <p className="text-sm">{running.label} do {formatDate(running.endsAt)}, potom {gainText(running.kind, running.change)}. Zápasy mezitím píská dál.</p>
          ) : blocked ? (
            <>
              <p className="text-sm">{blocked}</p>
              {!referee.course && !referee.trust?.refuses && (
                <div className="text-sm text-muted mt-2 space-y-1">
                  {training.kinds.map((k) => (
                    <div key={k.kind}><strong className="text-ink">{k.label}</strong>: {gainText(k.kind, referee.gains?.[k.kind] ?? k.gain)}</div>
                  ))}
                  <div>Kurz trvá {training.days} dní, stojí {czk(training.price)} a rozhodčí při něm píská dál.</div>
                </div>
              )}
            </>
          ) : (
            <>
              <ChoiceGroup ariaLabel="Kurz" value={kind} onChange={setKind} columns={3}
                options={training.kinds.map((k) => ({
                  value: k.kind, label: k.label, hint: gainText(k.kind, referee.gains?.[k.kind] ?? 0), disabled: !referee.gains?.[k.kind],
                }))} />
              <p className="text-sm text-muted mt-2">
                Trvá {training.days} dní, píská při něm dál. Zaplatí ho pokladna soutěže a každý rozhodčí může na školení jednou za sezónu.
                {trust < -20 && " Protože ti nevěří, odnese si jen polovinu."}
                {trust >= 30 && " Protože ti věří, odnese si o čtvrtinu víc."}
              </p>
              <Button size="lg" className="w-full mt-3" disabled={!kind || saving} onClick={sendToCourse}>
                {saving ? "Odesílám…" : "Poslat na školení"}
              </Button>
              <p className="text-sm text-muted text-center mt-1.5">Cena {czk(training.price)}, v rozpočtu zbývá {czk(training.budget - training.spent)}</p>
            </>
          )}
        </div>

        <div>
          <SectionLabel>Tresty</SectionLabel>
          <p className="text-sm text-muted mb-2">Berou důvěru k tobě jako komisaři. Na pískání zápasů tvého klubu vliv nemají.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!!pauseReason} onClick={onPause}>Stopka na {data.pauseWeeks} kola</Button>
            <Button variant="secondary" disabled={!!u21Reason} onClick={onU21}>Přeřadit na U21</Button>
            {onBan && <Button variant="secondary" onClick={onBan}>Vyškrtnout z listiny</Button>}
          </div>
          {reasons.map((reason) => <p key={reason} className="text-sm mt-2">{reason}</p>)}
          {referee.u21 && <p className="text-sm text-muted mt-1">{u21Progress(referee.u21, data.u21)}</p>}
        </div>
      </div>
    </Modal>
  );
}
