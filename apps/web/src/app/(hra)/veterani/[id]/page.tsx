"use client";

/** Jeden výběr Ligy veteránů: kdo za něj hraje, jak si vede a jeho zápasy. */

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { plural } from "@/lib/plural";
import { VETERAN_COLOR, whenOf, type SquadDetail } from "@/lib/veterans";
import { ErrorBox, ListCard, ListEmpty, ListRow, PageHeader, PageLoading, RowValue } from "@/components/ui";
import { BesideEleven, SquadCard } from "../my-squad";
import { MatchBlock, SquadCrest } from "../parts";

export default function VeteranSquadPage() {
  const { id } = useParams<{ id: string }>();
  const { teamId } = useTeam();
  const [squad, setSquad] = useState<SquadDetail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSquad(null);
    setFailed(false);
    apiFetch<SquadDetail>(`/api/veteran-squads/${id}`).then(setSquad).catch((e) => { console.error("načtení výběru veteránů:", e); setFailed(true); });
  }, [id]);

  if (failed) return <><PageHeader compact name="Liga veteránů" color={VETERAN_COLOR}>{null}</PageHeader><div className="page-container"><ErrorBox message="Výběr se nepodařilo načíst. Zkus stránku otevřít znovu." /></div></>;
  if (!squad) return <PageLoading />;
  const { row } = squad;
  const info = (
    <ListCard>
      <ListRow href={`/liga?liga=${squad.leagueId}`} leading={<SquadCrest squad={squad} size={36} />} title={squad.league} meta="Liga, za kterou výběr hraje" />
      {row.played > 0 && <ListRow href="/veterani?tab=skupiny" title={`${row.place}. místo${squad.grouped ? ` ve skupině ${squad.group}` : ""}`} meta={`skóre ${row.gf}:${row.ga}`}
        trailing={<RowValue sub={plural(row.points, "bod", "body", "bodů")}>{row.points}</RowValue>} />}
    </ListCard>
  );
  return (
    <>
      <PageHeader compact name={squad.name} color={VETERAN_COLOR}>{null}</PageHeader>
      <div className="page-container space-y-5">
        <BesideEleven eleven={squad.eleven} top={info}
          bottom={<MatchBlock title="Zápasy" matches={squad.matches} mySquadId={squad.squadId} grouped={squad.grouped} showDay />} />
        {squad.players.length > 0 || squad.finished
          ? <SquadCard players={squad.players} teamId={teamId} finished={squad.finished} />
          : <ListCard title="Kdo jede"><ListEmpty icon="👴">Nominace vyjde {whenOf(squad.nominationEndsAt)}.</ListEmpty></ListCard>}
      </div>
    </>
  );
}
