"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { AutoGrowTextarea, Button, ErrorBox, SectionLabel, SectionLoading, StatusChip, useConfirm } from "@/components/ui";

interface PasswordReset {
  id: string;
  email: string;
  team_name: string | null;
  status: "requested" | "sent";
  asked_at: string;
  expires_at: string | null;
}

const formatTime = (iso: string) => new Date(iso).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Prague" });

/** Žádosti o nové heslo. Hra e-maily neposílá: správce vyrobí odkaz a pošle ho hráči ze své schránky. */
export function PasswordResets() {
  const [resets, setResets] = useState<PasswordReset[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [letter, setLetter] = useState<{ id: string; text: string } | null>(null);
  const { confirm, dialog } = useConfirm({ sheet: true });

  const load = useCallback(async () => {
    try {
      setResets(await apiFetch<PasswordReset[]>("/api/admin/password-resets"));
      setError("");
    } catch (e) {
      console.error("žádosti o nové heslo:", e);
      setError("Žádosti o nové heslo se nepodařilo načíst.");
      setResets([]);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function createLink(reset: PasswordReset) {
    setBusy(reset.id);
    setError("");
    try {
      const { token, expiresAt } = await apiFetch<{ token: string; expiresAt: string }>(`/api/admin/password-resets/${reset.id}/link`, { method: "POST" });
      setLetter({
        id: reset.id,
        text: `Ahoj,\n\ntady si nastavíš nové heslo do Pralesa:\n${window.location.origin}/zapomenute-heslo/nove#token=${token}\n\nOdkaz platí do ${formatTime(expiresAt)} a jde použít jednou. Jestli o nové heslo nestojíš, e-mail smaž, nic se nemění.\n\nPrales`,
      });
      await load();
    } catch (e) {
      console.error("odkaz na nové heslo:", e);
      setError((e as Error).message);
    }
    setBusy(null);
  }

  async function dismiss(reset: PasswordReset) {
    const ok = await confirm({
      title: "Zahodit žádost?", description: `Hráč s e-mailem ${reset.email} nové heslo nedostane a poslaný odkaz přestane platit.`,
      confirmLabel: "Zahodit", variant: "danger",
    });
    if (!ok) return;
    setBusy(reset.id);
    try {
      await apiFetch(`/api/admin/password-resets/${reset.id}/dismiss`, { method: "POST" });
      await load();
    } catch (e) {
      console.error("zahození žádosti o heslo:", e);
      setError((e as Error).message);
    }
    setBusy(null);
  }

  return (
    <div className="card p-4 ph-no-capture">
      <SectionLabel>🔑 Zapomenutá hesla {resets?.length ? `(${resets.length})` : ""}</SectionLabel>
      <ErrorBox message={error} />
      {resets === null ? <SectionLoading /> : resets.length === 0 ? !error && <p className="text-sm text-muted">Nikdo o nové heslo nežádá.</p> : (
        <ul className="space-y-3">
          {resets.map((reset) => {
            const expired = reset.status === "sent" && reset.expires_at !== null && Date.parse(reset.expires_at) < Date.now();
            return (
              <li key={reset.id} className="rounded-card border border-line p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="break-all">{reset.email}</b>
                  <StatusChip tone={reset.status === "sent" && !expired ? "ok" : "warn"}>
                    {expired ? "odkaz vypršel" : reset.status === "sent" ? "odkaz vyrobený" : "čeká na odkaz"}
                  </StatusChip>
                </div>
                <p className="text-sm text-muted">{reset.team_name ?? "bez klubu"} · požádáno {formatTime(reset.asked_at)}</p>
                {letter?.id === reset.id && (
                  <div className="space-y-2">
                    <p className="text-sm">Zkopíruj a pošli jen na {reset.email}. Odkaz se už znovu neukáže.</p>
                    <AutoGrowTextarea className="input w-full text-sm" maxRows={16} value={letter.text} readOnly aria-label="Text e-mailu s odkazem" onFocus={(e) => e.target.select()} />
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy !== null} onClick={() => createLink(reset)}>{reset.status === "sent" ? "Vyrobit nový odkaz" : "Vyrobit odkaz"}</Button>
                  <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => dismiss(reset)}>Zahodit</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {dialog}
    </div>
  );
}
