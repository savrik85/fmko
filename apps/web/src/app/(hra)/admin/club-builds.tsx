"use client";

/**
 * Stavby klubu u hlášení od hráče: správce vrátí omylem koupenou stavbu i po 48 hodinách
 * a po domácím zápase. Úroveň jde zpátky dolů a klubu se připíše celá zaplacená částka.
 */

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { formatKc } from "@/lib/format";
import { buildTitle, type StadiumBuild } from "@/lib/stadium-builds";
import { Button, ErrorBox, ListEmpty, ListRow, SectionLoading, useConfirm } from "@/components/ui";

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Prague" });
}

export function ClubBuilds({ teamId, teamName }: { teamId: string; teamName: string }) {
  const [builds, setBuilds] = useState<StadiumBuild[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm({ sheet: true });

  const load = async () => {
    try {
      const res = await apiFetch<{ builds: StadiumBuild[] }>(`/api/admin/teams/${teamId}/stadium/builds`);
      setBuilds(res.builds);
    } catch (e) {
      console.error("stavby klubu:", e);
      setError("Stavby klubu se nepodařilo načíst.");
      setBuilds([]);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- načítá se jen při otevření a změně klubu
  useEffect(() => { void load(); }, [teamId]);

  const revert = async (build: StadiumBuild) => {
    const ok = await confirm({
      title: `Vrátit stavbu: ${buildTitle(build)}?`,
      description: `${teamName}: úroveň se vrátí na ${build.fromLevel ?? 0} a zaplacená částka se připíše klubu zpátky do pokladny.`,
      details: [{ label: "Klub dostane zpět", value: `+${formatKc(build.cost)}`, color: "text-pitch-600" }],
      confirmLabel: "Vrátit stavbu",
      variant: "danger",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await apiFetch<{ refund: number; label: string }>(`/api/admin/teams/${teamId}/stadium/builds/${build.id}/revert`, { method: "POST" });
      setDone(`Vráceno: ${res.label}. Klub dostal zpátky ${formatKc(res.refund)}.`);
      await load();
    } catch (e) {
      console.error("vrácení stavby klubu:", e);
      setError(e instanceof Error ? e.message : "Stavbu se nepodařilo vrátit.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-2">
      {dialog}
      {error && <ErrorBox message={error} />}
      {done && <p className="text-sm text-pitch-600" role="status">{done}</p>}
      {builds === null ? <SectionLoading /> : (
        <div className="rounded-control border border-line overflow-hidden">
          {builds.length === 0 && !error && <ListEmpty icon="🏗️">Klub zatím na stadionu nic nepostavil.</ListEmpty>}
          {builds.map((b) => (
            <ListRow key={b.id}
              title={<span className={b.revertedAt ? "line-through text-muted" : ""}>{buildTitle(b)}</span>}
              meta={`${formatTime(b.builtAt)} · ${formatKc(b.cost)}${b.revertedAt ? ` · vráceno ${formatTime(b.revertedAt)}` : ""}`}
              detail={b.undo && !b.undo.available ? `Vrátit nejde: ${b.undo.blockedReason}` : undefined}
              trailing={b.undo?.available
                ? <Button variant="danger" size="sm" disabled={busy} onClick={() => revert(b)}>Vrátit</Button>
                : undefined} />
          ))}
        </div>
      )}
    </div>
  );
}
