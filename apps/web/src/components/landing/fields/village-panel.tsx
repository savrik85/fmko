import Link from "next/link";
import { ClubBadge, type VillageClubs } from "./club-badge";
import { distanceKm } from "./field-geometry";
import type { LandingVillage } from "./field-map";
import styles from "./landing-fields.module.css";
import { VillageSign } from "./village-sign";

/** Obec vybraná na mapě: kdo v ní hraje, kdo je nejblíž a založení klubu. */
export function VillagePanel({ village, fact, clubs, clubsByVillage, villages, district }: {
  village: LandingVillage;
  fact: string | null;
  clubs: VillageClubs;
  clubsByVillage: Map<string, VillageClubs>;
  villages: LandingVillage[];
  district: { founderFree: boolean; full: boolean; closed: boolean } | undefined;
}) {
  const locked = village.registration_locked === 1;
  const invitation = locked ? "Další se sem nevejde, vyber si obec vedle."
    : district?.closed ? "Okres je zatím zavřený, na vlastní si počkáš, až ho otevřeme."
    : district?.full ? "Okres je teď plný, na vlastní si počkáš, až se uvolní místo."
    : "Můžeš si založit vlastní a hned máte derby.";
  const rivals = villages
    .filter((v) => v.id !== village.id && clubsByVillage.has(v.id))
    .map((v) => ({ club: clubsByVillage.get(v.id)![0], km: Math.max(1, Math.round(distanceKm(village, v))) }))
    .sort((a, b) => a.km - b.km).slice(0, 3);
  const register = `/registrace?okres=${encodeURIComponent(village.district)}&obec=${encodeURIComponent(village.name)}`;

  return (
    <div className={styles.panel} aria-live="polite">
      <h2 className={styles.panelSign}><VillageSign name={village.name} large /></h2>
      <div className={styles.panelText}>
        {clubs.length === 0 ? (
          <p><strong>Tady zatím nikdo nehraje.</strong> {district?.closed
            ? "Okres je zatím zavřený. Zapiš se a dáme ti vědět, až ho otevřeme."
            : `${village.population.toLocaleString("cs-CZ")} obyvatel čeká na svůj klub.`}</p>
        ) : (
          <>
            <p><strong>{clubs.length === 1 ? "Tady už jeden klub je." : "Tady už se hraje."}</strong> {invitation}</p>
            <ul className={styles.clubList}>{clubs.slice(0, 4).map((c) => (
              <li key={c.id}><ClubBadge club={c} />{c.isAi ? c.name : <Link href={`/klub/${c.id}`} target="_blank">{c.name}</Link>}</li>
            ))}{clubs.length > 4 && <li>a další {clubs.length - 4}</li>}</ul>
          </>
        )}
        {fact && <p>{fact}</p>}
        {rivals.length > 0 ? (
          <div className={styles.rivals}>
            <p>Nejbližší soupeři</p>
            <ul>{rivals.map((r) => <li key={r.club.id}><span>{r.club.name}</span><span>{r.km} km</span></li>)}</ul>
          </div>
        ) : district?.founderFree && (
          <p>V okrese {village.district} zatím nehraje nikdo. Kdo založí klub první, povede ligu na první období jako předseda.</p>
        )}
        {!locked && (
          <Link href={register} className={`btn btn-primary btn-lg ${styles.panelAction}`}>
            {district?.full ? "Zapsat se na čekací listinu" : `Založit klub v obci ${village.name}`}
          </Link>
        )}
      </div>
    </div>
  );
}
