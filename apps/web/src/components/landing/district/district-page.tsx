import Link from "next/link";
import { LegalLinks } from "@/components/legal/legal-links";
import { plural } from "@/lib/plural";
import type { DistrictClub, DistrictLeague, DistrictPageData, DistrictRound } from "@/lib/public-district";
import { BorderCredit } from "../fields/border-credit";
import { ClubBadge } from "../fields/club-badge";
import { CompanyLine } from "../fields/company-line";
import { districtBorder } from "../fields/district-borders";
import borderData from "../fields/district-borders.json";
import styles from "../fields/landing-fields.module.css";
import { villageFact } from "../fields/village-fact";
import { VillageSign } from "../fields/village-sign";
import { DistrictHero, FoundClubLink, LoginLink } from "./district-hero";
import own from "./district-page.module.css";
import { dayOf, districtFacts, hourOf, levelLabel, roundTime } from "./district-text";
import { LeagueTable } from "./league-table";

function ClubName({ club }: { club: DistrictClub | undefined }) {
  if (!club) return null;
  return club.site ? <Link href={`/klub/${club.site}`}>{club.name}</Link> : <>{club.name}</>;
}

function RoundTable({ round, clubs, caption }: { round: DistrictRound; clubs: Map<string, DistrictClub>; caption: string }) {
  return (
    <table className={own.round}>
      <caption className="sr-only">{caption}</caption>
      <tbody>{round.matches.map((m) => (
        <tr key={`${m.homeId}-${m.awayId}`}>
          <td><ClubName club={clubs.get(m.homeId)} /></td>
          <td>{m.homeScore === null ? hourOf(round.at) : `${m.homeScore}:${m.awayScore}`}</td>
          <td><ClubName club={clubs.get(m.awayId)} /></td>
        </tr>
      ))}</tbody>
    </table>
  );
}

/** Zápas kola s nejvyšší návštěvou, jedna věta pod výsledky. */
function biggestCrowd(round: DistrictRound, clubs: Map<string, DistrictClub>): string | null {
  const top = [...round.matches].sort((a, b) => (b.attendance ?? 0) - (a.attendance ?? 0))[0];
  const home = top && clubs.get(top.homeId);
  return home && top.attendance ? `Nejvíc lidí přišlo na ${home.name}: ${top.attendance.toLocaleString("cs-CZ")}.` : null;
}

function LeagueSection({ league, clubs, district }: { league: DistrictLeague; clubs: DistrictClub[]; district: string }) {
  const byId = new Map(clubs.map((c) => [c.id, c]));
  const level = levelLabel(league, district);
  const { lastRound, nextRound } = league;
  const crowd = lastRound && biggestCrowd(lastRound, byId);
  return (
    <section className={own.league} aria-labelledby={`league-${league.id}`}>
      <header className={own.leagueHead}>
        <h2 id={`league-${league.id}`}>{league.name}</h2>
        {level && <p>{level}</p>}
      </header>
      <div className={own.leagueBody}>
        <LeagueTable league={league} clubs={clubs.filter((c) => league.table.some((r) => r.clubId === c.id))} />
        <div className={own.leagueSide}>
          {lastRound && (
            <div>
              <h3>{`${lastRound.number}. kolo dopadlo takhle`}</h3>
              <RoundTable round={lastRound} clubs={byId} caption={`${league.name}, výsledky ${lastRound.number}. kola`} />
              {crowd && <p>{crowd}</p>}
            </div>
          )}
          {nextRound && (
            <div>
              <h3>{`${nextRound.number}. kolo se hraje ${dayOf(nextRound.at)}`}</h3>
              <RoundTable round={nextRound} clubs={byId} caption={`${league.name}, zápasy ${nextRound.number}. kola`} />
            </div>
          )}
        </div>
      </div>
      {league.scorers.length > 0 && (
        <div className={own.leagueScorers}>
          <h3>Nejlepší střelci</h3>
          <ol className={own.scorers}>{league.scorers.map((s) => {
            const club = byId.get(s.clubId);
            return (
              <li key={s.playerId}>
                <span>{club?.site ? <Link href={`/klub/${club.site}/hrac/${s.playerId}`}>{s.name}</Link> : <strong>{s.name}</strong>}<span>{club?.name}</span></span>
                <span>{s.goals} {plural(s.goals, "gól", "góly", "gólů")}</span>
              </li>
            );
          })}</ol>
        </div>
      )}
    </section>
  );
}

function Newspaper({ news }: { news: DistrictPageData["news"] }) {
  const lead = news.find((n) => n.type === "ai_report" && n.excerpt) ?? news.find((n) => n.excerpt) ?? news[0];
  if (!lead) return null;
  return (
    <section id="noviny" className={styles.paper} aria-labelledby="paper-title">
      <div className={styles.masthead}><h2 id="paper-title">Okresní Zpravodaj</h2><p>Noviny, které vychází ve hře po každém kole.</p></div>
      <div className={own.front}>
        <article className={own.lead}>
          <h3>{lead.headline}</h3>
          {lead.excerpt && <p>{lead.excerpt}</p>}
          <p className={own.byline}>{lead.league}, {dayOf(lead.at)}</p>
        </article>
        {news.length > 1 && (
          <ul className={styles.headlines}>{news.filter((n) => n !== lead).map((n) => (
            <li key={n.headline}><strong>{n.headline}</strong><span>{n.league}, {dayOf(n.at)}</span></li>
          ))}</ul>
        )}
      </div>
    </section>
  );
}

