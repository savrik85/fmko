/**
 * Typy zpráv pro Cloudflare Queues.
 *
 * PRAVIDLO: zpráva nese vždy jen ID a herní datum, NIKDY calendarId.
 * Fronty doručují "aspoň jednou" — zpráva může přijít dvakrát. Konzumer si kolo
 * musí sám najít a atomicky zamknout, jinak hrozí zdvojení financí (incident 2026-04).
 * Viz docs/analyza-fronty-2026-08-16.md, riziko 4.1.
 */

import type { SocialReplyJob } from "../social/ai-replies";

/** Úloha AI trenéra: sestava na dnešní zápasy, pondělní správa klubu, hodinová práce. */
export type CoachTask = "match" | "weekly" | "hourly";

/**
 * Úloha AI trenéra pro jeden klub (ai-coach/jobs.ts). `day` je herní den (u hodinové
 * úlohy s hodinou), konzumer podle něj zahodí zastaralou zprávu a zabere nárok,
 * takže duplicitní doručení nic neudělá.
 */
export interface AiCoachQueueMessage {
  kind: "ai_coach";
  teamId: string;
  task: CoachTask;
  day: string;
  enqueuedAt: string;
  /** Pokolikáté se úloha zkouší (pondělní správa po výpadku modelu). Chybí = poprvé. */
  attempt?: number;
}

/** Předání rozehraného kola mezi zprávami, z nichž každá odehraje jeden zápas. */
export interface RoundHandover {
  /** Puls kola (season_calendar.locked_at) v okamžiku předání. Kolo převezme jen první, kdo ho ukáže. */
  pulse: string;
  /** Zápasy, které spadly na chybě: zbytek kola na ně nečeká, dohraje je hlídač. */
  failed: string[];
}

/** Zprávy zápasové fronty (MATCH_QUEUE). */
export type MatchQueueMessage =
  | AiCoachQueueMessage
  | {
      kind: "league_round";
      leagueId: string;
      /** Herní datum v okamžiku zařazení — konzumer ho porovná a zastaralou zprávu zahodí. */
      gameDate: string;
      /** Kdy byla zpráva vyrobena (ISO) — jen pro logy. */
      enqueuedAt: string;
      /** Pokračování rozehraného kola: předal ho běh, který odehrál předchozí zápas. */
      resume?: RoundHandover;
      /** Celé kolo v jedné zprávě (dopočítávání zmeškaných kol má mezi zprávami pevné rozestupy). */
      whole?: boolean;
    }
  | {
      kind: "league_maintenance";
      leagueId: string;
      gameDate: string;
      enqueuedAt: string;
    }
  | {
      /**
       * Dávka pohárového kola (cup/cup-queue.ts). Nenese id kola ani zápasu: konzumer si
       * aktuální kolo najde sám a každý zápas zabírá atomicky, takže duplicita nevadí.
       */
      kind: "cup_round";
      /** Kolikátý článek řetězu dávek to je (pojistka proti nekonečné smyčce). */
      hop: number;
      enqueuedAt: string;
    }
  | {
      /**
       * Krok turnaje O zlatého kapra (golden-carp/tick.ts). Co je na řadě, si krok zjistí sám
       * z hodin a databáze, takže opakované doručení nic nezdvojí.
       */
      kind: "golden_carp";
      /** Do kdy se zpráva smí přeposílat; pak práci převezme další hodinový cron. */
      until: string;
      enqueuedAt: string;
    }
  | {
      /** Okresní ples (ball/night.ts): napsat jeden stůl, nebo (null) udělat další krok závěru. */
      kind: "district_ball";
      eventId: string;
      tableNo: number | null;
      enqueuedAt: string;
    }
  | {
      /** Zápas Ligy veteránů (veterans/tick.ts). Už odehraný zápas druhé doručení přeskočí. */
      kind: "veteran_match";
      matchId: string;
      enqueuedAt: string;
    }
  | {
      /** Denní tick pro všechny týmy jedné ligy (finance, trénink, kabina, zprávy). */
      kind: "league_day";
      leagueId: string;
      gameDate: string;
      enqueuedAt: string;
    }
  | {
      /**
       * Zpráva, která vždy selže. Slouží VÝHRADNĚ k ověření retry + DLQ na testingu.
       * Nesahá na herní data — jediný její následek je záznam v queue_failures.
       * Bez ní by se cesta selhání dala testovat jen rozbitím reálné ligy.
       */
      kind: "selftest_fail";
      leagueId: string;
      gameDate: string;
      enqueuedAt: string;
    };

/** Zprávy fronty na AI články (REPORTS_QUEUE). */
export type ReportQueueMessage =
  | {
      kind: "round_report";
      leagueId: string;
      calendarId: string;
      gameWeek: number;
      /** Tabulka PŘED kolem — reportér ji potřebuje pro srovnání. */
      standingsBefore: unknown;
      enqueuedAt: string;
    }
  | {
      kind: "ultras_report";
      calendarId: string;
      enqueuedAt: string;
    }
  | {
      kind: "matchday_preview";
      leagueId: string;
      calendarId: string;
      enqueuedAt: string;
    }
  // Socky: zpožděná odpověď fanouška nebo novináře pod příspěvkem manažera.
  | SocialReplyJob;

/** Režim zpracování zápasového ticku — přepínač v KV pod klíčem MATCH_TICK_MODE_KEY. */
export type MatchTickMode = "loop" | "queue";

export const MATCH_TICK_MODE_KEY = "match_tick_mode";

/**
 * Načte režim z KV. Default "loop" — dokud se fronta neověří, běží stará cesta.
 * Rollback je přepnutí klíče, ne deploy.
 */
export async function readMatchTickMode(kv: KVNamespace | undefined): Promise<MatchTickMode> {
  if (!kv) return "loop";
  const raw = await kv.get(MATCH_TICK_MODE_KEY).catch((e) => {
    console.warn(JSON.stringify({ level: "warn", mod: "queue", msg: "read match tick mode failed", err: String(e) }));
    return null;
  });
  return raw === "queue" ? "queue" : "loop";
}
