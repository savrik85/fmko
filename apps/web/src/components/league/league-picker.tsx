"use client";

/**
 * Výběr ligy: řádek s právě zobrazenou ligou, klepnutím se otevře seznam všech lig po okresech.
 * Stejný díl používá Liga, U21 i Zpravodaj.
 */

import { useState } from "react";
import { ListCard, ListRow, RowGroup, RowIcon, Sheet, StatusChip } from "@/components/ui";
import { groupByDistrict, leagueIdFor, leagueTitle, type LeagueOption, type LeagueSquad } from "@/lib/league-options";

export function LeaguePicker({ leagues, squad = "senior", current, ownLeagueId, ownDistrict, onSelect, wholeDistrict }: {
  leagues: LeagueOption[];
  squad?: LeagueSquad;
  current: LeagueOption | null;
  /** Id ligy, kde hraje vlastní klub (u `squad="u21"` liga jeho U21). */
  ownLeagueId: string | null;
  ownDistrict: string | null;
  onSelect: (league: LeagueOption) => void;
  /** Volba „Celý okres“ nad ligami vlastního okresu (Zpravodaj). */
  wholeDistrict?: { selected: boolean; onSelect: () => void };
}) {
  const [open, setOpen] = useState(false);
  const isOwn = (l: LeagueOption) => leagueIdFor(l, squad) === ownLeagueId;
  const showsDistrict = wholeDistrict?.selected === true;
  const heading = squad === "u21" ? "Vyber ligu U21" : "Vyber ligu";

  if (leagues.length === 0) return null;
  const title = showsDistrict ? "Celý okres" : current ? leagueTitle({ league: current, squad }) : heading;
  const meta = showsDistrict ? `Okres ${ownDistrict}, všechny ligy`
    : current ? `Okres ${current.district}${isOwn(current) ? ", moje liga" : ""}` : undefined;

  const choose = (select: () => void) => { setOpen(false); select(); };

  return (
    <>
      <ListCard>
        <ListRow onClick={() => setOpen(true)} leading={<RowIcon>🏆</RowIcon>} title={title} meta={meta}
          trailing={<span className="text-meta font-bold text-pitch-600">Změnit</span>} />
      </ListCard>
      <Sheet open={open} onClose={() => setOpen(false)} title={heading}>
        <h3 className="px-4 pt-3 sm:pt-5 pb-3 font-heading font-bold text-lg text-ink">{heading}</h3>
        <div className="border-t border-line-soft" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom, 0px))" }}>
          {groupByDistrict(leagues, squad, ownDistrict).map((group) => (
            <div key={group.district} role="group" aria-label={`Okres ${group.district}`}>
              <RowGroup label={group.district} aside={group.district === ownDistrict ? "můj okres" : undefined} />
              {wholeDistrict && group.district === ownDistrict && group.leagues.length > 1 && (
                <ListRow onClick={() => choose(wholeDistrict.onSelect)} chevron={false} title="Celý okres"
                  meta="Všechny ligy dohromady" tone={showsDistrict ? "new" : undefined}
                  trailing={showsDistrict ? <StatusChip tone="ok">zobrazeno</StatusChip> : undefined} />
              )}
              {group.leagues.map((l) => {
                const selected = !showsDistrict && l.id === current?.id;
                return (
                  <ListRow key={l.id} onClick={() => choose(() => onSelect(l))} chevron={false}
                    title={leagueTitle({ league: l, squad })} tone={selected ? "new" : undefined}
                    trailing={<>
                      {isOwn(l) && <StatusChip>moje liga</StatusChip>}
                      {selected && <StatusChip tone="ok">zobrazeno</StatusChip>}
                    </>} />
                );
              })}
            </div>
          ))}
        </div>
      </Sheet>
    </>
  );
}
