"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { REGISTRATION_DISTRICTS, type RegistrationDistrict } from "@okresni-masina/shared";
import { Button } from "@/components/ui/button";
import { ChoiceGroup } from "@/components/ui/choice";
import { ErrorBox } from "@/components/ui/error-box";
import { Input } from "@/components/ui/input";
import type { MapVillage } from "@/components/map/DistrictMap";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { DISTRICT_CENTERS } from "./district-centers";
import { distanceKm } from "./field-geometry";
import { clubBadgeMarkup, FieldMap, VillageSign, type LandingVillage, type VillageClubs } from "./field-map";
import { landingQuestions, type LandingData, type LandingDistrict } from "./landing-content";
import styles from "./landing-fields.module.css";

/** Obce, které se ukážou jako první: jsou volné a mají o sobě co říct. */
const FIRST_VILLAGE: Record<string, string> = { Prachatice: "Kubova Huť" };
/** Suché věty o založení, poloze a počtu obyvatel na úvod nepatří. */
const DULL_FACT = /obyvatel|zmínk|zmiňuj|zmíněn|(^|\s)leží\s|katastr|samostatn|patřil|místní část/i;

/** Události, které se ve hře staly. Lidé v nich jsou vymyšlení hráči, ne manažeři. */
const STORIES = [
  { title: "Tomáš Mikeš přestoupil ze Čkyně do Čkyně. Za 350 000 Kč.", detail: "V obci jsou čtyři kluby, tak to neměl daleko. Podle Zpravodaje rozhodlo lepší číslo na dresu.", href: "/klub/fk-kmp-ckyne", link: "Web FK STS Čkyně" },
  { title: "Petr Holub se ženil. Trenér na svatbě zakázal pivo.", detail: "Druhý den byl mistrák, tak se v Katovicích připíjelo sodovkou.", href: "/klub/fk-em-polar-katovice", link: "Web FK EM Polar Katovice" },
  { title: "Do Výškovic přestoupil bývalý ligista. Žije tam 60 lidí.", detail: "Petr Horňák se ve čtyřiceti přistěhoval do okresu a hledal, kde by si zakopal.", href: "/klub/fk-fezko-vyskovice/hrac/c98c0737-4ac9-45cd-8618-2aa9e6621f46", link: "Karta Petra Horňáka" },
  { title: "Ve Volarech odpálili pyro hned po gólu.", detail: "Krásné to bylo, levné ne. Pokuta 6 600 Kč šla za klubem.", href: "/klub/fk-madeta-volary", link: "Web FK Madeta Volary" },
];

function plain(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function managersLabel(d: LandingDistrict): string {
  if (d.full) return "plno";
  if (d.managers === 0) return "zatím volný";
  return `${d.managers} ${d.managers === 1 ? "manažer" : d.managers < 5 ? "manažeři" : "manažerů"}`;
}

/** Datum podle Prahy, ať server i prohlížeč napíšou totéž. */
function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric" });
}

function sortedByManagers(data: LandingData): LandingData {
  return { ...data, districts: [...data.districts].sort((a, b) => b.managers - a.managers) };
}

function factOf(village: LandingVillage): string | null {
  if (!village.flavor_facts) return null;
  try {
    const facts = JSON.parse(village.flavor_facts) as string[];
    const fact = facts.find((f) => !DULL_FACT.test(f) && f.length <= 150);
    return fact ? fact.replace(/\.?$/, ".") : null;
  } catch (e) {
    console.warn("Zajímavosti obce nejdou přečíst:", village.name, e);
    return null;
  }
}

function ClubLink({ id, name }: { id?: string; name: string }) {
  return id ? <Link href={`/klub/${id}`} target="_blank">{name}</Link> : <>{name}</>;
}

interface SearchItem { id: string; name: string; note: string; weight: number; village?: LandingVillage }

