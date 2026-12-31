"use client";

import { useState, useEffect, Fragment } from "react";
import Link from "next/link";
import { useTeam } from "@/context/team-context";
import { API_BASE, apiFetch, apiAction, type Team } from "@/lib/api";
import { Spinner } from "@/components/ui";
import { FaceAvatar } from "@/components/players/face-avatar";
import { BoldText } from "@/components/ui/bold-text";
import { EntityLink } from "@/components/ui/entity-link";
import { InterviewInvites } from "./Interviews";

interface Classified {
  id: string;
  teamId: string;
  teamName: string;
  category: string;
  categoryLabel: string;
  categoryIcon: string;
  message: string;
  cost: number;
  createdAt: string;
  expiresAt: string;
  isOwn: boolean;
}

interface ClassifiedCategory {
  key: string;
  label: string;
  icon: string;
}

interface UltrasPhoto {
  teamId: string;
  teamName: string;
  ultrasText: string;
  bannerColor: string;
  textColor: string;
  level: number;
  attendance: number;
  capacity: number;
  fillPct: number;
  caption: string;
  /** Fotka plachty od AI (news/ultras-photo.ts). Bez ní se plachta kreslí přes /kotel-foto. */
  photoId?: string;
}

interface Journalist {
  id: string;
  name: string;
  style: string;
}

interface Redaktor {
  id: string;
  firstName: string;
  lastName: string;
  nickname: string | null;
  age: number;
  style: string;
  bio: string;
  avatar: Record<string, unknown> | null;
}

interface Article {
  id: string;
  type: string;
  headline: string;
  body: string;
  icon: string;
  date: string;
  gameWeek?: number | null;
  /** Klub článku — z něj vede jméno trenéra na jeho profil. */
  teamId?: string | null;
  photos?: UltrasPhoto[];
  journalist?: Journalist;
  /** Režim „celý okres“: z jaké soutěže článek je (Přebor, III. třída). */
  leagueLabel?: string;
}

/** Štítek soutěže u titulku, jen když se čte celý okres. */
function LeagueTag({ a }: { a: { leagueLabel?: string } }) {
  if (!a.leagueLabel) return null;
  return <span className="inline-block align-middle mr-2 px-1.5 py-0.5 rounded-sm bg-ink/10 text-ink/70 font-heading font-bold uppercase tracking-wide text-[11px] leading-none">{a.leagueLabel}</span>;
}

/** Hodnota výběru „celý okres“ (všechny soutěže okresu dohromady). */
const DISTRICT = "district";

/** Sdílení/kopírování odkazu na konkrétní článek */
function ShareButton({ articleId }: { articleId: string }) {
  const [copied, setCopied] = useState(false);
  const handleShare = async () => {
    if (typeof window === "undefined") return;
    const url = `${window.location.origin}/zpravodaj?article=${articleId}`;
    // Web Share API (mobile)
    if (navigator.share) {
      try {
        await navigator.share({ title: "Zpravodaj", url });
        return;
      } catch (e) {
        // User canceled or not supported — fallback to clipboard
        console.warn("share canceled:", e);
      }
    }
    // Clipboard fallback
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      console.error("clipboard write:", e);
    }
  };
  return (
    <button
      onClick={handleShare}
      className="inline-flex items-center gap-1 text-micro text-muted hover:text-pitch-500 font-heading font-bold transition-colors"
      title="Sdílet odkaz"
      type="button"
    >
      {copied ? "✓ Zkopírováno" : "🔗 Sdílet"}
    </button>
  );
}

function formatDate(iso: string): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("cs", { day: "numeric", month: "long", year: "numeric" });
}

