/**
 * Vadné chorály: výpis, výměna a náhled nasucho.
 *
 * Denní běh vadný chorál vymění sám (`tikChoralu`, `zalozDomaciChoral`). Tady je to samé
 * pro správce hned a s výpisem předem, ať je vidět, čeho se to dotkne.
 */

import { calledName, COMPLAINTS, complaintFromReason, complaintQuota, type ComplaintKey } from "../engine/fan-chant-catalog";
import { chantFault } from "../engine/fan-chant-check";
import type { ChantKind, ChantStav } from "../engine/fan-chants";
import type { Bindings } from "../index";
import { seedFromString } from "../lib/seed";
import {
  faktaDomova, faktaProTema, leagueChants, loadLeagueChants, napisChoral, PAST_SPONSORS_SQL, povinneSlovo, sestavStav,
  tikChoralu, zalozDomaciChoral, type LeagueClub, type NewChant,
} from "./fan-chants";
import { prispevkyKChoralum } from "./fan-feed";
import { sampleBanners } from "./fan-banner";
import { syncFanGroups } from "./fan-group-state";

export interface FaultyChant {
  teamId: string;
  club: string;
  kind: string;
  text: string;
  fault: string;
  recorded: boolean;
}

interface ClubRow extends LeagueClub { league: string | null }
interface SungRow { teamId: string; kind: string; text: string; duvod: string; status: string; sila: number; recorded: number }

/** Všechny vadné chorály, které se právě zpívají. Nic nemění. */
export async function findFaultyChants(db: D1Database): Promise<FaultyChant[]> {
  const [clubs, sung] = await Promise.all([
    db.prepare(
      `SELECT t.id, t.name, t.league_id AS league, v.name AS village, m.name AS coach, ${PAST_SPONSORS_SQL}
         FROM teams t LEFT JOIN villages v ON v.id = t.village_id LEFT JOIN managers m ON m.team_id = t.id`,
    ).all<ClubRow>(),
    db.prepare(
      `SELECT team_id AS teamId, kind, text, duvod, status, sila, audio_a IS NOT NULL AS recorded
         FROM fan_chants WHERE status = 'zpiva' ORDER BY sila DESC, since_game_date`,
    ).all<SungRow>(),
  ]);

  const byLeague = new Map<string, ClubRow[]>();
  for (const club of clubs.results) {
    const key = club.league ?? club.id;
    byLeague.set(key, [...(byLeague.get(key) ?? []), club]);
  }

  const out: FaultyChant[] = [];
  for (const members of byLeague.values()) {
    const byId = new Map(members.map((m) => [m.id, m]));
    const chants = sung.results.filter((c) => byId.has(c.teamId));
    const league = leagueChants(members, chants);
    // O jednom nedostatku smí zpívat jeden klub z deseti. Zůstane ten, kde se to zpívá nejvíc.
    const complaining = new Map<ComplaintKey, number>();
    for (const c of chants) {
      const club = byId.get(c.teamId)!;
      let fault = chantFault(c.text, {
        homeVillage: c.kind === "domov" ? club.village : null, sponsors: league.sponsors, names: league.names,
      });
      const key = c.kind === "vybaveni" ? complaintFromReason(c.duvod) : null;
      if (key && !fault) {
        const count = (complaining.get(key) ?? 0) + 1;
        complaining.set(key, count);
        if (count > complaintQuota(league.clubs)) fault = `o tomhle už zpívají jinde: ${COMPLAINTS[key].label}`;
      }
      if (fault) out.push({ teamId: c.teamId, club: club.name, kind: c.kind, text: c.text, fault, recorded: !!c.recorded });
    }
  }
  return out;
}

/** Vymění vadné chorály jednoho klubu a nové ohlásí na Tribuně jako každý jiný. */
export async function replaceFaultyChants(db: D1Database, env: Bindings, teamId: string, gameDate: string): Promise<NewChant[]> {
  const groups = await syncFanGroups(db, teamId, { drift: false });
  if (groups.length === 0) return [];
  const home = await zalozDomaciChoral(db, teamId, groups, gameDate, env);
  const others = await tikChoralu(db, teamId, groups, gameDate, env, true);
  const added = home ? [home, ...others] : others;
  if (added.length > 0) await prispevkyKChoralum(db, teamId, added, gameDate);
  return added;
}

const NO_CATALOG = "";

/** Co by klub zpíval a co by viselo na plachtě v každé situaci. Chybějící důvody se doplní, nic se nezapisuje. */
export async function sampleChants(db: D1Database, teamId: string, env: Bindings, seed: number): Promise<Array<{ kind: string; text: string }>> {
  const groups = await syncFanGroups(db, teamId, { drift: false });
  const ultras = groups.find((g) => g.kind === "kotel") ?? groups[0];
  const info = await db.prepare(
    `SELECT t.name AS klub, t.team_nickname AS nickname, t.game_date, v.name AS obec, v.district, v.population
       FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?`,
  ).bind(teamId).first<{ klub: string; nickname: string | null; game_date: string | null; obec: string; district: string | null; population: number | null }>();
  if (!ultras || !info) return [];

  const league = await loadLeagueChants(db, teamId);
  const gameDate = info.game_date ?? new Date().toISOString();
  const real = await sestavStav(db, teamId, ultras, gameDate, league);
  const village = calledName(info.obec);
  const otherVillage = league.villages.map(calledName).find((v) => v !== village) ?? null;
  const complaintKeys = Object.keys(COMPLAINTS) as ComplaintKey[];
  const state: ChantStav = {
    ...real,
    rival: real.rival ?? (otherVillage ? { nazev: otherVillage, heat: 80, village: otherVillage, bigger: false } : null),
    serie: Math.max(3, real.serie),
    refereeGrievance: real.refereeGrievance ?? "Sudí v posledním zápase pískl penaltu proti nám.",
    stiznostNaVybaveni: real.stiznostNaVybaveni ?? COMPLAINTS[complaintKeys[Math.abs(seed) % complaintKeys.length]].label,
  };
  const names = [...league.names, state.oblibenec, state.trener, state.rival?.village].filter((n): n is string => !!n);

  const kinds: ChantKind[] = ["domov", "oblibenec", "rival", "trener_pro", "trener_proti", "vyhra", "vzdor", "vybaveni", "referee"];
  const [banners, chants] = await Promise.all([
    sampleBanners(db, teamId, env, {
      oblibenec: state.oblibenec, trener: state.trener, obec: village,
      rival: state.rival?.village ? { nazev: state.rival.village, heat: 90, bigger: state.rival.bigger } : null,
    }, seed),
    Promise.all(kinds.map(async (kind) => {
    const isHome = kind === "domov";
    const text = await napisChoral(env, {
      tema: kind, obec: village, zaloha: NO_CATALOG,
      fakta: isHome
        ? faktaDomova({ obec: village, okres: info.district, obyvatel: info.population, klub: info.klub, prezdivkaTymu: info.nickname })
        : faktaProTema(kind, state),
      povinne: isHome ? village : povinneSlovo(kind, state),
      jmena: [state.oblibenec, state.trener].filter((j): j is string => !!j),
      nazvy: [village, state.rival?.village].filter((v): v is string => !!v),
      seed: seedFromString(`náhled|${teamId}|${kind}|${seed}`),
      league, names,
    });
    return { kind, text: text === NO_CATALOG ? "(model neprošel, zpívalo by se z katalogu)" : text };
    })),
  ]);
  return [...chants, ...banners];
}