/** Hledá obce v otevřených okresech i okresy, které se teprve dají otevřít. */
function PlaceSearch({ items, onPick, onNotFound }: { items: SearchItem[]; onPick: (item: SearchItem) => void; onNotFound: () => void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const query = plain(text.trim());
  const found = useMemo(() => {
    if (query.length < 2) return [];
    return items
      .map((item) => ({ item, at: plain(item.name).indexOf(query) }))
      .filter((m) => m.at >= 0)
      .sort((a, b) => a.at - b.at || b.item.weight - a.item.weight)
      .slice(0, 6).map((m) => m.item);
  }, [items, query]);
  const shown = open && query.length >= 2;

  const close = () => { setText(""); setOpen(false); setActive(0); };
  const pick = (item: SearchItem) => { onPick(item); close(); };

  return (
    <div className={styles.search} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <Input
        type="search" value={text} placeholder="Napiš svou obec nebo okres" aria-label="Najdi svou obec nebo okres" autoComplete="off"
        role="combobox" aria-expanded={shown} aria-controls="place-results"
        aria-activedescendant={shown && found[active] ? `place-${active}` : undefined}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (found.length === 0) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % found.length); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i + found.length - 1) % found.length); }
          if (e.key === "Enter") { e.preventDefault(); pick(found[active]); }
        }}
      />
      {shown && (
        <div className={styles.searchResults} onPointerDown={(e) => e.preventDefault()}>
          <ul id="place-results" role="listbox" aria-label="Nalezené obce a okresy">
            {found.map((item, i) => (
              <li key={item.id} id={`place-${i}`} role="option" aria-selected={i === active} data-active={i === active} onClick={() => pick(item)}>
                <strong>{item.name}</strong><span>{item.note}</span>
              </li>
            ))}
          </ul>
          {found.length === 0 && (
            <div className={styles.notFound}>
              <p>Tahle obec ve hře zatím není. Otevři pro ni její okres.</p>
              <Button size="sm" onClick={() => { onNotFound(); close(); }}>Vybrat okres</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NewDistrictPanel({ name, status, remaining }: { name: string | null; status: RegistrationDistrict["status"] | undefined; remaining: number }) {
  const preparing = status === "preparing";
  return (
    <div className={styles.panel} aria-live="polite">
      <h2 className={styles.panelSign}><VillageSign name={name ?? "Tvůj okres"} large /></h2>
      <div className={styles.panelText}>
        {!name ? (
          <>
            <p><strong>Klikni na mapě na svůj okres.</strong> Kde je hřiště, ten už je otevřený.</p>
            <p>Zbylých {remaining} okresů čeká na svůj první klub. Který z nich se otevře, je na tobě.</p>
          </>
        ) : (
          <>
            <p><strong>{preparing ? "Tenhle okres se právě připravuje." : "Tady se zatím nehraje. Můžeš to změnit."}</strong></p>
            <p>{preparing
              ? "Zakladatele už má. Přidej se k němu a ozveme se ti, jakmile bude hotovo."
              : "Pošli nám jméno a e-mail. Do 24 hodin připravíme skutečné obce, místní příjmení a firmy z okolí a pošleme ti odkaz do hry."}</p>
            {!preparing && <p>Kdo okres otevře, vede jeho ligu na první období jako předseda.</p>}
            <Link href={`/registrace?okres=${encodeURIComponent(name)}`} className={`btn btn-primary btn-lg ${styles.panelAction}`}>
              {preparing ? `Přidat se k okresu ${name}` : `Otevřít okres ${name}`}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

function VillagePanel({ village, clubs, clubsByVillage, villages, district }: {
  village: LandingVillage;
  clubs: VillageClubs;
  clubsByVillage: Map<string, VillageClubs>;
  villages: LandingVillage[];
  district: LandingDistrict | undefined;
}) {
  const locked = village.registration_locked === 1;
  const fact = factOf(village);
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
          <p><strong>Tady zatím nikdo nehraje.</strong> {village.population.toLocaleString("cs-CZ")} obyvatel čeká na svůj klub.</p>
        ) : (
          <>
            <p><strong>{clubs.length === 1 ? "Tady už jeden klub je." : "Tady už se hraje."}</strong> {locked ? "Další se sem nevejde, vyber si obec vedle." : "Můžeš si založit vlastní a hned máte derby."}</p>
            <ul className={styles.clubList}>{clubs.slice(0, 4).map((c) => (
              <li key={c.id}><svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" dangerouslySetInnerHTML={{ __html: clubBadgeMarkup(c, 26) }} />{c.name}</li>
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

export function LandingFields({ seed, redirectPlayers }: { seed: LandingData | null; redirectPlayers: boolean }) {
  const { teamId, isLoading } = useTeam();
  const router = useRouter();
  // Kdo už klub má, jde z úvodu rovnou do hry.
  useEffect(() => { if (redirectPlayers && !isLoading && teamId) router.replace("/prehled"); }, [redirectPlayers, teamId, isLoading, router]);
  const [data, setData] = useState<LandingData | null>(() => seed && sortedByManagers(seed));
  const [villages, setVillages] = useState<LandingVillage[]>([]);
  const [clubs, setClubs] = useState<Record<string, Map<string, VillageClubs>>>({});
  const [districtName, setDistrictName] = useState("Prachatice");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Mapa republiky: výběr okresu, který se teprve otevře.
  const [republic, setRepublic] = useState(false);
  const [newDistrict, setNewDistrict] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<RegistrationDistrict[] | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([apiFetch<LandingData>("/api/public/landing"), apiFetch<LandingVillage[]>("/api/villages")])
      .then(([landing, all]) => {
        const names = new Set(landing.districts.map((d) => d.name));
        setData(sortedByManagers(landing));
        setVillages(all.filter((v) => names.has(v.district)));
      })
      .catch((e) => { console.error("Mapa okresů se nenačetla:", e); setFailed(true); });
  }, []);
  useEffect(load, [load]);

  const clubsLoaded = districtName in clubs;
  useEffect(() => {
    if (clubsLoaded) return;
    apiFetch<{ villages: MapVillage[] }>(`/api/villages/district/${encodeURIComponent(districtName)}/map`)
      .then((r) => setClubs((prev) => ({ ...prev, [districtName]: new Map(r.villages.filter((v) => v.clubs.length > 0).map((v) => [v.id, v.clubs])) })))
      .catch((e) => console.warn("Kluby okresu se do mapy nenačetly:", districtName, e));
  }, [districtName, clubsLoaded]);

  const districtVillages = useMemo(() => villages.filter((v) => v.district === districtName), [villages, districtName]);
  const clubsByVillage = useMemo(() => clubs[districtName] ?? new Map<string, VillageClubs>(), [clubs, districtName]);

  // Než si návštěvník vybere, ukáže se jedna volná obec, ať je vidět, co kliknutí udělá.
  const selected = useMemo(() => {
    const picked = districtVillages.find((v) => v.id === selectedId);
    if (picked) return picked;
    const free = districtVillages.filter((v) => !clubsByVillage.has(v.id) && v.registration_locked !== 1);
    return free.find((v) => v.name === FIRST_VILLAGE[districtName]) ?? [...free].sort((a, b) => b.population - a.population)[Math.floor(free.length / 3)] ?? districtVillages[0] ?? null;
  }, [districtVillages, selectedId, clubsByVillage, districtName]);

  useEffect(() => {
    if (!republic || statuses) return;
    apiFetch<RegistrationDistrict[]>("/api/registration/districts").then(setStatuses)
      .catch((e) => console.warn("Stav okresů se nenačetl:", e));
  }, [republic, statuses]);

  const openNames = useMemo(() => new Set(data?.districts.map((d) => d.name)), [data]);
  const republicFields = useMemo<LandingVillage[]>(() => REGISTRATION_DISTRICTS.map((name) => {
    const [lat, lng] = DISTRICT_CENTERS[name];
    return { id: name, name, district: name, population: 0, lat, lng, flavor_facts: null };
  }), []);
  const republicPlayed = useMemo(() => new Map<string, VillageClubs>([...openNames].map((name) => [name, []])), [openNames]);
  const remaining = REGISTRATION_DISTRICTS.length - openNames.size;

  const searchItems = useMemo<SearchItem[]>(() => [
    ...villages.map((v) => ({ id: v.id, name: v.name, note: `okres ${v.district}`, weight: v.population, village: v })),
    ...REGISTRATION_DISTRICTS.filter((name) => !openNames.has(name)).map((name) => ({ id: name, name, note: "otevřít tenhle okres", weight: 0 })),
  ], [villages, openNames]);

  const showDistrict = (name: string, villageId: string | null = null) => { setRepublic(false); setDistrictName(name); setSelectedId(villageId); };
  const showRepublic = (name: string | null = null) => { setRepublic(true); setNewDistrict(name); };
  const pickFromSearch = (item: SearchItem) => (item.village ? showDistrict(item.village.district, item.village.id) : showRepublic(item.name));
  const district = data?.districts.find((d) => d.name === districtName);

  return (
    <main className={styles.page}>
      <header className={styles.nav}>
        <Link href="/" aria-label="Prales, úvodní stránka"><img src="/brand/logo-wordmark.png" alt="Prales" width={720} height={367} /></Link>
        <nav aria-label="Hlavní navigace"><a href="#hra">Jak se hraje</a><a href="#otazky">Otázky</a><Link href="/prihlaseni">Přihlásit se</Link></nav>
      </header>

      <section id="mapa" className={styles.hero}>
        <div className={styles.heroText}>
          <h1>Založ fotbalový klub tam, kde jsi doma.</h1>
          <p>Prales je český fotbalový manažer, ve kterém hraješ ligu proti sousedním obcím. Je zdarma, chce pár minut denně a běží rovnou v prohlížeči.</p>
        </div>

        <div className={styles.searchSlot}><PlaceSearch items={searchItems} onPick={pickFromSearch} onNotFound={() => showRepublic()} /></div>
        <div className={styles.map}>
          {data && (
            <div className={styles.districts}>
              <ChoiceGroup ariaLabel="Okres" size="sm" value={republic ? null : districtName} onChange={(name) => showDistrict(name)}
                options={data.districts.map((d) => ({ value: d.name, label: d.name, hint: managersLabel(d) }))} />
              <p className={styles.openAnother}>
                <span>Tvůj okres tu není?</span>
                <Button variant="secondary" aria-pressed={republic} onClick={() => showRepublic()}>Otevřít další okres</Button>
              </p>
            </div>
          )}
          {failed
            ? <div className={styles.mapError}><ErrorBox variant="dark" message="Mapa okresů se nenačetla." /><Button variant="secondary" onClick={load}>Zkusit znovu</Button></div>
            : republic
            ? <FieldMap key="republic" label="Mapa okresů republiky. Okres vybereš i vyhledáváním." villages={republicFields} clubsByVillage={republicPlayed} selectedId={newDistrict}
                onSelect={(name) => (openNames.has(name) ? showDistrict(name) : setNewDistrict(name))} />
            : <FieldMap key="district" label="Mapa obcí okresu. Obec vybereš i vyhledáváním." villages={districtVillages} clubsByVillage={clubsByVillage} selectedId={selected?.id ?? null} onSelect={setSelectedId} />}
        </div>

        <div className={styles.panelSlot}>
          {republic && <NewDistrictPanel name={newDistrict} status={statuses?.find((d) => d.name === newDistrict)?.status} remaining={remaining} />}
          {!republic && selected && <VillagePanel village={selected} clubs={clubsByVillage.get(selected.id) ?? []} clubsByVillage={clubsByVillage} villages={districtVillages} district={district} />}
          {failed && <Link href="/registrace?vstup=hra" className="btn btn-primary btn-lg">Založit klub</Link>}
        </div>
      </section>

      <section id="hra" className={styles.stadium}>
        <img src="/images/landing/stadium.webp" width={2400} height={1200} loading="lazy"
          alt="3D stadion ze hry: zaplněné tribuny, plachta „Před volbami sliby, po volbách výsměch!“, za plotem pole a domy" />
        <div className={styles.stadiumText}>
          <h2>Tribuny, hospoda i plachty v kotli jsou na tobě.</h2>
          <p>Takhle to má jeden ze skutečných klubů ve hře. Stadion si stavíš postupně z toho, co vyděláš na vstupném, pivu a sponzorech z okolí.</p>
        </div>
      </section>

      <section className={styles.chat}>
        <img src="/images/landing/player-chat.webp" width={732} height={600} loading="lazy"
          alt="Zprávy ve hře. Jan Beran: Novák jede a já ani na střídačku? Na trénink se zatím vykašlu. Trenér: Příště hraješ kámo. Beran: Beru tě za slovo." />
        <div>
          <h2>Hráči ti píšou. A&nbsp;pamatují si, co jsi jim slíbil.</h2>
          <p>Někdo má směnu, někdo hlídá malého a někdo se urazil, že nejel ani na střídačku. Odpovídáš vlastními slovy. Když slíbíš, že příště hraje, čeká to.</p>
        </div>
      </section>

      <section className={styles.tactics}>
        <div>
          <h2>Sestavu dáš předem. V&nbsp;šest se hraje.</h2>
          <p>Ligové kolo je dvakrát týdně v 18:00. Formaci, taktiku i pokyny pro lavičku nastavíš, kdy máš čas. Kdo u zápasu nebyl, pustí si celý záznam později.</p>
        </div>
        <img src="/images/landing/tactics.webp" width={712} height={758} loading="lazy"
          alt="Obrazovka sestavy ve hře: výběr formace, taktiky a tvrdosti hry" />
      </section>

      <section className={styles.match}>
        <div>
          <h2>Zápas sleduješ minutu po minutě.</h2>
          <p>Šance, góly, karty i hlášení místního rozhlasu. Záznam si pustíš, kdy se ti to hodí, nebo přeskočíš rovnou na výsledek.</p>
          <p>Tenhle gól dal Jan Beran. Ten samý, co ti nahoře píše.</p>
        </div>
        <picture>
          <source media="(max-width: 960px)" srcSet="/images/landing/match-goal-mobile.webp" width={1122} height={1746} />
          <img src="/images/landing/match-goal.webp" width={1760} height={1560} loading="lazy"
            alt="Záznam zápasu AC Jitona Spůle proti FC AppYours Čkyně, 66. minuta, stav 1:1. Přes hřiště svítí nápis Góóól! a komentář hlásí: Jan Beran zvyšuje na 1:1. Rozhlas hlásí gól a zároveň prosí majitele modré felicie o přeparkování." />
        </picture>
      </section>

      <section className={styles.transfers}>
        <img src="/images/landing/negotiation.webp" width={1104} height={1065} loading="lazy"
          alt="Jednání o přestupu: nabídka 110 000 Kč, předseda chce 111 600 Kč a ani korunu míň, výbor by ho jinak vyhodil. Hráč nakonec odmítl, do jiného okresu se mu nechce." />
        <div>
          <h2>Na ceně se dohodneš. Ještě musí chtít hráč.</h2>
          <p>S předsedou druhého klubu smlouváš o částce, záloze i splátkách. Pak si řekne své hráč: někdo přestoupí rád, jinému se nechce dojíždět.</p>
          <p>Stejně kupuješ a prodáváš i s ostatními trenéry ve hře. S nimi můžeš hráče i vyměnit.</p>
        </div>
      </section>

      <section className={styles.stories}>
        <h2>Tohle se ve hře opravdu stalo.</h2>
        <ul>{STORIES.map((s) => (
          <li key={s.title}><h3>{s.title}</h3><p>{s.detail}</p><Link href={s.href} target="_blank">{s.link}</Link></li>
        ))}</ul>
      </section>

      {data && data.results.length > 0 && (
        <section className={styles.paper} aria-labelledby="paper-title">
          <div className={styles.masthead}><h2 id="paper-title">Okresní Zpravodaj</h2><p>Píše o každém kole. Tohle jsou poslední výsledky a titulky přímo ze hry.</p></div>
          <div className={styles.paperBody}>
            <ul className={styles.headlines}>{data.headlines.slice(0, 3).map((h) => <li key={h.headline}><strong>{h.headline}</strong><span>{h.league}</span></li>)}</ul>
            <table className={styles.results}>
              <caption className="sr-only">Poslední výsledky</caption>
              <tbody>{data.results.map((r) => (
                <tr key={`${r.home}-${r.away}-${r.at}`}><td><ClubLink id={r.homeId} name={r.home} /></td><td>{r.homeScore}:{r.awayScore}</td><td><ClubLink id={r.awayId} name={r.away} /></td><td>{shortDate(r.at)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}

      <section id="otazky" className={styles.questions}>
        <h2>Než začneš</h2>
        <dl>{landingQuestions(data?.districts ?? []).map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}</dl>
      </section>

      <section className={styles.ending}>
        <VillageSign name="Prales" ending large />
        <div>
          <h2>Tady stránka končí, okres začíná nahoře.</h2>
          <div className={styles.endingActions}>
            <a href="#mapa" className="btn btn-secondary btn-lg" onClick={() => setRepublic(false)}>Vybrat obec</a>
            <a href="#mapa" className="btn btn-secondary btn-lg" onClick={() => showRepublic()}>Otevřít další okres</a>
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <span>Už hraješ? <Link href="/prihlaseni">Přihlásit se</Link></span>
        <span>Ještě ne? <Link href="/registrace?vstup=hra">Registrovat se zdarma</Link></span>
        <a href="mailto:admin@prales.fun">admin@prales.fun</a>
      </footer>
    </main>
  );
}
