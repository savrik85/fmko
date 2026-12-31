"use client";

/** Liga veteránů ve správě: založit ročník hned, posunout ho k další události, nebo ho zrušit. */

import { useCallback, useEffect, useState } from "react";
import { apiAction, apiFetch } from "@/lib/api";
import { plural } from "@/lib/plural";
import { matchesCount, untilOf, whenOf } from "@/lib/veterans";
import { Button, ErrorBox, Input, ListCard, ListRow, SectionLoading, StatusChip, useConfirm } from "@/components/ui";

type Status = "voting" | "nomination" | "playing" | "finished";

interface VeteranAdmin {
  cup: { id: string; status: Status; voting_ends_at: string; nomination_ends_at: string } | null;
  squads: number;
  led: number;
  matches: number;
  played: number;
  nextKickoff: string | null;
}

const STATUS_LABEL: Record<Status, string> = { voting: "Volí se vedoucí", nomination: "Nominace", playing: "Hraje se", finished: "Dohráno" };
const NEXT_STEP: Record<Exclude<Status, "finished">, string> = {
  voting: "Volba vedoucích hned skončí.", nomination: "Nominace se hned uzavřou a kluby dostanou otázku, koho pustí.", playing: "Další kolo se hned odehraje.",
};

function nextEvent({ cup, nextKickoff }: VeteranAdmin): string {
  if (cup?.status === "voting") return `Volba končí ${untilOf(cup.voting_ends_at)}`;
  if (cup?.status === "nomination") return `Nominace končí ${untilOf(cup.nomination_ends_at)}`;
  return nextKickoff ? `Další kolo ${whenOf(nextKickoff)}` : "Všechno odehráno";
}

export function VeteransSection() {
  const [data, setData] = useState<VeteranAdmin | null>(null);
  const [failed, setFailed] = useState(false);
  const [votingDays, setVotingDays] = useState("7");
  const [nominationDays, setNominationDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm({ sheet: true });

  const load = useCallback(async () => {
    setFailed(false);
    await apiFetch<VeteranAdmin>("/api/admin/veterans").then(setData).catch((e) => { console.error("správa Ligy veteránů:", e); setFailed(true); });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (question: { title: string; description: string; confirmLabel: string }, path: string, failure: string) => {
    if (!(await confirm(question))) return;
    setBusy(true);
    if (await apiAction(apiFetch(`/api/admin/veterans/${path}`, { method: "POST" }), failure)) await load();
    setBusy(false);
  };
  const start = () => run(
    { title: "Založit Ligu veteránů?", description: "Manažeři všech hrajících lig hned dostanou SMS o volbě vedoucího.", confirmLabel: "Založit" },
    `start?votingDays=${votingDays}&nominationDays=${nominationDays}`, "Soutěž se nepodařilo založit",
  );

  const cup = data?.cup ?? null;
  const running = cup && cup.status !== "finished" ? cup.status : null;
  return (
    <ListCard title="👴 Liga veteránů">
      {dialog}
      {failed ? (
        <div className="p-4 space-y-3">
          <ErrorBox message="Ligu veteránů se nepodařilo načíst." />
          <Button variant="secondary" size="sm" onClick={load}>Zkusit znovu</Button>
        </div>
      ) : !data ? <SectionLoading /> : (
        <>
          {cup && (
            <ListRow href="/veterani" title={nextEvent(data)}
              detail={`${data.squads} ${plural(data.squads, "výběr", "výběry", "výběrů")}, s vedoucím ${data.led}. Odehráno ${data.played} z ${matchesCount(data.matches)}.`}
              trailing={<StatusChip tone={running ? "ok" : "neutral"}>{STATUS_LABEL[cup.status]}</StatusChip>} />
          )}
          {running ? (
            <div className="p-4 flex flex-wrap gap-3">
              <Button variant="secondary" disabled={busy}
                onClick={() => run({ title: "Posunout na další krok?", description: NEXT_STEP[running], confirmLabel: "Posunout" }, "step", "Posunout se nepodařilo")}>
                Posunout na další krok
              </Button>
              <Button variant="danger" disabled={busy}
                onClick={() => run({ title: "Zrušit ročník?", description: "Zápasy se už nedohrají. Co se odehrálo a vyplatilo, zůstane.", confirmLabel: "Zrušit ročník" }, "cancel", "Zrušit se nepodařilo")}>
                Zrušit ročník
              </Button>
            </div>
          ) : (
            <div className="p-4 flex flex-wrap items-end gap-3">
              <div className="w-32"><Input type="number" min={1} max={14} label="Dní na volbu" value={votingDays} onChange={(e) => setVotingDays(e.target.value)} /></div>
              <div className="w-32"><Input type="number" min={1} max={14} label="Dní na nominaci" value={nominationDays} onChange={(e) => setNominationDays(e.target.value)} /></div>
              <Button variant="secondary" disabled={busy || !votingDays || !nominationDays} onClick={start}>Založit</Button>
            </div>
          )}
        </>
      )}
    </ListCard>
  );
}
