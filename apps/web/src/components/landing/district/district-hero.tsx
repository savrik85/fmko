"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { useTeam } from "@/context/team-context";
import type { VillageClubs } from "../fields/club-badge";
import type { GeoPoint } from "../fields/field-geometry";
import { FieldMap, type LandingVillage } from "../fields/field-map";
import styles from "../fields/landing-fields.module.css";
import { VillagePanel } from "../fields/village-panel";
import own from "./district-page.module.css";

/** Kdo už klub má, jde do hry; ostatní ho zakládají v tomhle okrese. */
export function FoundClubLink({ district, full, className = "" }: { district: string; full: boolean; className?: string }) {
  const { teamId } = useTeam();
  if (teamId) return <Link href="/prehled" className={`btn btn-primary btn-lg ${className}`}>Pokračovat ve hře</Link>;
  return (
    <Link href={`/registrace?okres=${encodeURIComponent(district)}`} className={`btn btn-primary btn-lg ${className}`}>
      {full ? "Zapsat se na čekací listinu" : "Založit klub"}
    </Link>
  );
}

export function LoginLink() {
  const { teamId } = useTeam();
  return teamId ? <Link href="/prehled">Do hry</Link> : <Link href="/prihlaseni">Přihlásit se</Link>;
}

export interface DistrictHeroData {
  name: string;
  full: boolean;
  closed: boolean;
  founderFree: boolean;
  villages: Array<LandingVillage & { fact: string | null }>;
  clubs: Array<VillageClubs[number] & { villageId: string }>;
}

export function DistrictHero({ district, border, children }: { district: DistrictHeroData; border: GeoPoint[]; children: ReactNode }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const clubsByVillage = useMemo(() => {
    const map = new Map<string, VillageClubs>();
    for (const club of district.clubs) map.set(club.villageId, [...(map.get(club.villageId) ?? []), club]);
    return map;
  }, [district.clubs]);
  const selected = district.villages.find((v) => v.id === selectedId);

  return (
    <section className={`${styles.hero} ${own.hero}`}>
      <div className={styles.heroText}>
        {children}
        {!selected && <FoundClubLink district={district.name} full={district.full} className={own.heroAction} />}
      </div>
      <div className={styles.map}>
        <FieldMap label={`Mapa obcí okresu ${district.name}. Seznam obcí je níž na stránce.`} villages={district.villages} border={border} clubsByVillage={clubsByVillage} selectedId={selectedId} onSelect={setSelectedId} />
      </div>
      <div className={styles.panelSlot}>
        {selected
          ? <VillagePanel village={selected} fact={selected.fact} clubs={clubsByVillage.get(selected.id) ?? []} clubsByVillage={clubsByVillage} villages={district.villages} district={district} />
          : <p className={own.mapHint}>Kde je na mapě hřiště, tam už se hraje. Klikni na obec a uvidíš, kdo v ní je a jak daleko to má k sousedům.</p>}
      </div>
    </section>
  );
}
