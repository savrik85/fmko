import { Fragment } from "react";
import { EntityLink } from "@/components/ui";

/** Jména hráčů ve větě, každé s odkazem na profil: „Karel Vávra, Jan Novák a Petr Mlynář“. */
export function PlayerLinks({ players }: { players: ReadonlyArray<{ id: string; name: string }> }) {
  return players.map((p, i) => (
    <Fragment key={p.id}>
      {i > 0 && (i === players.length - 1 ? " a " : ", ")}
      <EntityLink type="player" id={p.id}>{p.name}</EntityLink>
    </Fragment>
  ));
}
