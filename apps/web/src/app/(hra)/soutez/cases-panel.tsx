"use client";

/**
 * Stůl funkcionáře: případy, o kterých rozhoduje jeden člověk místo hlasování, a pod nimi, jak to dopadlo.
 * Stejný díl pro všechny odbory. Kdo smí rozhodnout, určuje server (`canDecide`).
 */

import { useState } from "react";
import { PlayerLinks } from "@/components/players/player-links";
import { Button, EntityLink, ErrorBox, ListCard, ListEmpty, ListRow, ShowMore, StatusChip } from "@/components/ui";
import { untilDay } from "@/lib/weekday-text";
import { CaseDecision, CaseSubject } from "./case-decision";
import type { CasesData, DecidedCase, OpenCase } from "./types";
import { StatusPill, formatDate } from "./ui";

/** Po kolika se rozhodnuté případy vypisují. */
const DECIDED_STEP = 5;

export function CasesPanel({ data, failed, roleLabel, leads, teamId, gameDate, onChanged }: {
  data: CasesData | null; failed: boolean;
  /** Vedoucí odboru v 1. pádě s malým písmenem: „ředitel U21“. */
  roleLabel: string;
  /** Odbor vede klub, který se dívá: prázdný stůl mu řekne, že na něj nic nečeká. */
  leads: boolean;
  teamId: string | null; gameDate: string | null; onChanged: () => void;
}) {
  const [deciding, setDeciding] = useState<OpenCase | null>(null);
  const [shown, setShown] = useState(DECIDED_STEP);

  if (failed) return <ErrorBox message="Případy se nepodařilo načíst. Obnov stránku." />;
  if (!data) return null;

  return (
    <>
      {(data.open.length > 0 || leads) && (
        <ListCard title="Na stole" count={data.open.length || null}>
          {data.open.length === 0 && <ListEmpty icon="🗂️">Teď tu nic není. Až bude o čem rozhodnout, přijde ti upozornění.</ListEmpty>}
          {data.open.map((c) => (
            <ListRow key={c.id} title={<EntityLink type="team" id={c.team.id}>{c.team.name}</EntityLink>}
              detail={<>
                {/* Štítek pod názvem jako u návrhů: vpravo by na telefonu ubral šířku celému řádku. */}
                <span className="block mt-1 mb-2">
                  <StatusChip tone="warn">{c.canDecide ? "Rozhodni" : "Rozhodne se"} {untilDay(c.decideBy, gameDate)}</StatusChip>
                </span>
                <CaseSubject c={c} />
                {c.canDecide
                  ? <Button className="mt-3" onClick={() => setDeciding(c)}>Rozhodnout</Button>
                  : <span className="block mt-2 text-muted">Když se nikdo nevyjádří, žádost platí.</span>}
              </>} />
          ))}
        </ListCard>
      )}

      {data.decided.length > 0 && (
        <ListCard title="Rozhodnuto">
          {data.decided.slice(0, shown).map((c) => <DecidedRow key={c.id} c={c} roleLabel={roleLabel} />)}
          <ShowMore shown={shown} total={data.decided.length} step={DECIDED_STEP} onMore={() => setShown((n) => n + DECIDED_STEP)} />
        </ListCard>
      )}

      {deciding && teamId && (
        <CaseDecision c={deciding} teamId={teamId} gameDate={gameDate}
          onClose={() => setDeciding(null)} onSaved={() => { setDeciding(null); onChanged(); }} />
      )}
    </>
  );
}

function DecidedRow({ c, roleLabel }: { c: DecidedCase; roleLabel: string }) {
  const { decidedBy, details } = c;
  return (
    <ListRow title={<EntityLink type="team" id={c.team.id}>{c.team.name}</EntityLink>}
      detail={<>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
          <StatusPill status={c.status} />
          <span className="text-muted">{formatDate(c.decidedGameDate)}</span>
        </span>
        {c.status === "granted" && (
          <span className="block mt-1.5">Do {details.untilWeek}. kola smí za U21 hrát <PlayerLinks players={details.players} />.</span>
        )}
        {c.status === "rejected" && (
          <span className="block mt-1.5">Žádost o hráče: <PlayerLinks players={details.players} />.</span>
        )}
        {c.reason && <span className="block mt-1 break-words">{c.status === "closed" ? c.reason : `Důvod: ${c.reason}`}</span>}
        {c.status !== "closed" && (
          <span className="block mt-1 text-muted">
            {decidedBy ? (
              <>
                Rozhodl {c.asPresident ? "prezident soutěže" : roleLabel}{decidedBy.managerName && ` ${decidedBy.managerName}`},{" "}
                <EntityLink type="team" id={decidedBy.teamId}>{decidedBy.teamName}</EntityLink>
              </>
            ) : "Nikdo se nevyjádřil, takže žádost platí."}
          </span>
        )}
      </>} />
  );
}