function timeAgo(iso: string): string {
  if (!iso) return "";
  // SQLite datetime('now') ukládá "YYYY-MM-DD HH:MM:SS" (UTC, bez Z) — normalizuj
  const utcIso = iso.endsWith("Z") || iso.includes("+") ? iso : iso.replace(" ", "T") + "Z";
  const diff = Date.now() - new Date(utcIso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Právě teď";
  if (mins < 60) return `Před ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Před ${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `Před ${days} dny`;
  return new Date(iso).toLocaleDateString("cs", { day: "numeric", month: "short" });
}

interface LeagueOption { id: string; name: string; district: string; team_count: number }

/**
 * Odstavce novinové sazby.
 *
 * Odrážka se pozná podle puntíku a sází se jinak než próza — nezarovnává se
 * do bloku a nesmí se lámat přes sloupec. Zápis ze zasedání grémia je jeden
 * dlouhý seznam bodů a bez tohohle se usnesení rozpůlilo mezi dva sloupce.
 */
function NovinoveOdstavce({ body }: { body: string }) {
  return (
    <>
      {body.split("\n").filter(Boolean).map((p, i) => (
        <p key={i} className={p.trimStart().startsWith("\u2022") ? "np-bod" : undefined}>
          <BoldText text={p} />
        </p>
      ))}
    </>
  );
}

export default function NewsPage() {
  const { teamId } = useTeam();
  const [articles, setArticles] = useState<Article[]>([]);
  const [season, setSeason] = useState(1);
  const [team, setTeam] = useState<Team | null>(null);
  const [classifieds, setClassifieds] = useState<Classified[]>([]);
  const [categories, setCategories] = useState<ClassifiedCategory[]>([]);
  const [adCost, setAdCost] = useState(500);
  const [showAdForm, setShowAdForm] = useState(false);
  const [adCategory, setAdCategory] = useState("general");
  const [adMessage, setAdMessage] = useState("");
  const [adSubmitting, setAdSubmitting] = useState(false);
  const [adError, setAdError] = useState("");
  const [loading, setLoading] = useState(true);
  // Tiráž na konci listu — kdo ty články vlastně píše.
  const [redakce, setRedakce] = useState<Redaktor[]>([]);

  // League picker for viewing other league's news
  const [allLeagues, setAllLeagues] = useState<LeagueOption[]>([]);
  const [selectedLeagueId, setSelectedLeagueId] = useState<string | null>(null);
  const isOtherLeague = selectedLeagueId !== null && selectedLeagueId !== DISTRICT;

  useEffect(() => {
    apiFetch<{ leagues: LeagueOption[] }>("/api/leagues")
      .then((data) => setAllLeagues(data.leagues))
      .catch((e) => console.error("fetch leagues:", e));
  }, []);

  const loadClassifieds = () => {
    if (!teamId) return;
    apiFetch<{ classifieds: Classified[]; categories: ClassifiedCategory[]; cost: number }>(`/api/teams/${teamId}/classifieds`)
      .then((data) => {
        setClassifieds(data.classifieds);
        setCategories(data.categories);
        setAdCost(data.cost);
      }).catch((e) => console.error("fetch classifieds:", e));
  };

  useEffect(() => {
    if (!teamId) return;
    Promise.all([
      apiFetch<{ articles: Article[]; season: number }>(`/api/teams/${teamId}/news`),
      apiFetch<Team>(`/api/teams/${teamId}`),
    ]).then(([data, t]) => {
      setArticles(data.articles);
      setSeason(data.season ?? 1);
      setTeam(t);
      setLoading(false);
    }).catch((e) => { console.error("načtení zpravodaje:", e); setLoading(false); });
    loadClassifieds();
  }, [teamId]);

  // Scroll to article pokud URL obsahuje ?article=ID
  useEffect(() => {
    if (loading || articles.length === 0 || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("article");
    if (!targetId) return;
    const el = document.getElementById(`news-${targetId}`);
    if (el) {
      setTimeout(() => {
        // Dlouhý článek (reportáž z akce) od titulku, jinak by odkaz ze SMS skočil doprostřed textu.
        el.scrollIntoView({ behavior: "smooth", block: el.offsetHeight > window.innerHeight * 0.8 ? "start" : "center" });
        el.classList.add("ring-2", "ring-pitch-500", "ring-offset-2", "rounded-soft");
        setTimeout(() => el.classList.remove("ring-2", "ring-pitch-500", "ring-offset-2", "rounded-soft"), 3000);
      }, 100);
    }
  }, [loading, articles]);

  // Redakce se řídí tím, čí zpravodaj zrovna čteš.
  useEffect(() => {
    const ligaId = selectedLeagueId && selectedLeagueId !== DISTRICT ? selectedLeagueId : team?.league_id;
    if (!ligaId) return;
    apiFetch<{ journalists: Redaktor[] }>(`/api/leagues/${ligaId}/journalists`)
      .then((d) => setRedakce(d.journalists ?? []))
      .catch((e) => { console.error("načtení redakce:", e); });
  }, [selectedLeagueId, team?.league_id]);

  // Celý okres: vlastní zpravodaj + zpravodaje ostatních soutěží okresu, dohromady podle data.
  useEffect(() => {
    if (selectedLeagueId !== DISTRICT || !teamId || !team) return;
    const others = allLeagues.filter((l) => l.district === team.district && l.id !== team.league_id);
    const label = (name: string) => name.replace(` ${team.district}`, "").trim();
    const own = allLeagues.find((l) => l.id === team.league_id);
    setLoading(true);
    Promise.all([
      apiFetch<{ articles: Article[]; season: number }>(`/api/teams/${teamId}/news`)
        .then((d) => ({ d, label: own ? label(own.name) : "" })),
      ...others.map((l) => apiFetch<{ articles: Article[]; season: number }>(`/api/leagues/${l.id}/news`)
        .then((d) => ({ d, label: label(l.name) }))),
    ]).then((parts) => {
      const seen = new Set<string>();
      // Reportáž z okresní akce vychází v každé lize okresu zvlášť (jiné id); ukázat ji jen jednou.
      // Totéž platí pro článek o pohárovém kole: vychází v každé lize, odkud někdo hrál.
      // Zápis ze zastupitelstva obce vychází v každé soutěži, kde klub obce hraje, se stejným textem.
      // Článek o cizím skautovi vychází v soutěži hráče i v soutěži klubu, který skauta poslal.
      // Titulek se u různých hráčů může opakovat, rozhoduje proto celé tělo. Stejně závěrečný článek o Lize veteránů.
      const key = (a: Article) => (a.type === "district_event" || a.type === "cup_round" || a.type === "golden_carp"
        ? `${a.type}:${a.headline}`
        : a.type === "village_council" ? `${a.type}:${a.headline}:${a.body.slice(0, 120)}`
        : a.type === "scout_investigation" || a.type === "veterans" ? a.body : a.id);
      const merged = parts.flatMap(({ d, label: lab }) => d.articles.map((a) => ({ ...a, leagueLabel: lab })))
        .filter((a) => (seen.has(key(a)) ? false : (seen.add(key(a)), true)))
        .sort((x, y) => (y.date ?? "").localeCompare(x.date ?? ""));
      setArticles(merged);
      setSeason(parts[0]?.d.season ?? 1);
      setLoading(false);
    }).catch((e) => { console.error("načtení zpravodaje okresu:", e); setLoading(false); });
  }, [selectedLeagueId, teamId, team, allLeagues]);

  // Load other league news when selected
  useEffect(() => {
    if (!selectedLeagueId || selectedLeagueId === DISTRICT) return;
    setLoading(true);
    apiFetch<{ articles: Article[]; season: number }>(`/api/leagues/${selectedLeagueId}/news`)
      .then((data) => {
        setArticles(data.articles);
        setSeason(data.season ?? 1);
        setLoading(false);
      }).catch((e) => { console.error("načtení zpravodaje ligy:", e); setLoading(false); });
  }, [selectedLeagueId]);

  const handleLeagueChange = (leagueId: string) => {
    if (leagueId === "own") {
      setSelectedLeagueId(null);
      if (teamId) {
        setLoading(true);
        apiFetch<{ articles: Article[]; season: number }>(`/api/teams/${teamId}/news`)
          .then((data) => { setArticles(data.articles); setSeason(data.season ?? 1); setLoading(false); })
          .catch((e) => { console.error("načtení zpravodaje:", e); setLoading(false); });
      }
    } else {
      setSelectedLeagueId(leagueId);
    }
  };

  const submitAd = async () => {
    if (!teamId) return;
    setAdSubmitting(true);
    setAdError("");
    try {
      const res = await apiFetch<{ ok: boolean; error?: string; newBudget?: number }>(`/api/teams/${teamId}/classifieds`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: adCategory, message: adMessage }),
      });
      if (res.ok) {
        setAdMessage("");
        setShowAdForm(false);
        loadClassifieds();
        // Update team budget locally
        if (team && res.newBudget != null) {
          setTeam({ ...team, budget: res.newBudget });
        }
      }
    } catch (e: unknown) {
      setAdError((e as Error).message || "Chyba při vytváření inzerátu");
    }
    setAdSubmitting(false);
  };

  const deleteAd = async (id: string) => {
    if (!teamId) return;
    if (await apiAction(apiFetch(`/api/teams/${teamId}/classifieds/${id}`, { method: "DELETE" }), "Smazání inzerátu se nezdařilo")) {
      loadClassifieds();
    }
  };

  if (loading) return <div className="page-container flex items-center justify-center min-h-[50vh]"><Spinner /></div>;
  if (!team) return <div className="page-container">Tým nenalezen.</div>;

  // Separate articles by type
  const matchArticles = articles.filter((a) => a.type === "match");
  const aiReportArticles = articles.filter((a) => a.type === "ai_report");
  const previewArticles = articles.filter((a) => a.type === "matchday_preview");
  const roundArticles = articles.filter((a) => a.type === "round_results").slice(0, 1);
  const roundSummaryArticles = articles.filter((a) => a.type === "round_summary");
  const standingArticles = articles.filter((a) => a.type === "standing");
  const promotionArticles = articles.filter((a) => a.type === "promotion");
  const transferArticles = articles.filter((a) =>
    ["transfer", "celebrity_arrival", "celebrity_signing"].includes(a.type),
  );
  const interviewArticles = articles.filter((a) => a.type === "interview");
  // Kolo NEJNOVĚJŠÍHO rozhovoru (articles jsou z API seřazené dle data DESC), ne Math.max(gameWeek).
  // Po přeházení rozpisu (dohrávka) má aktuální nadcházející kolo nižší číslo než už odehrané kolo —
  // Math.max by ukázal staré kolo a schoval čerstvé rozhovory pro nejbližší zápas.
  const latestInterviewWeek = interviewArticles.length > 0
    ? ((interviewArticles[0] as any).gameWeek ?? 0)
    : null;
  const currentWeekInterviews = latestInterviewWeek != null && latestInterviewWeek > 0
    ? interviewArticles.filter((a) => (a as any).gameWeek === latestInterviewWeek)
    : interviewArticles;
  const ultrasReports = articles.filter((a) => a.type === "ultras_report");
  // Pozápasové rozhovory — vlastní rubrika, jinak by splynuly s předzápasovými.
  const postMatchArticles = articles.filter((a) => a.type === "post_match_interview");
  // Rozhovory s hráči — nejnovější kolo (stejná logika jako u rozhovorů s trenéry)
  const playerInterviewArticles = articles.filter((a) => a.type === "player_interview");
  const latestPlayerIvWeek = playerInterviewArticles.length > 0
    ? ((playerInterviewArticles[0] as any).gameWeek ?? 0)
    : null;
  const currentPlayerInterviews = latestPlayerIvWeek != null && latestPlayerIvWeek > 0
    ? playerInterviewArticles.filter((a) => (a as any).gameWeek === latestPlayerIvWeek)
    : playerInterviewArticles;
  // Hráč a trenér kola má VLASTNÍ pevnou rubriku, proto nesoutěží o lead ani secondary.
  // Dřív se o oba sloty přetahoval s ostatními typy, a protože je zároveň vyloučený
  // z drobných zpráv, po prvním zápisu grémia (ten má v secondary přednost a nikdy
  // nezestárne) zmizel ze stránky nadobro.
  const roundSummaryStory = roundSummaryArticles[0] ?? null;
  // Lead story = nejnovější kandidát napříč typy (preview kolem zápasu vyhraje nad starým reportem).
  // standing je dynamicky generovaný se současným časem, proto zůstává až jako poslední fallback.
  // Zasedání grémia je událost soutěže, ne drobná zpráva — zvolené vedení
  // patří nad ohyb, ne do dvousloupcové patičky vedle inzerce.
  const gremiumArticles = articles.filter((a) => a.type === "governance_minutes");
  const openerArticles = articles.filter((a) => a.type === "season_opener");
  const wrapArticles = articles.filter((a) => a.type === "season_wrap");
  // Reportáž z okresní akce (pouť, bál…) je tři dny nahoře nad úvodníkem, pak spadne do drobných zpráv.
  // Dřív rovnou končila v drobných zprávách na konci listu a nikdo ji nenašel; týden nahoře byl moc dlouho.
  // Reportáž z vánočního turnaje O zlatého kapra vychází na Nový rok a má stejné místo.
  const districtEventStory = articles.find(
    (a) => (a.type === "golden_carp" || a.type === "district_event") && Date.now() - new Date(a.date).getTime() < 3 * 24 * 3600 * 1000,
  ) ?? null;
  // Pohárové kolo: vlastní rubrika nahoře na tři dny, pak spadne do drobných zpráv.
  const cupStory = articles.find(
    (a) => a.type === "cup_round" && Date.now() - new Date(a.date).getTime() < 3 * 24 * 3600 * 1000,
  ) ?? null;
  // Svatba v kabině: vlastní rubrika Ze života klubů na deset dní. Článek nese v body JSON s fotkou,
  // do drobných zpráv proto nepatří nikdy (vypsal by se surový JSON).
  const weddingArticles = articles
    .filter((a) => a.type === "club_wedding" && Date.now() - new Date(a.date).getTime() < 10 * 24 * 3600 * 1000)
    .slice(0, 2);
  // Zpravodaj zjistil: za kým jezdí cizí skauti. Taky JSON v body. Odkaz ze SMS od Redakce článek najde, i když ho trenér otevře až za dva týdny.
  const linkedArticleId = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("article");
  const investigationArticles = articles
    .filter((a) => a.type === "scout_investigation"
      && (a.id === linkedArticleId || Date.now() - new Date(a.date).getTime() < 10 * 24 * 3600 * 1000))
    .slice(0, 2);
  // Liga veteránů: po kole článek o výběru téhle ligy, na konci jeden společný. Taky JSON v body.
  const veteranArticles = articles
    .filter((a) => a.type === "veterans"
      && (a.id === linkedArticleId || Date.now() - new Date(a.date).getTime() < 7 * 24 * 3600 * 1000))
    .slice(0, 2);
  const leadStory = [openerArticles[0], gremiumArticles[0], previewArticles[0], aiReportArticles[0], matchArticles[0]]
    .filter(Boolean)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0]
    || standingArticles[0]
    || articles.find((a) => !["ultras_report", "round_summary", "club_wedding", "scout_investigation", "veterans"].includes(a.type) && a.id !== districtEventStory?.id && a.id !== cupStory?.id);
  // Druhý hlavní článek — kolem přelomu sezóny je to ohlédnutí za sezónou (season_wrap),
  // jinak ai_report (podle toho, co není lead).
  const secondaryStory =
    (gremiumArticles[0] && gremiumArticles[0].id !== leadStory?.id ? gremiumArticles[0] : null)
    ?? (wrapArticles[0] && wrapArticles[0].id !== leadStory?.id ? wrapArticles[0] : null)
    ?? (aiReportArticles[0] && aiReportArticles[0].id !== leadStory?.id ? aiReportArticles[0] : null);
  // Ostatní drobnosti — bez typů z hlavních sekcí a bez duplicit s lead/secondary (podle id)
  const otherArticles = articles.filter(
    (a) => !["match", "round_results", "round_summary", "standing", "ai_report", "matchday_preview", "promotion", "transfer", "celebrity_arrival", "celebrity_signing", "interview", "player_interview", "post_match_interview", "ultras_report", "governance_minutes", "club_wedding", "scout_investigation", "veterans"].includes(a.type)
      && a.id !== leadStory?.id && a.id !== secondaryStory?.id && a.id !== districtEventStory?.id && a.id !== cupStory?.id,
  );
  // Zasedání zastupitelstva (obce soutěže zasedají jednou za měsíc ve stejný večer): vlastní obecní rubrika,
  // každá obec zvlášť, ať odkaz ze SMS od Redakce najde svůj článek.
  const councilStories = articles.filter((a) => a.type === "village_council" && a.id !== leadStory?.id && a.id !== secondaryStory?.id).slice(0, 10);
  const miscArticles = otherArticles.filter((a) => a.type !== "village_council");

  const today = new Date().toLocaleDateString("cs", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const selectedLeague = selectedLeagueId && selectedLeagueId !== DISTRICT ? allLeagues.find(l => l.id === selectedLeagueId) : null;
  const district = selectedLeague ? (selectedLeague.district || "Praha") : (team.district || "");
  const newspaperName = district === "Praha" ? "Pražský Zpravodaj" : `Okresní Zpravodaj`;

  // Číslo vydání = kolo, ke kterému se váže nejčerstvější článek z redakce.
  const vydani = articles.find((a) => (a as any).gameWeek)?.gameWeek ?? null;
  const rocnik = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][season - 1] ?? String(season);

  return (
    <div className="page-container">
      <InterviewInvites />

      {/* Výběr okresu — decentní, nad hlavičkou listu */}
      {allLeagues.length > 1 && (
        <div className="flex items-center gap-2 mb-3 text-sm">
          <span className="text-muted">Zobrazit zpravodaj:</span>
          <select
            value={selectedLeagueId ?? "own"}
            onChange={(e) => handleLeagueChange(e.target.value)}
            className="bg-transparent border-b border-ink/30 px-1 py-0.5 font-heading font-bold focus:outline-none focus:border-ink"
          >
            <option value="own">Moje soutěž</option>
            {team?.district && allLeagues.filter((l) => l.district === team.district).length > 1 && (
              <option value={DISTRICT}>Celý okres {team.district}</option>
            )}
            {allLeagues.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        </div>
      )}

      {/* ═══ Hlavička listu ═══ */}
      <header className="np-dvojlinka pt-2">
        <div className="flex items-end justify-between text-micro uppercase tracking-[0.2em] text-muted">
          <span>{district}</span>
          <span>Ročník {rocnik}{vydani ? ` · číslo ${vydani}` : ""}</span>
        </div>
        <h1
          className="np-titulek text-center text-[2.1rem] sm:text-5xl my-1.5"
          style={{ fontVariant: "small-caps" }}
        >
          {newspaperName}
        </h1>
        <div className="flex items-center justify-between text-micro text-muted border-t border-ink/20 pt-1">
          <span>{today}</span>
          <span className="italic hidden sm:inline">
            Nezávislé noviny {district === "Praha" ? "pražského" : "okresního"} fotbalu
          </span>
          <span className="uppercase tracking-widest text-micro">Zdarma</span>
        </div>
      </header>
      <div className="np-dvojlinka mt-0.5 mb-6" />

      {articles.length === 0 ? (
        <div className="text-center text-muted py-16 italic np-text">
          Redakce zatím nemá žádné zprávy. Odehraj první zápas a noviny se rozjedou!
        </div>
      ) : (
        <div className="space-y-8">

          {/* ═══ Z okresu: reportáž z okresní akce, první věc na listu ═══ */}
          {districtEventStory && (
            <section id={`news-${districtEventStory.id}`} className="border-b border-ink/20 pb-6">
              <Kicker>{rubrikaProTyp(districtEventStory.type)}</Kicker>
              <h2 className="np-titulek text-3xl sm:text-[2.6rem] text-center mb-3">
                <LeagueTag a={districtEventStory} />{districtEventStory.headline}
              </h2>
              {/* Krátká zpráva (král plesu) by se ve sloupcích rozsypala na půlky slov. */}
              <div className={districtEventStory.body.length > 400
                ? "np-text np-sloupce np-sloupce-3 np-iniciala text-[15px] mt-3"
                : "np-text text-[15px] mt-3 max-w-2xl mx-auto"}>
                <NovinoveOdstavce body={districtEventStory.body} />
              </div>
              <div className="flex items-center justify-center gap-3 mt-4">
                <span className="text-micro text-muted italic">{timeAgo(districtEventStory.date)}</span>
                <ShareButton articleId={districtEventStory.id} />
              </div>
            </section>
          )}

          {/* ═══ Pohár: výsledky dohraného kola ═══ */}
          {cupStory && (
            <section id={`news-${cupStory.id}`} className="border-b border-ink/20 pb-6">
              <Kicker>{rubrikaProTyp(cupStory.type)}</Kicker>
              <h2 className="np-titulek text-2xl sm:text-3xl text-center mb-3">{cupStory.headline}</h2>
              <div className="np-text np-sloupce np-sloupce-2 text-[15px] mt-3">
                <NovinoveOdstavce body={cupStory.body} />
              </div>
              <div className="flex items-center justify-center gap-3 mt-4">
                <span className="text-micro text-muted italic">{timeAgo(cupStory.date)}</span>
                <ShareButton articleId={cupStory.id} />
              </div>
            </section>
          )}

          {/* ═══ Úvodník + placená propagace ═══ */}
          {leadStory && (
            <section className="grid grid-cols-1 lg:grid-cols-[1fr_260px] gap-7">
              <article id={`news-${leadStory.id}`}>
                <ArticleWrapper article={leadStory}>
                  <div>
                    <Kicker>{rubrikaProTyp(leadStory.type)}</Kicker>
                    <h2 className="np-titulek text-3xl sm:text-[2.6rem] text-center mb-3">
                      <LeagueTag a={leadStory} />{leadStory.headline}
                    </h2>
                    <Podpis clanek={leadStory} stred />
                    <div className="np-text np-sloupce np-sloupce-3 np-iniciala text-[15px] mt-3">
                      <NovinoveOdstavce body={leadStory.body} />
                    </div>
                  </div>
                </ArticleWrapper>
              </article>

              {promotionArticles.length > 0 && (
                <aside className="lg:border-l lg:border-ink/15 lg:pl-6">
                  <div className="sticky top-4">
                    <div className="text-center border-y border-ink/25 py-1 mb-3">
                      <span className="font-heading font-[900] text-micro uppercase tracking-[0.2em]">
                        Placená propagace
                      </span>
                    </div>
                    <div className="divide-y divide-ink/10">
                      {promotionArticles.slice(0, 3).map((p) => (
                        <div key={p.id} id={`news-${p.id}`} className="py-3 first:pt-0">
                          <h4 className="np-titulek text-base mb-1.5"><LeagueTag a={p} />{p.headline}</h4>
                          <p className="np-text text-[13px] whitespace-pre-line">{p.body}</p>
                          <div className="flex items-center justify-between mt-2">
                            <span className="text-micro text-muted italic">{timeAgo(p.date)}</span>
                            <ShareButton articleId={p.id} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </aside>
              )}
            </section>
          )}

          {/* ═══ Druhý hlavní článek ═══ */}
          {secondaryStory && (
            <section id={`news-${secondaryStory.id}`} className="border-t border-ink/20 pt-6">
              <Kicker>{rubrikaProTyp(secondaryStory.type)}</Kicker>
              <h2 className="np-titulek text-2xl sm:text-3xl text-center mb-2"><LeagueTag a={secondaryStory} />{secondaryStory.headline}</h2>
              <Podpis clanek={secondaryStory} stred />
              <div className="np-text np-sloupce np-sloupce-2 text-[15px] mt-3">
                <NovinoveOdstavce body={secondaryStory.body} />
              </div>
            </section>
          )}

          {/* ═══ Hráč a trenér kola — vlastní rubrika, ať ji nepřebije jiný článek ═══ */}
          {roundSummaryStory && (
            <section id={`news-${roundSummaryStory.id}`} className="border-t border-ink/20 pt-6">
              <Kicker>🏆 Hráč a trenér kola</Kicker>
              <h2 className="np-titulek text-2xl sm:text-3xl text-center mb-2"><LeagueTag a={roundSummaryStory} />{roundSummaryStory.headline}</h2>
              <Podpis clanek={roundSummaryStory} stred />
              <div className="np-text np-sloupce np-sloupce-2 text-[15px] mt-3">
                <NovinoveOdstavce body={roundSummaryStory.body} />
              </div>
              <div className="flex items-center justify-center gap-3 mt-4">
                <span className="text-micro text-muted italic">{timeAgo(roundSummaryStory.date)}</span>
                <ShareButton articleId={roundSummaryStory.id} />
              </div>
            </section>
          )}

          {/* ═══ Liga veteránů: jak hrál výběr ligy ═══ */}
          {veteranArticles.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>{rubrikaProTyp("veterans")}</Kicker>
              <div className="divide-y divide-ink/10">
                {veteranArticles.map((a) => <VeteranStory key={a.id} article={a} />)}
              </div>
            </section>
          )}

          {/* ═══ Zpravodaj zjistil: kam jezdí cizí skauti ═══ */}
          {investigationArticles.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>{rubrikaProTyp("scout_investigation")}</Kicker>
              <div className="divide-y divide-ink/10">
                {investigationArticles.map((a) => <ScoutInvestigation key={a.id} article={a} />)}
              </div>
            </section>
          )}

          {/* ═══ Ze života klubů: svatba v kabině ═══ */}
          {weddingArticles.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>{rubrikaProTyp("club_wedding")}</Kicker>
              <div className="divide-y divide-ink/10">
                {weddingArticles.map((a) => <WeddingStory key={a.id} article={a} />)}
              </div>
            </section>
          )}

          {/* ═══ Prales Ultras ═══ */}
          {ultrasReports.map((ur) => (
            <section key={ur.id} id={`news-${ur.id}`} className="border-t border-ink/20 pt-6">
              <Kicker>🔥 Prales Ultras</Kicker>
              <h2 className="np-titulek text-2xl sm:text-3xl text-center mb-2"><LeagueTag a={ur} />{ur.headline}</h2>
              <Podpis clanek={ur} stred />
              <div className="np-text np-sloupce np-sloupce-2 text-[15px] mt-3">
                <NovinoveOdstavce body={ur.body} />
              </div>
              {ur.photos && ur.photos.length > 0 && (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-4 mt-5">
                  {ur.photos.map((ph) => (
                    <figure key={ph.teamId}>
                      {ph.photoId ? (
                        // Fotka fanoušků s plachtou od AI, nápis je namalovaný přímo na látce.
                        <img
                          src={`${API_BASE}/api/ultras-photos/${ph.photoId}`}
                          alt={`Kotel ${ph.teamName} s plachtou „${ph.ultrasText}“`}
                          width={1024}
                          height={640}
                          className="w-full h-auto border border-ink/25"
                          loading="lazy"
                        />
                      ) : (
                        <img
                          src={`/kotel-foto?text=${encodeURIComponent(ph.ultrasText)}&bg=${encodeURIComponent(ph.bannerColor)}&fg=${encodeURIComponent(ph.textColor)}&p=${encodeURIComponent(ph.bannerColor)}&s=${encodeURIComponent(ph.textColor)}&lvl=${encodeURIComponent(String(ph.level))}&att=${encodeURIComponent(String(ph.attendance))}&team=${encodeURIComponent(ph.teamName)}&cap=${encodeURIComponent(ph.caption)}`}
                          alt={`Kotel ${ph.teamName}`}
                          width={1200}
                          height={630}
                          className="w-full h-auto border border-ink/25"
                          loading="lazy"
                        />
                      )}
                      {/* U kreslené plachty jsou jméno i počet diváků vypálené v obrázku, u fotky je doplní popisek
                          (kromě nejnavštívenějšího kotle, ten má diváky v popisku už od reportu). */}
                      <figcaption className="text-micro text-muted mt-1 leading-snug">
                        <EntityLink type="team" id={ph.teamId} className="font-heading font-bold text-ink">
                          {ph.teamName}
                        </EntityLink>
                        {" "}{ph.caption}
                        {ph.photoId && !ph.caption.includes("divák") && <>{" · "}{ph.attendance.toLocaleString("cs")} diváků</>}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-center gap-3 mt-4">
                <span className="text-micro text-muted italic">{timeAgo(ur.date)}</span>
                <ShareButton articleId={ur.id} />
              </div>
            </section>
          ))}

          {/* ═══ Rozhovorové rubriky ═══
              Pořadí není pevné, nahoru jde ta, ve které vyšel nejčerstvější
              článek. Natvrdo dané pořadí znamenalo, že po kole bez pozápasových
              rozhovorů viselo nad čerstvými rozhovory kola staré vydání. */}
          {[
            { klic: "po-zapase", datum: postMatchArticles[0]?.date, node: postMatchArticles.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>🗣️ {postMatchArticles.length === 1 ? "Po zápase" : "Ohlasy po zápase"}</Kicker>
              <div className="divide-y divide-ink/10">
                {postMatchArticles.map((iv) => {
                  let meta: {
                    managerName?: string; managerAvatar?: Record<string, unknown> | null; teamName?: string;
                    article?: string; refereeName?: string; refereeId?: string; teamId?: string;
                    incidentText?: string;
                  } = {};
                  try { meta = JSON.parse(iv.body); } catch (e) { console.error("parse pozápasového rozhovoru:", e); meta = {}; }
                  return (
                    <Rozhovor
                      key={iv.id}
                      clanek={iv}
                      jmeno={meta.managerName ?? "Trenér"}
                      role="Trenér"
                      tym={meta.teamName}
                      avatar={meta.managerAvatar}
                      jmenoHref={(meta.teamId ?? iv.teamId) ? `/manazer/${meta.teamId ?? iv.teamId}` : undefined}
                      text={meta.article ?? iv.body}
                      poznamka={meta.refereeName ? `Rozhodčí ${meta.refereeName}${meta.incidentText ? ", sporná situace v zápase" : ""}` : undefined}
                      poznamkaHref={meta.refereeId ? `/rozhodci/${meta.refereeId}` : undefined}
                    />
                  );
                })}
              </div>
            </section>
          ) },
            { klic: "treneri", datum: currentWeekInterviews[0]?.date, node: currentWeekInterviews.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>🎙️ {currentWeekInterviews.length === 1 ? "Rozhovor kola" : "Rozhovory kola"}</Kicker>
              <div className="divide-y divide-ink/10">
                {currentWeekInterviews.map((iv) => {
                  let meta: {
                    managerName?: string; managerAvatar?: Record<string, unknown> | null; teamName?: string;
                    article?: string; vztah?: { popis: string; sentiment: number; dopad?: string };
                  } = {};
                  try { meta = JSON.parse(iv.body); } catch (e) { console.error("parse rozhovoru trenéra:", e); meta = {}; }
                  return (
                    <Rozhovor
                      key={iv.id}
                      clanek={iv}
                      jmeno={meta.managerName ?? "Trenér"}
                      role="Trenér"
                      tym={meta.teamName}
                      avatar={meta.managerAvatar}
                      jmenoHref={iv.teamId ? `/manazer/${iv.teamId}` : undefined}
                      text={meta.article ?? iv.body}
                      poznamka={meta.vztah ? `${meta.vztah.popis}${meta.vztah.dopad ? `, ${meta.vztah.dopad}` : ""}` : undefined}
                    />
                  );
                })}
              </div>
            </section>
          ) },
            { klic: "hraci", datum: currentPlayerInterviews[0]?.date, node: currentPlayerInterviews.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>🎤 {currentPlayerInterviews.length === 1 ? "Rozhovor s hráčem" : "Rozhovory s hráči"}</Kicker>
              <div className="divide-y divide-ink/10">
                {currentPlayerInterviews.map((iv) => {
                  let meta: {
                    playerId?: string; playerName?: string; playerAvatar?: Record<string, unknown> | null;
                    position?: string; teamName?: string; article?: string; mood?: string; effectNote?: string;
                  } = {};
                  try { meta = JSON.parse(iv.body); } catch (e) { console.error("parse rozhovoru hráče:", e); meta = {}; }
                  return (
                    <Rozhovor
                      key={iv.id}
                      clanek={iv}
                      jmeno={meta.playerName ?? "Hráč"}
                      jmenoId={meta.playerId}
                      role={meta.position}
                      tym={meta.teamName}
                      avatar={meta.playerAvatar}
                      text={meta.article ?? iv.body}
                      poznamka={meta.effectNote}
                    />
                  );
                })}
              </div>
            </section>
          ) },
          ]
            .filter((r) => r.node)
            .sort((a, b) => new Date(b.datum ?? 0).getTime() - new Date(a.datum ?? 0).getTime())
            .map((r) => <Fragment key={r.klic}>{r.node}</Fragment>)}

          {/* ═══ Ze zastupitelstva: obecní peníze pro spolky ═══ */}
          {councilStories.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>{rubrikaProTyp("village_council")}</Kicker>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8">
                {councilStories.map((a) => (
                  <article key={a.id} id={`news-${a.id}`} className="py-4 border-b border-ink/10 min-w-0">
                    <h3 className="np-titulek text-xl sm:text-2xl mb-2"><LeagueTag a={a} />{a.headline}</h3>
                    <div className="np-text text-[15px]">
                      <NovinoveOdstavce body={a.body} />
                    </div>
                    <div className="flex items-center gap-3 mt-3">
                      <span className="text-micro text-muted italic">{timeAgo(a.date)}</span>
                      <ShareButton articleId={a.id} />
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* ═══ Přestupy — krátké zprávy ve sloupcích ═══ */}
          {transferArticles.length > 0 && (
            <section className="border-t border-ink/20 pt-6">
              <Kicker>🤝 Přestupy a spekulace</Kicker>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6">
                {transferArticles.slice(0, 9).map((t) => (
                  <div key={t.id} id={`news-${t.id}`} className="py-3 border-b border-ink/10">
                    <h4 className="np-titulek text-[15px] mb-1"><LeagueTag a={t} />{t.headline}</h4>
                    <p className="np-text text-[13px] line-clamp-3">{t.body}</p>
                    <div className="flex items-center justify-between mt-1.5">
                      <span className="text-micro text-muted italic">{timeAgo(t.date)}</span>
                      <ShareButton articleId={t.id} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ═══ Spodek listu — výsledky kola a drobné zprávy ═══ */}
          {(roundArticles.length > 0 || miscArticles.length > 0) && (
            <div className="border-t border-ink/20 pt-6">

              <div className="space-y-7 min-w-0">
                {/* Výsledky kola */}
                {roundArticles.map((article) => (
                  <section key={article.id}>
                    <Kicker><LeagueTag a={article} />⚽ {article.headline}</Kicker>
                    <RoundResults body={article.body} />
                    <div className="text-micro text-muted italic mt-2">{timeAgo(article.date)}</div>
                  </section>
                ))}

                {/* Drobné zprávy */}
                {miscArticles.length > 0 && (
                  <section>
                    <Kicker>📰 Další zprávy</Kicker>
                    <div className="np-sloupce np-sloupce-2">
                      {miscArticles.map((article) => (
                        <ArticleWrapper key={article.id} article={article}>
                          <div id={`news-${article.id}`} className="pb-3 mb-3 border-b border-ink/10 break-inside-avoid-column">
                            <h4 className="np-titulek text-[15px] mb-1">
                              <LeagueTag a={article} /><span className="mr-1">{article.icon}</span>{article.headline}
                            </h4>
                            <p className="np-text text-[13px]">{article.body}</p>
                            <div className="flex items-center justify-between mt-1">
                              <span className="text-micro text-muted italic">{timeAgo(article.date)}</span>
                              <ShareButton articleId={article.id} />
                            </div>
                          </div>
                        </ArticleWrapper>
                      ))}
                    </div>
                  </section>
                )}
              </div>

            </div>
          )}

          {/* ═══ Placená inzerce ═══ */}
          {!isOtherLeague && <section className="np-dvojlinka pt-4">
            <div className="np-titulek text-center text-lg tracking-[0.15em]" style={{ fontVariant: "small-caps" }}>
              Placená inzerce
            </div>
            <div className="text-micro text-muted text-center mb-4 italic">Inzerát: {adCost} Kč · Platnost 14 dní</div>

            {classifieds.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 mb-4">
                {classifieds.map((ad) => (
                  <div key={ad.id} className="py-3 border-b border-ink/15 relative group">
                    <div className="text-micro uppercase tracking-wider text-muted font-heading font-bold mb-1">
                      {ad.categoryIcon} {ad.categoryLabel}
                    </div>
                    <p className="np-text text-[13px] mb-1.5">{ad.message}</p>
                    <div className="flex items-center justify-between text-micro text-muted italic">
                      <span>{ad.teamName}</span>
                      <span>{timeAgo(ad.createdAt)}</span>
                    </div>
                    {ad.isOwn && (
                      <button onClick={() => deleteAd(ad.id)}
                        className="absolute top-2 right-0 w-5 h-5 text-card-red text-xs opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Smazat inzerát">&#10005;</button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center text-muted text-sm italic mb-4 py-3">
                Zatím žádné inzeráty. Buďte první!
              </div>
            )}

            {!showAdForm ? (
              <div className="text-center">
                <button onClick={() => setShowAdForm(true)}
                  className="text-sm font-heading font-bold border border-ink/40 px-4 py-1.5 hover:bg-ink hover:text-paper transition-colors">
                  + Podat inzerát ({adCost} Kč)
                </button>
              </div>
            ) : (
              <div className="max-w-lg mx-auto border border-ink/25 p-4">
                <div className="font-heading font-bold text-sm mb-3">Nový inzerát</div>

                <div className="flex gap-2 flex-wrap mb-3">
                  {categories.map((cat) => (
                    <button key={cat.key} onClick={() => setAdCategory(cat.key)}
                      className={`text-xs px-2.5 py-1 font-heading font-bold border transition-colors ${
                        adCategory === cat.key ? "bg-ink text-paper border-ink" : "border-ink/25 text-muted hover:border-ink/50"
                      }`}>
                      {cat.icon} {cat.label}
                    </button>
                  ))}
                </div>

                <textarea
                  value={adMessage}
                  onChange={(e) => setAdMessage(e.target.value)}
                  placeholder="Např.: Hledáme brankáře do okresního přeboru. Kontakt: 777 123 456"
                  className="w-full border border-ink/25 p-3 text-sm resize-none bg-transparent focus:outline-none focus:border-ink transition-colors"
                  rows={3}
                  maxLength={200}
                />
                <div className="flex items-center justify-between mt-2">
                  <span className="text-micro text-muted">{adMessage.length}/200 znaků</span>
                  <span className="text-micro text-muted">Cena: <span className="font-heading font-bold">{adCost} Kč</span> z rozpočtu</span>
                </div>

                {adError && <div className="text-xs text-card-red mt-2">{adError}</div>}

                <div className="flex gap-2 mt-3">
                  <button onClick={() => { setShowAdForm(false); setAdError(""); }}
                    className="flex-1 text-sm py-2 text-muted hover:text-ink transition-colors">
                    Zrušit
                  </button>
                  <button onClick={submitAd} disabled={adSubmitting || adMessage.trim().length < 5}
                    className="flex-1 text-sm py-2 font-heading font-bold text-paper bg-ink hover:bg-ink-light disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                    {adSubmitting ? "Odesílám..." : `Zaplatit a zveřejnit (${adCost} Kč)`}
                  </button>
                </div>
              </div>
            )}
          </section>}

          {/* ═══ Tiráž — kdo ten list píše ═══ */}
          {redakce.length > 0 && (
            <section className="border-t border-ink/20 pt-6 mt-6">
              {/* Bez skloňování názvu listu — „Redakce Pražský Zpravodaju" nedopadlo dobře. */}
              <Kicker>✒️ Redakce</Kicker>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {redakce.map((r) => (
                  <Link
                    key={r.id}
                    href={`/redakce/${r.id}`}
                    className="flex items-start gap-2 group"
                  >
                    {r.avatar && (
                      <FaceAvatar faceConfig={r.avatar} size={44} className="border border-ink/30 bg-white shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-heading font-bold text-ink group-hover:underline underline-offset-2">
                        {r.firstName} {r.lastName}
                      </div>
                      <div className="text-xs text-muted">{STYL_POPIS[r.style] ?? "redakce"}</div>
                      {r.nickname && <div className="text-xs text-muted italic">„{r.nickname}"</div>}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

        </div>
      )}
    </div>
  );
}

/* ── Sub-components ── */

/** Hlavička rubriky — název sevřený vlasovými linkami přes celou šířku sloupce. */
function Kicker({ children }: { children: React.ReactNode }) {
  return <div className="np-rubrika">{children}</div>;
}

/**
 * Podpis pod článkem. Redakci zatím tvoří jeden anonymní pisatel — až budou
 * redaktoři s vlastními povahami, doplní se sem jméno s odkazem na profil.
 */
function Podpis({ clanek, stred = false }: { clanek: Article; stred?: boolean }) {
  const autor = clanek.journalist;
  return (
    <div className={`flex items-center gap-2 text-micro text-muted ${stred ? "justify-center" : ""}`}>
      {autor ? (
        <Link
          href={`/redakce/${autor.id}`}
          className="uppercase tracking-[0.12em] font-heading font-bold text-ink hover:underline underline-offset-2"
          title={`Profil redaktora: ${STYL_POPIS[autor.style] ?? "redakce"}`}
        >
          {autor.name}
        </Link>
      ) : (
        <span className="uppercase tracking-[0.15em] font-heading font-bold">Redakce</span>
      )}
      <span className="opacity-40">·</span>
      <span className="italic">{timeAgo(clanek.date)}</span>
      <span className="opacity-40">·</span>
      <ShareButton articleId={clanek.id} />
    </div>
  );
}

/**
 * Nejsilnější přímá řeč článku pro vytržený citát.
 *
 * Rovná uvozovka je zároveň otevírací i zavírací, takže se musí párovat podle
 * pořadí — hledání "od uvozovky k uvozovce" jinak chytí text MEZI dvěma citáty,
 * tedy autorskou větu, která obvykle končí dvojtečkou.
 */
function vytahnoutCitat(odstavce: string[]): string | undefined {
  const kandidati: string[] = [];
  for (const odst of odstavce) {
    for (const m of odst.matchAll(/„([^„""]+)[""]/g)) kandidati.push(m[1]);
    const casti = odst.split('"');
    for (let i = 1; i < casti.length; i += 2) kandidati.push(casti[i]);
  }
  return kandidati
    .map((c) => c.trim())
    .filter((c) => c.length >= 45 && c.length <= 165 && !c.endsWith(":"))
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * Rozhovor sázený jako ve sportovní příloze: velký portrét vlevo, který text
 * obtéká, pod ním popiska se jménem, první odstavec jako perex a nejsilnější
 * citát vytržený mezi linky. Společné pro trenéry i hráče.
 */
function Rozhovor({
  clanek, jmeno, jmenoId, jmenoHref, role, tym, avatar, text, poznamka, poznamkaHref,
}: {
  clanek: Article;
  jmeno: string;
  jmenoId?: string;
  /** Vlastní cíl odkazu pod jménem — trenér vede na svůj tým, hráč na profil. */
  jmenoHref?: string;
  role?: string;
  tym?: string;
  avatar?: Record<string, unknown> | null;
  text: string;
  poznamka?: string;
  poznamkaHref?: string;
}) {
  const odstavce = text.split("\n").filter(Boolean);
  const maAvatar = avatar && Object.keys(avatar).length > 0;

  // Perex tučně jen když je krátký; jinak by svítil tučně celý sloupec.
  const maPerex = (odstavce[0]?.length ?? 0) < 260;
  const citat = vytahnoutCitat(odstavce.slice(1));

  return (
    <article id={`news-${clanek.id}`} className="py-6 first:pt-0">
      <h3 className="np-titulek text-2xl sm:text-[1.75rem] mb-2"><LeagueTag a={clanek} />{clanek.headline}</h3>
      <div className="flex items-center gap-2 mb-4 pb-2 border-b border-ink/10">
        <span className="text-micro uppercase tracking-[0.15em] font-heading font-bold text-muted">
          Rozhovor
        </span>
        <div className="ml-auto"><Podpis clanek={clanek} /></div>
      </div>

      <div className="np-text np-sloupce np-sloupce-2 text-[15px]">
        {maAvatar && (
          <figure className="np-portret">
            <FaceAvatar faceConfig={avatar} size={118} className="border border-ink/40 bg-white" />
            <figcaption className="text-micro leading-tight mt-1 not-italic border-t border-ink/20 pt-1">
              {jmenoId ? (
                <EntityLink type="player" id={jmenoId} className="font-heading font-bold text-ink">{jmeno}</EntityLink>
              ) : jmenoHref ? (
                <Link href={jmenoHref} className="entity-link font-heading font-bold text-ink">{jmeno}</Link>
              ) : (
                <span className="font-heading font-bold text-ink">{jmeno}</span>
              )}
              {(role || tym) && (
                <span className="block text-muted">{[role, tym].filter(Boolean).join(" · ")}</span>
              )}
            </figcaption>
          </figure>
        )}

        {odstavce.map((p, i) => (
          <Fragment key={i}>
            <p className={i === 0 && maPerex ? "np-perex" : undefined}>{p}</p>
            {citat && i === 0 && <blockquote className="np-citat">„{citat}“</blockquote>}
          </Fragment>
        ))}
      </div>

      {poznamka && (
        <div className="mt-3">
          <span className="text-micro font-heading font-bold uppercase tracking-wider text-muted border-l-2 border-ink/30 pl-2">
            🧱 {poznamkaHref ? (
              <Link href={poznamkaHref} className="entity-link">{poznamka}</Link>
            ) : poznamka}
          </span>
        </div>
      )}
    </article>
  );
}

/** Jak se který styl redaktora popisuje čtenáři. */
const STYL_POPIS: Record<string, string> = {
  bulvar: "bulvární pero redakce",
  seriozni: "seriózní pero redakce",
  vycurany: "vyčůrané pero redakce",
  patriot: "srdcař okresního fotbalu",
};

/** Název rubriky podle typu článku — co je v novinách za škatulkou. */
function rubrikaProTyp(type: string): string {
  switch (type) {
    case "matchday_preview": return "Před zápasem";
    case "round_summary": return "🏆 Hráč a trenér kola";
    case "season_opener": return "🎺 Otevírák sezóny";
    case "season_wrap": return "📜 Ohlédnutí za sezónou";
    case "league_movement": return "Postupy a sestupy";
    case "ai_report": return "Komentář kola";
    case "match": return "Zápasová zpráva";
    case "standing": return "Tabulka";
    case "district_event": return "🎉 Z okresu";
    case "cup_round": return "🏆 Pohár";
    case "golden_carp": return "🐟 O zlatého kapra";
    case "season_yearbook": return "📖 Ročenka";
    case "club_wedding": return "💍 Ze života klubů";
    case "scout_investigation": return "🕵️ Zpravodaj zjistil";
    case "veterans": return "👴 Liga veteránů";
    case "village_council": return "🏛️ Ze zastupitelstva";
    default: return "Aktualita";
  }
}

/**
 * Zpráva o svatbě hráče (weddings/ v API). V `body` je JSON: text článku, ženich a svatební
 * fotka od AI (`photos/<id>.jpg`, veřejná přes /api/player-photos/:id jako fotky ve zprávách).
 */
function WeddingStory({ article }: { article: Article }) {
  let meta: { article?: string; playerId?: string; playerName?: string; teamName?: string; photoKey?: string; photoAlt?: string } = {};
  try {
    meta = JSON.parse(article.body);
  } catch (e) {
    console.error("parse zprávy o svatbě:", e);
  }
  const photoId = meta.photoKey ? /^photos\/([0-9a-f-]{36})\.jpg$/.exec(meta.photoKey)?.[1] : undefined;
  return (
    <article id={`news-${article.id}`} className="py-5 first:pt-0">
      <h3 className="np-titulek text-2xl sm:text-[1.75rem] text-center mb-2"><LeagueTag a={article} />{article.headline}</h3>
      <Podpis clanek={article} stred />
      {photoId && (
        <figure className="mt-3">
          <img
            src={`${API_BASE}/api/player-photos/${photoId}`}
            alt={meta.photoAlt ?? "Svatba v sále"}
            width={1024}
            height={640}
            className="w-full h-auto border border-ink/25"
            loading="lazy"
          />
          {meta.photoAlt && <figcaption className="text-micro text-muted mt-1 leading-snug">{meta.photoAlt}</figcaption>}
        </figure>
      )}
      <div className="np-text np-sloupce np-sloupce-2 text-[15px] mt-3">
        <NovinoveOdstavce body={meta.article ?? ""} />
      </div>
      {meta.playerId && meta.playerName && (
        <p className="text-micro text-muted mt-2">
          Ženich:{" "}
          <EntityLink type="player" id={meta.playerId} className="font-heading font-bold text-ink">{meta.playerName}</EntityLink>
          {meta.teamName ? `, ${meta.teamName}` : ""}
        </p>
      )}
    </article>
  );
}

/** Za kterým hráčem jezdí cizí skauti (news/scout-investigation.ts v API). V `body` je JSON: text, hráč, jeho klub a kluby skautů. */
function ScoutInvestigation({ article }: { article: Article }) {
  let meta: { article?: string; playerId?: string; playerName?: string; teamId?: string; teamName?: string; scouts?: Array<{ teamId: string; teamName: string }> } = {};
  try {
    meta = JSON.parse(article.body);
  } catch (e) {
    console.error("parse článku o skautech:", e);
  }
  const scouts = meta.scouts ?? [];
  const link = "font-heading font-bold text-ink";
  return (
    <article id={`news-${article.id}`} className="py-5 first:pt-0">
      <h3 className="np-titulek text-2xl sm:text-[1.75rem] text-center mb-2"><LeagueTag a={article} />{article.headline}</h3>
      <Podpis clanek={article} stred />
      <div className="np-text np-sloupce np-sloupce-2 text-[15px] mt-3">
        <NovinoveOdstavce body={meta.article ?? ""} />
      </div>
      {meta.playerId && meta.teamId && (
        <p className="text-sm text-muted mt-2">
          Hráč:{" "}
          <EntityLink type="player" id={meta.playerId} className={link}>{meta.playerName}</EntityLink>
          {", "}
          <EntityLink type="team" id={meta.teamId} className={link}>{meta.teamName}</EntityLink>
          {scouts.length > 0 && <>. {scouts.length > 1 ? "Skauty poslaly kluby" : "Skauta poslal klub"} </>}
          {scouts.map((s, i) => (
            <span key={s.teamId}>
              {i > 0 && ", "}
              <EntityLink type="team" id={s.teamId} className={link}>{s.teamName}</EntityLink>
            </span>
          ))}
        </p>
      )}
    </article>
  );
}

/** Článek o Lize veteránů (veterans/news.ts v API). V `body` je JSON: text, zápas a hráči, o kterých text mluví. */
function VeteranStory({ article }: { article: Article }) {
  let meta: { article?: string; matchId?: string; players?: Array<{ id: string; name: string; teamId: string; teamName: string }> } = {};
  try {
    meta = JSON.parse(article.body);
  } catch (e) {
    console.error("parse článku o Lize veteránů:", e);
  }
  const players = meta.players ?? [];
  const link = "font-heading font-bold text-ink";
  return (
    <article id={`news-${article.id}`} className="py-5 first:pt-0">
      <h3 className="np-titulek text-2xl sm:text-[1.75rem] text-center mb-2"><LeagueTag a={article} />{article.headline}</h3>
      <Podpis clanek={article} stred />
      <div className="np-text np-sloupce np-sloupce-2 text-[15px] mt-3">
        <NovinoveOdstavce body={meta.article ?? ""} />
      </div>
      {players.length > 0 && (
        <p className="text-sm text-muted mt-2">
          {players.length > 1 ? "Hráči: " : "Hráč: "}
          {players.map((p, i) => (
            <span key={p.id}>
              {i > 0 && "; "}
              <EntityLink type="player" id={p.id} className={link}>{p.name}</EntityLink>
              {", "}
              <EntityLink type="team" id={p.teamId} className={link}>{p.teamName}</EntityLink>
            </span>
          ))}
        </p>
      )}
      <p className="text-sm mt-2">
        {meta.matchId && <><Link href={`/zapas/${meta.matchId}`} className="entity-link">Zápas</Link>{" · "}</>}
        <Link href="/veterani" className="entity-link">Liga veteránů</Link>
      </p>
    </article>
  );
}

function ArticleWrapper({ article, children }: { article: Article; children: React.ReactNode }) {
  if (article.type === "match") {
    return <Link href={`/zapas/${article.id}`} className="block">{children}</Link>;
  }
  return <div>{children}</div>;
}

function RoundResults({ body }: { body: string }) {
  // Match each result as "TeamA verb TeamB score" — handles dots in team names (1.FC, s.r.o.)
  const re = /(.+?)\s+(?:porazil|remizoval\s+s|zvítězil\s+nad)\s+(.+?)\s+(\d+:\d+)/g;
  const structured: Array<{ home: string; away: string; score: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    structured.push({ home: m[1].replace(/^\.\s*/, "").trim(), away: m[2].trim(), score: m[3] });
  }

  if (structured.length === 0) {
    return <p className="np-text text-sm">{body}</p>;
  }

  // Výsledková listina jako v tisku: dvojice oddělené vlasovou linkou, vítěz tučně.
  return (
    <div className="sm:columns-2 sm:gap-x-8">
      {structured.map((r, i) => {
        const [h, a] = r.score.split(":").map(Number);
        const isDraw = h === a;
        const homeWin = h > a;
        return (
          <div key={i} className="flex items-baseline text-sm py-1.5 border-b border-ink/10 break-inside-avoid-column">
            <span className={`flex-1 text-right truncate pr-2 ${homeWin ? "font-heading font-bold" : ""}`}>{r.home}</span>
            <span className={`font-heading font-bold text-[13px] tabular-nums min-w-[42px] text-center ${isDraw ? "text-muted" : "text-ink"}`}>
              {r.score}
            </span>
            <span className={`flex-1 truncate pl-2 ${!homeWin && !isDraw ? "font-heading font-bold" : ""}`}>{r.away}</span>
          </div>
        );
      })}
    </div>
  );
}