function VillageDirectory({ district }: { district: DistrictPageData }) {
  const clubsOf = new Map<string, DistrictClub[]>();
  for (const club of district.clubs) clubsOf.set(club.villageId, [...(clubsOf.get(club.villageId) ?? []), club]);
  const byName = [...district.villages].sort((a, b) => a.name.localeCompare(b.name, "cs"));
  const played = byName.filter((v) => clubsOf.has(v.id));
  const free = byName.filter((v) => !clubsOf.has(v.id) && v.registration_locked !== 1);
  return (
    <section id="obce" className={own.villages}>
      {played.length > 0 && (
        <div>
          <h2>Tady už se hraje</h2>
          {district.clubs.some((c) => c.isAi) && <p>Kluby s odkazem vedou lidé, ostatní zatím počítač.</p>}
          <ul className={own.played}>{played.map((v) => (
            <li key={v.id}>
              <h3>{v.name}</h3>
              <ul>{clubsOf.get(v.id)!.map((c) => <li key={c.id}><ClubBadge club={c} size={22} /><ClubName club={c} /></li>)}</ul>
            </li>
          ))}</ul>
        </div>
      )}
      {free.length > 0 && (
        <div>
          <h2>{played.length > 0 ? "Tady klub ještě chybí" : "Vyber si, kde začneš"}</h2>
          <p>{district.closed ? `Až ${played.length > 0 ? "registraci" : "okres"} otevřeme, můžeš začít v kterékoli z nich.` : district.full ? "Až se v okrese uvolní místo, můžeš začít v kterékoli z nich." : "Klikni na svou obec a založ jí klub."}</p>
          <ul className={own.free}>{free.map((v) => (
            <li key={v.id}>{district.full ? v.name
              : <Link rel="nofollow" href={`/registrace?okres=${encodeURIComponent(district.name)}&obec=${encodeURIComponent(v.name)}`}>{v.name}</Link>}</li>
          ))}</ul>
        </div>
      )}
    </section>
  );
}

export function DistrictPage({ district }: { district: DistrictPageData }) {
  const next = district.leagues.flatMap((l) => (l.nextRound ? [l.nextRound.at] : [])).sort()[0];
  return (
    <main className={styles.page}>
      <header className={styles.nav}>
        <Link href="/" aria-label="Prales, úvodní stránka"><img src="/brand/logo-wordmark.png" alt="Prales" width={720} height={367} /></Link>
        <nav aria-label="Hlavní navigace">
          {district.leagues.length > 0 && <a href="#souteze">Tabulky</a>}
          <a href="#obce">Obce</a>
          <LoginLink />
        </nav>
      </header>

      <DistrictHero border={districtBorder(borderData, district.name)} district={{
        name: district.name, full: district.full, closed: district.closed, founderFree: district.founderFree, clubs: district.clubs,
        villages: district.villages.map((v) => ({ ...v, district: district.name, flavor_facts: null, fact: villageFact(v) })),
      }}>
        <h1>{`Okres ${district.name}`}</h1>
        <p>Tak se tu kope v českém fotbalovém manažeru Prales. Obce jsou skutečné, hráči a výsledky vznikají ve hře.</p>
        <p>{districtFacts(district).join(" ")}{next && ` Příští kolo: ${roundTime(next)}.`}</p>
      </DistrictHero>

      <Newspaper news={district.news} />

      {district.leagues.length > 0 && (
        <div id="souteze" className={own.leagues}>
          {district.leagues.map((l) => <LeagueSection key={l.id} league={l} clubs={district.clubs} district={district.name} />)}
        </div>
      )}

      <VillageDirectory district={district} />

      <section className={`${styles.ending} ${own.ending}`}>
        <VillageSign name={district.name} ending large />
        <div>
          <h2>Za cedulí začíná další okres.</h2>
          <ul className={own.others}>{district.others.map((o) => <li key={o.slug}><Link href={`/okres/${o.slug}`}>{o.name}</Link></li>)}</ul>
          <div className={styles.endingActions}>
            <FoundClubLink district={district.name} full={district.full} />
            <Link href="/#mapa" className="btn btn-secondary btn-lg">Najít svůj okres</Link>
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <span><Link href="/">Co je Prales</Link></span>
        <span>Už hraješ? <Link href="/prihlaseni">Přihlásit se</Link></span>
        <a href="mailto:admin@prales.fun">admin@prales.fun</a>
        <LegalLinks />
        <BorderCredit />
        <CompanyLine />
      </footer>
    </main>
  );
}
