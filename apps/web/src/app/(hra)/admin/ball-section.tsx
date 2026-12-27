"use client";

/** Okresní ples ve správě: vypínač, plánovaný termín, ruční ohlášení a kdo jak odpověděl. */

import { useCallback, useEffect, useState } from "react";
import { apiAction, apiFetch } from "@/lib/api";
import { pocet } from "@/lib/referee-info";
import { Button, ErrorBox, Input, ListCard, ListRow, SectionLoading, StatusChip, Switch, useConfirm } from "@/components/ui";

interface AdminBall {
  id: string;
  place: string;
  day: string;
  status: "announced" | "resolving" | "done" | "failed";
  closed: number;
  invited: number;
  withPlayers: number;
  alone: number;
  skipped: number;
}

interface BallAdmin {
  enabled: boolean;
  plannedDay: string | null;
  balls: AdminBall[];
}

const JSON_HEADERS = { "Content-Type": "application/json" };

function formatDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
}

function ballStatus(ball: AdminBall): string {
  if (ball.status === "announced") return "Čeká na odpovědi";
  if (ball.status === "resolving") return "Vyhodnocuje se";
  return ball.closed ? "Uzavřený" : "Volí se král";
}

export function BallSection() {
  const [data, setData] = useState<BallAdmin | null>(null);
  const [failed, setFailed] = useState(false);
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm({ sheet: true });

  const load = useCallback(async () => {
    setFailed(false);
    await apiFetch<BallAdmin>("/api/admin/ball")
      .then((d) => { setData(d); setDay((current) => current || (d.plannedDay ?? "")); })
      .catch((e) => { console.error("správa plesu:", e); setFailed(true); });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (request: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    if (await apiAction(request(), failure)) await load();
    setBusy(false);
  };
  const toggle = (enabled: boolean) => run(() => apiFetch("/api/admin/ball", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ enabled }) }), "Vypínač se nepodařilo uložit");
  const announce = async () => {
    const ok = await confirm({
      title: "Ohlásit ples?", description: `Pozvánky přijdou hned do Telefonu trenérům z okresů, kde se ples koná. Ples bude ${formatDay(day)}.`, confirmLabel: "Ohlásit",
    });
    if (ok) await run(() => apiFetch("/api/admin/ball/announce", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ day }) }), "Ples se nepodařilo ohlásit");
  };

  return (
    <ListCard title="💃 Okresní ples">
      {dialog}
      {failed ? (
        <div className="p-4 space-y-3">
          <ErrorBox message="Ples se nepodařilo načíst." />
          <Button variant="secondary" size="sm" onClick={load}>Zkusit znovu</Button>
        </div>
      ) : !data ? <SectionLoading /> : (
        <>
          <ListRow title="Ohlásí se sám"
            detail={data.balls.length ? "Letošní už ohlášený je, vypínač platí až pro příští."
              : data.plannedDay ? `Letos vychází na ${formatDay(data.plannedDay)}, pozvánky odejdou týden předem.` : "V téhle sezóně už na něj není volný pátek."}
            trailing={<Switch checked={data.enabled} onChange={toggle} disabled={busy} label="Ples se ohlásí sám" />} />
          {data.balls.map((ball) => (
            <ListRow key={ball.id} title={ball.place} meta={formatDay(ball.day)}
              detail={`Pozváno ${pocet(ball.invited, "klub", "kluby", "klubů")}: s klukama ${ball.withPlayers}, sám ${ball.alone}, nejde ${ball.skipped}, bez odpovědi ${ball.invited - ball.withPlayers - ball.alone - ball.skipped}`}
              trailing={<StatusChip>{ballStatus(ball)}</StatusChip>} />
          ))}
          {!data.balls.length && (
            <div className="p-4 flex items-end gap-3">
              <div className="flex-1"><Input type="date" label="Ohlásit hned na pátek" value={day} onChange={(e) => setDay(e.target.value)} /></div>
              <Button variant="secondary" disabled={!day || busy} onClick={announce}>Ohlásit</Button>
            </div>
          )}
        </>
      )}
    </ListCard>
  );
}
