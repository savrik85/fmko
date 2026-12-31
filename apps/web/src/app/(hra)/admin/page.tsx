"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useTeam } from "@/context/team-context";
import { apiFetch } from "@/lib/api";
import { pocet } from "@/lib/referee-info";
import { SectionLabel, Tabs, useTabParam } from "@/components/ui";
import { LeagueRequests } from "@/components/admin/league-requests";
import { PasswordResets } from "@/components/admin/password-resets";
import { AiCoachSection } from "./ai-coach-section";
import { DashboardSection } from "./dashboard-section";
import { SocialReportsSection } from "./social-reports-section";
import { BugReportsSection } from "./bug-reports-section";
import { BallSection } from "./ball-section";
import { VeteransSection } from "./veterans-section";
import { ChristmasWishesSection } from "./christmas-wishes-section";
import { ADMIN_TAB_KEYS, ADMIN_TABS, type AdminTab } from "./admin-tabs";

interface SeedTable { key: string; label: string; count: number; editable: boolean; districts?: string[] }
interface SeedRow { [key: string]: unknown }

/**
 * Potvrzení pro akce, které zasahují do hry ostatním lidem.
 *
 * Tahle tlačítka se dřív spouštěla na jedno kliknutí — u posunu dne dokonce
 * hned vedle neškodného „Refresh". Stačilo minout a posunul se herní den celé
 * hře; vrátit to jde jen přes Time Travel, což znamená vzít VŠEM hráčům
 * odehraný den. Totéž platí pro rozeslání zprávy všem nebo reset cizího hesla.
 */
function potvrd(nazev: string, dopad: string): boolean {
  return confirm(`${nazev}\n\n${dopad}\n\nTOHLE NEJDE VZÍT ZPĚT. Pokračovat?`);
}

/** Prostředí podle adresy API: na produkci musí být na první pohled vidět, kde člověk kliká. */
function environment(): { label: string; cls: string } {
  const api = process.env.NEXT_PUBLIC_API_URL ?? "";
  if (!api || api.includes("localhost")) return { label: "localhost", cls: "bg-gray-100 text-ink" };
  if (api.includes("test")) return { label: "testing", cls: "bg-gold-100 text-gold-700" };
  return { label: "produkce", cls: "bg-red-50 text-card-red" };
}

/**
 * Administrace v záložkách.
 *
 * Dřív to byla jedna stránka s dvanácti rozbalovacími sekcemi pod sebou. Po rozbalení
 * měla na mobilu přes dvacet tisíc pixelů a nejdůležitější věc, jestli hra běží, se
 * ztrácela mezi seed daty a tabulkou uživatelů. Teď je první záložka přehled (stav,
 * chyby a varování, AI trenéři) a zbytek je rozdělený podle toho, s čím se pracuje.
 */
export default function AdminPage() {
  const { isAdmin, teamId } = useTeam();
  // Bez paměti poslední záložky: administrace se má otevřít na přehledu, ten je smyslem první obrazovky.
  const [tab, setTab] = useTabParam<AdminTab>(ADMIN_TAB_KEYS, "tab");

  if (!isAdmin) {
    return <div className="page-container"><div className="card p-8 text-center text-card-red font-heading font-bold text-xl">Přístup odepřen</div></div>;
  }

  const env = environment();

  return (
    <div className="page-container space-y-3 pb-24">
      <div className="flex items-center justify-between gap-3">
        <SectionLabel>Administrace</SectionLabel>
        <span className={`text-sm font-heading font-bold px-2.5 py-1 rounded-soft ${env.cls}`}>{env.label}</span>
      </div>

      <div className="card p-1.5">
        <Tabs items={ADMIN_TABS} value={tab} onChange={setTab} ariaLabel="Části administrace" mobileIcons={false} />
      </div>

      {tab === "prehled" && <DashboardSection onOpenTab={setTab} />}

      {tab === "ai" && <AiCoachSection />}

      {tab === "hra" && (
        <div className="grid gap-3 lg:grid-cols-2 items-start">
          <GameTimeSection />
          <div className="space-y-3">
            <SeasonEndSection />
            <MunicipalElectionsSection />
            <BallSection />
            <VeteransSection />
          </div>
          <TournamentDrawSection />
          <TournamentInviteSection />
        </div>
      )}

      {tab === "lide" && (
        <div className="space-y-3">
          <PasswordResets />
          <LeagueRequests />
          <UserManagement />
          <div className="grid gap-3 lg:grid-cols-2 items-start">
            <BroadcastSection />
            <VotesAdmin />
          </div>
          <ClubLinksSection />
          <SocialReportsSection />
        </div>
      )}

      {tab === "hlaseni" && (
        <div className="space-y-3">
          <ChristmasWishesSection />
          <BugReportsSection />
        </div>
      )}

      {tab === "data" && (
        <div className="space-y-3">
          <TrhSection />
          <SeedDataSection />
          <div className="grid gap-3 lg:grid-cols-2 items-start">
            <div className="card p-4">
              <SectionLabel>ℹ️ Systém</SectionLabel>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="break-all"><span className="text-muted">Team ID:</span> <span className="font-mono">{teamId ?? "-"}</span></div>
                <div className="break-all"><span className="text-muted">API:</span> <span className="font-mono">{process.env.NEXT_PUBLIC_API_URL ?? "localhost:8787"}</span></div>
                <div><span className="text-muted">Prostředí:</span> <span className="font-mono">{env.label}</span></div>
                <div><span className="text-muted">Admin:</span> <span className="font-mono text-pitch-500">ano</span></div>
              </div>
            </div>
            <div className="card p-4">
              <SectionLabel>🗑️ Nebezpečné</SectionLabel>
              <div className="text-sm text-muted mb-3">
                Smazání všech herních dat jde jen přes příkazovou řádku (bash apps/api/scripts/wipe-game-data.sh), odsud ne.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Herní čas: posun dne, zápasový tick, konzole ── */

function GameTimeSection() {
  const { token } = useTeam();
  const [output, setOutput] = useState<string[]>([]);
  const [running, setRunning] = useState(false);

  const addLog = (msg: string) => setOutput((prev) => [...prev, `[${new Date().toLocaleTimeString("cs")}] ${msg}`]);

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

  const authH: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  const advanceDay = async () => {
    if (!potvrd(
      "Posunout herní den o 1 den dopředu?",
      "Proběhnou tréninky, finance a zprávy pro VŠECHNY týmy ve hře.",
    )) return;
    setRunning(true);
    addLog("Spouštím denní tick (posunutí dne, tréninky, zprávy)...");
    try {
      const res = await fetch(`${API}/api/game/advance-day`, { method: "POST", headers: { "Content-Type": "application/json", ...authH }, body: "{}" });
      const data = await res.json().catch((e) => { console.warn("odpověď admin akce není JSON:", e); return {}; });
      addLog(`Denní tick hotov: ${JSON.stringify(data).slice(0, 200)}`);
    } catch (e: any) { addLog(`CHYBA: ${e.message}`); }
    setRunning(false);
  };

  const runMatches = async () => {
    if (!potvrd(
      "Odsimulovat zápasové kolo?",
      "Odehrají se zápasy, zaúčtují se finance (vstupné, prémie) a rozešlou se notifikace hráčům.",
    )) return;
    setRunning(true);
    addLog("Spouštím zápasový tick (18:00 simulace)...");
    try {
      const res = await fetch(`${API}/api/game/run-matches`, { method: "POST", headers: { "Content-Type": "application/json", ...authH }, body: "{}" });
      const data = await res.json().catch((e) => { console.warn("odpověď admin akce není JSON:", e); return {}; });
      addLog(`Zápasový tick hotov: ${JSON.stringify(data).slice(0, 200)}`);
    } catch (e: any) { addLog(`CHYBA: ${e.message}`); }
    setRunning(false);
  };

  const advanceWeek = async () => {
    if (!potvrd(
      "Spustit 7 herních dní za sebou?",
      "Sedmkrát denní tick i zápasový tick. Největší zásah, jaký odsud jde udělat, trvá minuty a posune hru o týden.",
    )) return;
    setRunning(true);
    addLog("Spouštím 7 dní (denní tick + zápasový tick)...");
    for (let i = 0; i < 7; i++) {
      try {
        await fetch(`${API}/api/game/advance-day`, { method: "POST", headers: { "Content-Type": "application/json", ...authH }, body: "{}" });
        await fetch(`${API}/api/game/run-matches`, { method: "POST", headers: { "Content-Type": "application/json", ...authH }, body: "{}" });
        addLog(`Den ${i + 1}/7 hotov`);
      } catch (e: any) { addLog(`CHYBA den ${i + 1}: ${e.message}`); break; }
    }
    addLog("Týden hotov");
    setRunning(false);
  };

  return (
    <div className="card p-4">
      <SectionLabel>⏭️ Herní čas</SectionLabel>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={advanceDay} disabled={running}
          className="rounded-soft border border-line p-3 text-center hover:bg-gray-50 transition-colors disabled:opacity-50">
          <div className="text-2xl mb-1">⏭️</div>
          <div className="font-heading font-bold text-base">+1 den</div>
          <div className="text-sm text-muted">Denní tick</div>
        </button>
        <button onClick={runMatches} disabled={running}
          className="rounded-soft border border-line p-3 text-center hover:bg-gray-50 transition-colors disabled:opacity-50">
          <div className="text-2xl mb-1">⚽</div>
          <div className="font-heading font-bold text-base">Zápasy</div>
          <div className="text-sm text-muted">18:00 tick</div>
        </button>
        <button onClick={advanceWeek} disabled={running}
          className="rounded-soft border border-line p-3 text-center hover:bg-gray-50 transition-colors disabled:opacity-50">
          <div className="text-2xl mb-1">⏩</div>
          <div className="font-heading font-bold text-base">+7 dní</div>
          <div className="text-sm text-muted">Denní + zápasy</div>
        </button>
        <button onClick={() => { addLog("Načítám znovu…"); window.location.reload(); }}
          className="rounded-soft border border-line p-3 text-center hover:bg-gray-50 transition-colors">
          <div className="text-2xl mb-1">🔄</div>
          <div className="font-heading font-bold text-base">Obnovit</div>
          <div className="text-sm text-muted">Načíst stránku znovu</div>
        </button>
      </div>

      <div className="bg-gray-900 text-green-400 font-mono text-sm p-3 rounded-soft max-h-[320px] overflow-y-auto overflow-x-auto mt-3">
        {output.length === 0 ? (
          <div className="text-gray-500">Žádný výstup. Spusť akci výše.</div>
        ) : (
          output.map((line, i) => <div key={i} className="whitespace-pre-wrap break-words">{line}</div>)
        )}
      </div>
    </div>
  );
}

/* ── Zakončení sezóny ── */

function SeasonEndSection() {
  const { token } = useTeam();
  const [log, setLog] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [force, setForce] = useState(false);

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
  const authH: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const add = (m: string) => setLog((p) => [...p, `[${new Date().toLocaleTimeString("cs")}] ${m}`]);

  const run = async () => {
    if (!confirm("Zakončit celou sezónu (všechny ligy)? Rozdá odměny + reputaci, vyhlásí ocenění, nechá odejít 2–3 hráče z každého týmu a založí nový globální ročník.")) return;
    setRunning(true);
    setLog([]);
    const qs = new URLSearchParams();
    if (force) qs.set("force", "1");
    const url = `${API}/api/admin/end-season${qs.toString() ? `?${qs}` : ""}`;

    add("Spouštím zakončení sezóny…");
    let allDone = false;
    let iter = 0;
    let consecutiveErrors = 0;
    while (!allDone && iter < 300) {
      iter++;
      try {
        const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...authH } });
        const data = await res.json();
        if (data.phase) {
          add(`${String(data.leagueId ?? "").slice(0, 8)} · ${data.phase} → ${data.status}${data.detail ? ` (${data.detail})` : ""}`);
        } else {
          add(data.detail ?? JSON.stringify(data).slice(0, 200));
        }
        allDone = !!data.allDone;
        if (data.status === "error") {
          consecutiveErrors++;
          if (consecutiveErrors >= 3) { add("⚠️ Opakovaná chyba ve fázi, zastavuji."); break; }
        } else {
          consecutiveErrors = 0;
        }
      } catch (e: any) {
        add(`CHYBA: ${e.message}`);
        break;
      }
    }
    add(allDone ? "✅ Hotovo, sezóna zakončena a nová založena." : "Zastaveno.");
    setRunning(false);
  };

  return (
    <div className="card p-4">
      <SectionLabel>🏁 Zakončení sezóny</SectionLabel>
      <div className="text-sm text-muted mb-3">
        Zakončí celý ročník <strong>napříč všemi senior ligami</strong>, odměny, reputaci, ocenění, archiv,
        odchody hráčů (+1 rok všem), rozhovory s trenéry a založí jeden nový globální ročník se synchronizovaným
        kalendářem. Volá se opakovaně, dokud není hotovo, vydrž, chvíli to trvá.
      </div>
      <div className="flex flex-wrap gap-3 items-center mb-3">
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
          force (i nedohrané)
        </label>
        <button
          onClick={run}
          disabled={running}
          className="px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50"
        >
          {running ? "Probíhá…" : "Ukončit sezónu"}
        </button>
      </div>
      {log.length > 0 && (
        <div className="bg-gray-900 text-green-400 font-mono text-xs p-3 rounded-soft max-h-[300px] overflow-y-auto">
          {log.map((line, i) => <div key={i}>{line}</div>)}
        </div>
      )}
    </div>
  );
}

/* ── Komunální volby ── */

function MunicipalElectionsSection() {
  const { token } = useTeam();
  const [log, setLog] = useState<string[]>([]);
  const [running, setRunning] = useState(false);

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
  const authH: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const add = (m: string) => setLog((p) => [...p, `[${new Date().toLocaleTimeString("cs")}] ${m}`]);

  const run = async () => {
    if (!confirm("Spustit komunální volby? Kompletně vymění vedení VŠECH obcí, resetuje přízeň všech týmů na 50 a vydá článek do Zpravodaje. Nevratné.")) return;
    setRunning(true);
    setLog([]);
    add("Spouštím komunální volby…");
    try {
      const res = await fetch(`${API}/api/villages/admin/run-elections`, { method: "POST", headers: { "Content-Type": "application/json", ...authH } });
      const data = await res.json().catch((e) => { console.warn("odpověď admin akce není JSON:", e); return {}; });
      if (data.ok) {
        add(`✅ Hotovo, obcí: ${data.villagesProcessed}, nových zastupitelů: ${data.officialsReplaced}, reset přízně: ${data.favorRowsReset} řádků, článků: ${data.articlesPublished}.`);
      } else {
        add(`CHYBA: ${JSON.stringify(data).slice(0, 200)}`);
      }
    } catch (e: any) {
      add(`CHYBA: ${e.message}`);
    }
    setRunning(false);
  };

  return (
    <div className="card p-4">
      <SectionLabel>🗳️ Komunální volby</SectionLabel>
      <div className="text-sm text-muted mb-3">
        Nová sezóna = volby v obcích. <strong>Kompletně obmění vedení všech obcí</strong> (starosta,
        místostarosta, 2 zastupitelé), resetuje přízeň všech týmů na neutrál (50) a vydá článek do
        Zpravodaje v každé lize. Spustit jednou na začátku sezóny.
      </div>
      <div className="flex flex-wrap gap-3 items-center mb-3">
        <button
          onClick={run}
          disabled={running}
          className="px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50"
        >
          {running ? "Probíhá…" : "Spustit volby"}
        </button>
      </div>
      {log.length > 0 && (
        <div className="bg-gray-900 text-green-400 font-mono text-xs p-3 rounded-soft max-h-[300px] overflow-y-auto">
          {log.map((line, i) => <div key={i}>{line}</div>)}
        </div>
      )}
    </div>
  );
}

/* ── Votes Admin ── */

interface AdminVote {
  id: string;
  title: string;
  status: "open" | "closed";
  ano_count: number;
  ne_count: number;
}

function VotesAdmin() {
  const { token } = useTeam();
  const [votes, setVotes] = useState<AdminVote[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState("");

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  const loadVotes = async () => {
    const data = await apiFetch<AdminVote[]>("/api/votes").catch((e) => { console.error("load votes:", e); return []; });
    setVotes(data.filter((v) => v.status === "open"));
  };

  useEffect(() => { loadVotes(); }, []);

  const createVote = async () => {
    if (!title.trim()) return;
    if (!potvrd("Vypsat hlasování Sněmu?", `Otevře se všem manažerům jako „${title.trim().slice(0, 120)}".`)) return;
    setCreating(true);
    try {
      await fetch(`${API}/api/admin/votes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ title: title.trim(), description: description.trim() || undefined }),
      });
      setTitle("");
      setDescription("");
      setStatus("Hlasování vytvořeno");
      setTimeout(() => setStatus(""), 3000);
      loadVotes();
    } catch (e) {
      console.error("create vote:", e);
      setStatus("Chyba při vytváření");
    }
    setCreating(false);
  };

  const closeVote = async (voteId: string) => {
    if (!potvrd("Uzavřít hlasování?", "Vyhodnotí se výsledek a nikdo už nebude moct hlasovat.")) return;
    try {
      await fetch(`${API}/api/admin/votes/${voteId}/close`, {
        method: "POST",
        headers: authHeaders,
      });
      setStatus("Hlasování ukončeno");
      setTimeout(() => setStatus(""), 3000);
      loadVotes();
    } catch (e) {
      console.error("close vote:", e);
      setStatus("Chyba při ukončování");
    }
  };

  return (
    <div className="card p-4">
      <SectionLabel>🗳️ Sněm Pralesu</SectionLabel>

      <div className="space-y-3 mb-4">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Název usnesení (povinné)"
          className="w-full border border-gray-200 rounded-soft px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-pitch-400"
        />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Popis (volitelné)"
            rows={2}
            className="w-full sm:flex-1 border border-gray-200 rounded-soft px-3 py-2 text-sm resize-none focus:outline-none focus:ring-1 focus:ring-pitch-400"
          />
          <button
            onClick={createVote}
            disabled={creating || !title.trim()}
            className="self-start sm:self-auto px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50 shrink-0"
          >
            Vytvořit
          </button>
        </div>
      </div>

      {status && <div className="text-sm font-heading font-bold text-pitch-500 mb-3">{status}</div>}

      {votes.length > 0 && (
        <>
          <SectionLabel>Aktivní usnesení</SectionLabel>
          <div className="space-y-2">
            {votes.map((v) => (
              <div key={v.id} className="flex items-center justify-between gap-3 py-2 border-b border-gray-50 last:border-0">
                <div className="flex-1 min-w-0">
                  <div className="font-heading font-bold text-base break-words">{v.title}</div>
                  <div className="text-sm text-muted">ANO: {v.ano_count} · NE: {v.ne_count}</div>
                </div>
                <button
                  onClick={() => closeVote(v.id)}
                  className="shrink-0 text-sm px-3 py-1.5 rounded-soft border border-gray-200 text-gray-600 hover:bg-red-50 hover:border-card-red hover:text-card-red transition-colors font-heading font-bold"
                >
                  Ukončit
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {votes.length === 0 && (
        <div className="text-sm text-muted">Žádná aktivní usnesení</div>
      )}
    </div>
  );
}

/* ── Broadcast Section ── */

function BroadcastSection() {
  const { token } = useTeam();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState("");
  const [replies, setReplies] = useState<Array<{ teamName: string; teamId: string; message: string; sentAt: string }>>([]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyMsg, setReplyMsg] = useState("");

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
  const authH: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  const loadReplies = async () => {
    const data = await fetch(`${API}/api/admin/broadcast-replies`, { headers: authH }).then((r) => r.json()).catch((e) => { console.error("load broadcast replies:", e); return []; });
    setReplies(data);
  };

  useEffect(() => { loadReplies(); }, []);

  const send = async () => {
    if (!message.trim()) return;
    if (!potvrd(
      "Rozeslat zprávu všem týmům?",
      `Dorazí VŠEM hráčům ve hře jako zpráva od Předsedy Přeboru:\n\n„${message.trim().slice(0, 160)}${message.trim().length > 160 ? "…" : ""}"`,
    )) return;
    setSending(true);
    try {
      const res = await fetch(`${API}/api/admin/broadcast`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authH },
        body: JSON.stringify({ message: message.trim() }),
      });
      const data = await res.json();
      setStatus(`Odesláno ${data.sent ?? 0} týmům`);
      setMessage("");
      setTimeout(() => setStatus(""), 4000);
    } catch (e) {
      console.error("broadcast send:", e);
      setStatus("Chyba při odesílání");
    }
    setSending(false);
  };

  const sendReply = async (teamId: string) => {
    if (!replyMsg.trim()) return;
    try {
      await fetch(`${API}/api/admin/broadcast-reply/${teamId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authH },
        body: JSON.stringify({ message: replyMsg.trim() }),
      });
      setReplyTo(null);
      setReplyMsg("");
      setStatus("Odpověď odeslána");
      setTimeout(() => setStatus(""), 3000);
    } catch (e) {
      console.error("broadcast reply:", e);
      setStatus("Chyba při odesílání odpovědi");
    }
  };

  const formatDate = (val: string | null | undefined) => {
    if (!val) return "-";
    const d = new Date(val);
    if (isNaN(d.getTime())) return "-";
    return d.toLocaleString("cs", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  return (
    <div className="card p-4">
      <SectionLabel>📢 Předseda Přeboru, zpráva všem</SectionLabel>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end mb-4">
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Napište zprávu všem týmům..."
          rows={3}
          className="w-full sm:flex-1 border border-gray-200 rounded-soft px-3 py-2 text-sm resize-none focus:outline-none focus:ring-1 focus:ring-pitch-400"
        />
        <button
          onClick={send}
          disabled={sending || !message.trim()}
          className="self-start sm:self-auto px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50 shrink-0"
        >
          Rozeslat
        </button>
      </div>

      {status && <div className="text-sm font-heading font-bold text-pitch-500 mb-3">{status}</div>}

      <div className="flex items-center justify-between gap-3">
        <SectionLabel>Odpovědi ({replies.length})</SectionLabel>
        <button onClick={loadReplies} className="text-sm text-pitch-600 hover:underline">Obnovit</button>
      </div>
      {replies.length > 0 ? (
        <div className="divide-y divide-gray-100 max-h-[480px] overflow-y-auto">
          {replies.map((r, i) => (
            <div key={i} className="py-2 first:pt-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <Link href={`/tym/${r.teamId}`} className="font-heading font-bold text-base text-pitch-600 hover:underline">{r.teamName}</Link>
                <span className="text-muted text-sm">{formatDate(r.sentAt)}</span>
                <button onClick={() => { setReplyTo(replyTo === r.teamId ? null : r.teamId); setReplyMsg(""); }}
                  className="text-sm text-pitch-600 hover:underline ml-auto">Odpovědět</button>
              </div>
              <div className="text-sm break-words">{r.message}</div>
              {replyTo === r.teamId && (
                <div className="flex flex-col gap-2 sm:flex-row mt-2">
                  <input type="text" value={replyMsg} onChange={(e) => setReplyMsg(e.target.value)}
                    placeholder={`Odpověď pro ${r.teamName}...`}
                    onKeyDown={(e) => { if (e.key === "Enter" && replyMsg.trim()) sendReply(r.teamId); }}
                    className="w-full sm:flex-1 border border-gray-200 rounded-soft px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-pitch-400" />
                  <button onClick={() => sendReply(r.teamId)} disabled={!replyMsg.trim()}
                    className="self-start sm:self-auto px-4 py-2 bg-pitch-500 text-white rounded-soft text-sm font-heading font-bold disabled:opacity-50">Odeslat</button>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="text-sm text-muted">Zatím žádné odpovědi</div>
      )}
    </div>
  );
}

/* ── Turnaj: los a průběh ── */

interface DrawPreview {
  tournament: { id: string; edition: number; status: string; startsOn: string | null; registrationDeadline: string };
  /** Los jde zrušit (vylosováno, ještě se nehrálo). */
  canReset?: boolean;
  entrants: number;
  venues: number;
  playoff: string[];
  options: DrawOption[];
}

interface DrawOption { format: "league" | "groups"; matchesPerTeam: number; leagueDays: number; totalDays: number; roundRobin: boolean; groupSizes?: number[] }

/** Klíč volby losu: skupiny, nebo počet zápasů v jedné tabulce. */
function drawKey(o: DrawOption): string {
  return o.format === "groups" ? `groups-${o.groupSizes?.length ?? 4}` : `league-${o.matchesPerTeam}`;
}

function TournamentDrawSection() {
  const { token } = useTeam();
  const [preview, setPreview] = useState<DrawPreview | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
  const authH: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  // Ruční odehrání dne je jen pro test; na produkci se hraje v 18:00 cronem.
  const isTestEnv = typeof window !== "undefined" && /test\.|localhost/.test(window.location.hostname);

  const load = async () => {
    const res = await fetch(`${API}/api/admin/tournament/draw`, { headers: authH })
      .catch((e) => { console.error("load tournament draw preview:", e); return null; });
    if (!res?.ok) { setStatus("Turnaj není vypsaný"); return; }
    const data = (await res.json()) as DrawPreview;
    setPreview(data);
    const preferred = data.options.find((o) => o.format === "groups" && o.groupSizes?.length === 3)
      ?? data.options.find((o) => o.format === "groups") ?? data.options.find((o) => o.totalDays === 7) ?? data.options[0];
    setChoice((prev) => prev ?? (preferred ? drawKey(preferred) : null));
  };

  useEffect(() => { load(); }, []);

  const draw = async () => {
    const opt = preview?.options.find((o) => drawKey(o) === choice);
    if (!preview || !opt) return;
    const format = opt.format === "groups"
      ? `${opt.groupSizes?.length ?? 4} skupiny (${opt.groupSizes?.join(", ") ?? "?"} týmů), každý s každým`
      : `${opt.matchesPerTeam} zápasů na tým v jedné tabulce`;
    if (!potvrd(
      "Vylosovat turnaj?",
      `${preview.entrants} klubů, ${format}, turnaj potrvá ${opt.totalDays} dní od ${preview.tournament.startsOn ?? "?"}. Všem přihlášeným odejde SMS s rozpisem.`,
    )) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/admin/tournament/draw`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authH },
        body: JSON.stringify(opt.format === "groups" ? { format: "groups", groupCount: opt.groupSizes?.length } : { matchesPerTeam: opt.matchesPerTeam }),
      });
      const data = await res.json();
      setStatus(res.ok ? `Vylosováno: ${data.matches} zápasů ${data.format === "groups" ? "ve skupinách" : "ligové fáze"}, ${data.leagueDays} dní` : (data.error ?? "Los se nepodařil"));
      load();
    } catch (e) {
      console.error("tournament draw:", e);
      setStatus("Los se nepodařil");
    }
    setBusy(false);
  };

  const resetDraw = async () => {
    if (!potvrd(
      "Zrušit los?",
      "Smaže se rozpis i skupiny a turnaj se vrátí do stavu po uzávěrce, pak jde vylosovat znovu. Přihlášky zůstanou. SMS z losu se nemažou.",
    )) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/admin/tournament/reset-draw`, { method: "POST", headers: authH });
      const data = await res.json();
      setStatus(res.ok ? `Los zrušen, smazáno ${data.matches} zápasů` : (data.error ?? "Los se nepodařilo zrušit"));
      load();
    } catch (e) {
      console.error("tournament reset draw:", e);
      setStatus("Los se nepodařilo zrušit");
    }
    setBusy(false);
  };

  const advance = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/admin/tournament/advance`, { method: "POST", headers: authH });
      const data = await res.json();
      setStatus(res.ok ? `Odehráno ${data.played} zápasů` : (data.error ?? "Chyba"));
      load();
    } catch (e) {
      console.error("tournament advance:", e);
      setStatus("Odehrání se nepodařilo");
    }
    setBusy(false);
  };

  if (!preview) return <div className="card p-4 text-sm text-muted">{status || "Načítám…"}</div>;
  const canDraw = preview.tournament.status === "registration" || preview.tournament.status === "closed";
  const deadlinePassed = new Date(preview.tournament.registrationDeadline).getTime() <= Date.now();

  return (
    <div className="card p-4 space-y-3">
      <SectionLabel>{`Los ${preview.tournament.edition}. ročníku`}</SectionLabel>
      <div className="text-sm">
        Přihlášeno <span className="font-bold">{preview.entrants}</span> klubů · hřišť {preview.venues} · stav <span className="font-bold">{preview.tournament.status}</span>
        {" · "}play-off od {preview.playoff[0] === "qf" ? "čtvrtfinále" : "semifinále"}
      </div>
      {canDraw ? (
        <>
          {!deadlinePassed && <div className="text-sm text-muted">Losovat jde až po uzávěrce přihlášek.</div>}
          <div className="flex flex-wrap gap-2">
            {preview.options.map((o) => (
              <button
                key={drawKey(o)}
                type="button"
                onClick={() => setChoice(drawKey(o))}
                aria-pressed={choice === drawKey(o)}
                className={`px-3 py-2 rounded-soft border text-sm text-left ${choice === drawKey(o) ? "border-pitch-500 bg-pitch-500 text-white" : "border-gray-200 text-ink hover:border-pitch-300"}`}
              >
                <span className="font-heading font-bold">{o.format === "groups" ? `${o.groupSizes?.length ?? 4} skupiny` : `${o.matchesPerTeam} zápasů`}</span>
                <span className="block">
                  {o.totalDays} dní{o.format === "groups" ? ` · ${o.groupSizes?.join(", ")}` : o.roundRobin ? " · každý s každým" : ""}
                </span>
              </button>
            ))}
          </div>
          <button
            onClick={draw}
            disabled={busy || choice == null || !deadlinePassed}
            className="px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50"
          >
            {busy ? "Losuji…" : "Vylosovat"}
          </button>
        </>
      ) : preview.canReset ? (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={resetDraw}
            disabled={busy}
            className="px-4 py-2 border border-card-red text-card-red rounded-soft font-heading font-bold text-sm disabled:opacity-50"
          >
            {busy ? "Ruším…" : "Zrušit los"}
          </button>
          {isTestEnv && (
            <button
              onClick={advance}
              disabled={busy}
              className="px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50"
            >
              {busy ? "Hraje se…" : "Odehrát další den (test)"}
            </button>
          )}
        </div>
      ) : (
        isTestEnv && preview.tournament.status !== "finished" && (
          <button
            onClick={advance}
            disabled={busy}
            className="px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50"
          >
            {busy ? "Hraje se…" : "Odehrát další den (test)"}
          </button>
        )
      )}
      {status && <div className="text-sm font-heading font-bold text-pitch-500">{status}</div>}
    </div>
  );
}

/* ── Turnaj: pozvánka od pořadatele ── */

function TournamentInviteSection() {
  const { token } = useTeam();
  const [info, setInfo] = useState<{ tournament: { name: string; edition: number; sponsor: string }; defaultMessage: string; recipients: number; invitedAt: string | null } | null>(null);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState("");

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
  const authH: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  const load = async () => {
    const res = await fetch(`${API}/api/admin/tournament/invite`, { headers: authH })
      .catch((e) => { console.error("load tournament invite:", e); return null; });
    if (!res?.ok) { setStatus("Turnaj není vypsaný"); return; }
    const data = await res.json();
    setInfo(data);
    setMessage((prev) => prev || data.defaultMessage);
  };

  useEffect(() => { load(); }, []);

  const send = async () => {
    if (!info || !message.trim()) return;
    if (!potvrd(
      `Poslat pozvánku od ${info.tournament.sponsor}?`,
      `Dorazí ${info.recipients} klubům, které se ještě nepřihlásily, jako SMS od ${info.tournament.sponsor} a push. Pozvánka jde poslat jen jednou.`,
    )) return;
    setSending(true);
    try {
      const res = await fetch(`${API}/api/admin/tournament/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authH },
        body: JSON.stringify({ message: message.trim() }),
      });
      const data = await res.json();
      setStatus(res.ok ? `Odesláno ${data.sent ?? 0} klubům (push ${data.pushed ?? 0})` : (data.error ?? "Chyba při odesílání"));
      load();
    } catch (e) {
      console.error("tournament invite send:", e);
      setStatus("Chyba při odesílání");
    }
    setSending(false);
  };

  if (!info) return <div className="card p-4 text-sm text-muted">{status || "Načítám…"}</div>;

  return (
    <div className="card p-4 space-y-3">
      <SectionLabel>{`${info.tournament.sponsor}: pozvánka na ${info.tournament.edition}. ročník`}</SectionLabel>
      {info.invitedAt ? (
        <div className="text-sm font-heading font-bold text-pitch-600">
          Pozvánka odešla {new Date(info.invitedAt).toLocaleString("cs", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}.
        </div>
      ) : (
        <>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={6}
            className="w-full border border-gray-200 rounded-soft px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-pitch-400"
          />
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={send}
              disabled={sending || !message.trim()}
              className="px-4 py-2 bg-pitch-500 text-white rounded-soft font-heading font-bold text-sm disabled:opacity-50"
            >
              {sending ? "Odesílám…" : "Poslat pozvánku"}
            </button>
            <span className="text-sm text-muted">Adresáti: {info.recipients} nepřihlášených klubů</span>
          </div>
        </>
      )}
      {status && <div className="text-sm font-heading font-bold text-pitch-500">{status}</div>}
    </div>
  );
}

/* ── User Management ── */

const USERS_SHOWN = 25;

function UserManagement() {
  const { token } = useTeam();
  const [users, setUsers] = useState<Array<{ id: string; email: string; is_admin: number; team_name: string | null; last_login_at: string | null; last_activity_at: string | null; created_at: string | null; district: string | null }>>([]);
  const [loaded, setLoaded] = useState(false);
  const [resetId, setResetId] = useState<string | null>(null);
  const [newPw, setNewPw] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [onlyWithoutTeam, setOnlyWithoutTeam] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  const loadUsers = async () => {
    const data = await apiFetch<Array<{ id: string; email: string; is_admin: number; team_name: string | null; last_login_at: string | null; last_activity_at: string | null; created_at: string | null; district: string | null }>>("/auth/admin/users", { headers: authHeaders }).catch((e) => { console.error("Failed to load users:", e); return []; });
    setUsers(data);
    setLoaded(true);
  };

  useEffect(() => { loadUsers(); }, []);

  const resetPassword = async (userId: string) => {
    if (!newPw) return;
    if (!potvrd("Změnit heslo tomuhle uživateli?", "Původní heslo přestane platit a musíš mu nové sdělit ty.")) return;
    const res = await apiFetch<{ ok?: boolean; error?: string }>("/auth/admin/change-password", {
      method: "POST", headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ userId, newPassword: newPw }),
    }).catch(() => ({ error: "Chyba" } as { ok?: boolean; error?: string }));
    setStatus(res.ok ? "Heslo změněno" : (res.error ?? "Chyba"));
    setNewPw("");
    setResetId(null);
    setTimeout(() => setStatus(""), 3000);
  };

  /**
   * Smazání účtu. Tlačítko se ukazuje JEN u účtů bez týmu — účet s týmem drží
   * hráče, zápasy i finance a jeho smazání by nechalo osiřelá data. Serverová
   * strana to hlídá znovu, tohle je jen aby na tlačítko nešlo omylem sáhnout.
   */
  const smazUcet = async (userId: string, email: string) => {
    if (!potvrd(`Smazat účet ${email}?`, "Účet nemá tým, takže se smaže jen přihlašovací záznam.")) return;
    const res = await apiFetch<{ ok?: boolean; error?: string; smazano?: string }>(
      `/auth/admin/users/${userId}`,
      { method: "DELETE", headers: authHeaders },
    ).catch((e) => {
      console.error("smazání účtu:", e);
      return { error: "Nepodařilo se smazat" } as { ok?: boolean; error?: string; smazano?: string };
    });
    setStatus(res.ok ? `Účet ${res.smazano} smazán` : (res.error ?? "Chyba"));
    if (res.ok) await loadUsers();
    setTimeout(() => setStatus(""), 4000);
  };

  const bezTymu = users.filter((u) => !u.team_name).length;
  const q = search.trim().toLocaleLowerCase("cs");
  const matching = users.filter((u) => (!onlyWithoutTeam || !u.team_name)
    && (!q || [u.email, u.team_name ?? "", u.district ?? ""].some((s) => s.toLocaleLowerCase("cs").includes(q))));
  // Bez hledání stačí nejdřív pár desítek účtů, celý seznam je na mobilu nekonečný.
  const shown = showAll || q ? matching : matching.slice(0, USERS_SHOWN);

  if (!loaded) return null;

  const activityOf = (u: (typeof users)[number]) => {
    const raw = u.last_activity_at ?? u.last_login_at;
    if (!raw) return "-";
    return new Date(raw.endsWith("Z") ? raw : raw.replace(" ", "T") + "Z")
      .toLocaleString("cs", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  };

  // Akce u účtu: změna hesla, smazání jen bez týmu (u účtu s týmem by mazání nechalo osiřelá data).
  const actionsOf = (u: (typeof users)[number]) => resetId === u.id ? (
    <div className="flex flex-wrap gap-2 items-center">
      <input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)}
        placeholder="Nové heslo" className="border border-gray-200 rounded-soft px-2 py-1 text-sm w-40" />
      <button onClick={() => resetPassword(u.id)} className="text-sm px-3 py-1 bg-pitch-500 text-white rounded-soft font-bold">OK</button>
      <button onClick={() => { setResetId(null); setNewPw(""); }} className="text-sm text-muted px-1" aria-label="Zrušit změnu hesla">✕</button>
    </div>
  ) : (
    <div className="flex gap-3 items-center">
      <button onClick={() => setResetId(u.id)} className="text-sm text-pitch-600 hover:underline">Změnit heslo</button>
      {!u.team_name && (
        <button onClick={() => smazUcet(u.id, u.email)} className="text-sm text-card-red hover:underline">Smazat</button>
      )}
    </div>
  );

  return (
    <div className="card p-4">
      <SectionLabel>Uživatelé ({users.length}{bezTymu > 0 ? `, z toho ${bezTymu} bez týmu` : ""})</SectionLabel>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center mb-3">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Hledat e-mail, tým nebo okres"
          aria-label="Hledat uživatele"
          className="w-full sm:flex-1 border border-gray-200 rounded-soft px-3 py-2 text-base focus:outline-none focus:ring-1 focus:ring-pitch-400" />
        <label className="flex items-center gap-2 text-sm shrink-0">
          <input type="checkbox" checked={onlyWithoutTeam} onChange={(e) => setOnlyWithoutTeam(e.target.checked)} />
          jen bez týmu
        </label>
      </div>
      {status && <div className="text-sm font-heading font-bold text-pitch-500 mb-2">{status}</div>}
      {shown.length === 0 && <div className="text-sm text-muted">Nikdo neodpovídá.</div>}

      {/* Mobil: řádek na uživatele, e-mail se zalomí místo vodorovného posouvání tabulky. */}
      <ul className="sm:hidden divide-y divide-gray-100">
        {shown.map((u) => (
          <li key={u.id} className="py-2.5">
            <div className="font-mono text-sm break-all">{u.email}{u.is_admin ? <span className="font-sans text-pitch-600"> · admin</span> : null}</div>
            <div className="text-sm text-muted">
              {u.team_name ?? "bez týmu"} · {u.district ?? "-"} · {activityOf(u)}
            </div>
            <div className="mt-1">{actionsOf(u)}</div>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block overflow-x-auto -mx-4 table-scroll">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left">
              <th className="py-2 px-3 text-micro font-heading font-bold text-muted uppercase">Email</th>
              <th className="py-2 px-3 text-micro font-heading font-bold text-muted uppercase">Tým</th>
              <th className="py-2 px-3 text-micro font-heading font-bold text-muted uppercase">Okres</th>
              <th className="py-2 px-3 text-micro font-heading font-bold text-muted uppercase">Admin</th>
              <th className="py-2 px-3 text-micro font-heading font-bold text-muted uppercase">Aktivita</th>
              <th className="py-2 px-3 text-micro font-heading font-bold text-muted uppercase">Akce</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                <td className="py-1.5 px-3 font-mono text-sm break-all">{u.email}</td>
                <td className="py-1.5 px-3">{u.team_name ?? "-"}</td>
                <td className="py-1.5 px-3 text-muted">{u.district ?? "-"}</td>
                <td className="py-1.5 px-3">{u.is_admin ? "✓" : ""}</td>
                <td className="py-1.5 px-3 text-muted whitespace-nowrap">{activityOf(u)}</td>
                <td className="py-1.5 px-3">{actionsOf(u)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {matching.length > shown.length && (
        <button onClick={() => setShowAll(true)} className="text-sm text-pitch-600 underline mt-3">
          Zobrazit všechny ({matching.length})
        </button>
      )}
    </div>
  );
}

/* ── Seed Data Section ── */

const TABLE_ICONS: Record<string, string> = {
  villages: "🏘️", district_surnames: "👤", district_sponsors: "💼",
};

const COLUMN_LABELS: Record<string, Record<string, string>> = {
  district_surnames: { district: "Okres", surname: "Příjmení", frequency: "Frekvence" },
  district_sponsors: { district: "Okres", name: "Název", type: "Typ", monthly_min: "Min/měs", monthly_max: "Max/měs", win_bonus_min: "Bonus min", win_bonus_max: "Bonus max" },
  villages: { name: "Název", district: "Okres", region: "Kraj", population: "Obyvatel", size: "Velikost" },
  occupations: { name: "Povolání", hamlet: "Hamlet", village: "Village", town: "Town", small_city: "S.City", city: "City", injuryRisk: "Zranění", strengthBonus: "Síla", excuses: "Výmluvy" },
};

function SeedDataSection() {
  const { token } = useTeam();
  const [tables, setTables] = useState<SeedTable[]>([]);
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [rows, setRows] = useState<SeedRow[]>([]);
  const [total, setTotal] = useState(0);
  const [district, setDistrict] = useState("");
  const [adding, setAdding] = useState(false);
  const [newRow, setNewRow] = useState<Record<string, string>>({});
  const [editCell, setEditCell] = useState<{ rowIdx: number; col: string } | null>(null);
  const [editValue, setEditValue] = useState("");

  const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
  const authH: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  useEffect(() => {
    fetch(`${API}/api/admin/seed-data`, { headers: authH }).then((r) => r.json()).then(setTables).catch((e) => console.error("load seed tables:", e));
  }, []);

  const loadTable = async (key: string, dist?: string) => {
    setActiveTable(key);
    setAdding(false);
    const q = dist ? `?district=${dist}` : "";
    const data = await fetch(`${API}/api/admin/seed-data/${key}${q}`, { headers: authH }).then((r) => r.json()).catch(() => ({ rows: [], total: 0 }));
    setRows(data.rows);
    setTotal(data.total);
  };

  const deleteRow = async (table: string, id: unknown) => {
    await fetch(`${API}/api/admin/seed-data/${table}/${id}`, { method: "DELETE", headers: authH }).catch((e) => console.error("delete row:", e));
    loadTable(table, district || undefined);
  };

  const saveCell = async (rowIdx: number, col: string, value: string) => {
    if (!activeTable) return;
    const row = rows[rowIdx];
    const id = row.id ?? row.rowid;
    if (id == null) return;
    // Only save if value changed
    if (String(row[col] ?? "") === value) { setEditCell(null); return; }
    const numCols = ["frequency", "monthly_min", "monthly_max", "win_bonus_min", "win_bonus_max", "min_skill"];
    const body = { [col]: numCols.includes(col) ? Number(value) : value };
    await fetch(`${API}/api/admin/seed-data/${activeTable}/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json", ...authH },
      body: JSON.stringify(body),
    }).catch((e) => console.error("save cell:", e));
    setEditCell(null);
    loadTable(activeTable, district || undefined);
  };

  const addRow = async () => {
    if (!activeTable) return;
    const body: Record<string, string> = { ...newRow, district: district || newRow.district };
    if (newRow.frequency) body.frequency = String(Number(newRow.frequency));
    await fetch(`${API}/api/admin/seed-data/${activeTable}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...authH },
      body: JSON.stringify(body),
    }).catch((e) => console.error("add row:", e));
    setNewRow({});
    setAdding(false);
    loadTable(activeTable, district || undefined);
  };

  const activeInfo = tables.find((t) => t.key === activeTable);
  const cols = activeTable ? COLUMN_LABELS[activeTable] ?? {} : {};
  const colKeys = Object.keys(cols);

  return (
    <div className="card p-4">
      <SectionLabel>Seed data</SectionLabel>

      {/* Table cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4">
        {tables.map((t) => (
          <button key={t.key} onClick={() => { setDistrict(""); loadTable(t.key); }}
            className={`p-3 rounded-soft text-center transition-colors ${activeTable === t.key ? "bg-pitch-50 ring-1 ring-pitch-400" : "bg-gray-50 hover:bg-gray-100"}`}>
            <div className="text-lg">{TABLE_ICONS[t.key] ?? "📄"}</div>
            <div className="font-heading font-bold text-sm mt-1">{t.label}</div>
            <div className="text-sm text-muted tabular-nums">{t.count}</div>
          </button>
        ))}
      </div>

      {/* District filter */}
      {activeInfo?.districts && activeInfo.districts.length > 0 && (
        <div className="flex gap-2 mb-3 flex-wrap">
          <button onClick={() => { setDistrict(""); loadTable(activeTable!); }}
            className={`text-sm px-2.5 py-1 rounded-soft ${!district ? "bg-pitch-500 text-white" : "bg-gray-100"}`}>Vše</button>
          {activeInfo.districts.map((d) => (
            <button key={d} onClick={() => { setDistrict(d); loadTable(activeTable!, d); }}
              className={`text-sm px-2.5 py-1 rounded-soft ${district === d ? "bg-pitch-500 text-white" : "bg-gray-100 hover:bg-gray-200"}`}>{d}</button>
          ))}
        </div>
      )}

      {/* Data table */}
      {activeTable && colKeys.length > 0 && (
        <>
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm text-muted">{total} záznamů</span>
            {activeInfo?.editable && (
              <button onClick={() => setAdding(!adding)}
                className="text-xs px-3 py-1 rounded-soft bg-pitch-500 text-white font-heading font-bold">
                {adding ? "Zrušit" : "+ Přidat"}
              </button>
            )}
          </div>

          {/* Add row form */}
          {adding && (
            <div className="flex gap-2 mb-3 flex-wrap items-end">
              {colKeys.filter((k) => k !== "district" || !district).map((k) => (
                <div key={k} className="flex-1 min-w-[120px]">
                  <label className="text-micro text-muted uppercase">{cols[k]}</label>
                  <input type="text" value={newRow[k] ?? ""} onChange={(e) => setNewRow({ ...newRow, [k]: e.target.value })}
                    className="w-full border border-gray-200 rounded px-2 py-1 text-sm" placeholder={cols[k]} />
                </div>
              ))}
              <button onClick={addRow} className="px-3 py-1 bg-pitch-500 text-white rounded text-sm font-bold shrink-0">Uložit</button>
            </div>
          )}

          <div className="overflow-x-auto -mx-4 table-scroll">
            <table className="w-full text-sm min-w-[500px]">
              <thead>
                <tr className="border-b border-gray-200 text-left">
                  {colKeys.map((k) => (
                    <th key={k} className="py-2 px-3 text-micro font-heading font-bold text-muted uppercase">{cols[k]}</th>
                  ))}
                  {activeInfo?.editable && <th className="py-2 px-3 w-10" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className="border-b border-gray-50 hover:bg-gray-50/50">
                    {colKeys.map((k) => {
                      const isEditing = editCell?.rowIdx === i && editCell?.col === k;
                      const val = String(row[k] ?? "");
                      return (
                        <td key={k} className="py-1 px-2 text-sm max-w-[250px]">
                          {isEditing ? (
                            <input autoFocus type="text" value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              onBlur={() => saveCell(i, k, editValue)}
                              onKeyDown={(e) => { if (e.key === "Enter") saveCell(i, k, editValue); if (e.key === "Escape") setEditCell(null); }}
                              className="w-full border border-pitch-400 rounded px-1.5 py-0.5 text-sm focus:outline-none focus:ring-1 focus:ring-pitch-400" />
                          ) : (
                            <span onClick={() => { if (activeInfo?.editable) { setEditCell({ rowIdx: i, col: k }); setEditValue(val); } }}
                              className={`block truncate ${activeInfo?.editable ? "cursor-pointer hover:bg-pitch-50 rounded px-1 -mx-1" : ""}`}
                              title={val.length > 40 ? val : undefined}>
                              {val.length > 60 ? val.slice(0, 60) + "..." : val}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    {activeInfo?.editable && (
                      <td className="py-1.5 px-2">
                        <button onClick={() => deleteRow(activeTable, row.id ?? row.rowid ?? i)}
                          className="text-card-red text-xs hover:underline">✕</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

interface TrhDen {
  den: string;
  district: string | null;
  vytvorila_hra: number;
  od_manazeru: number;
  od_ai: number;
}

interface TrhData {
  dnu: number;
  souhrn: { vytvorila_hra: number; od_manazeru: number; od_ai: number };
  podleDnu: TrhDen[];
  prestupovka: Array<{ den: string; od_manazeru: number; od_ai: number }>;
}

/**
 * Odkud se berou hráči na trhu.
 *
 * Vzniklo z otázky „negeneruje se jich moc". Z databáze to dřív nešlo zjistit:
 * řádek ve `free_agents` po podpisu zmizí, takže počítání ze zbytku v poolu
 * dávalo v okrese s hodně manažery nulu, i když se generovalo každý den.
 *
 * Klíčové je to oddělení. Nové tělo, které vytvořila hra, a hráč, kterého jen
 * pustil klub, jsou dvě různé věci a smíchané dohromady vypadá každý trh
 * přetečený.
 */
function TrhSection() {
  const [dnu, setDnu] = useState(14);
  const [data, setData] = useState<TrhData | null>(null);
  const [nacita, setNacita] = useState(false);
  // Rozpis po dnech je dlouhý (dny × okresy), stačí ho otevřít, když je potřeba.
  const [showDays, setShowDays] = useState(false);

  const nacti = (d: number) => {
    setNacita(true);
    apiFetch<TrhData>(`/api/admin/market-stats?days=${d}`)
      .then(setData)
      .catch((e) => console.error("přehled trhu:", e))
      .finally(() => setNacita(false));
  };

  useEffect(() => { nacti(dnu); }, [dnu]);

  // Součty po okresech, ať je vidět, kde se to liší.
  const okresy = new Map<string, { hra: number; manazeri: number; ai: number }>();
  for (const r of data?.podleDnu ?? []) {
    const k = r.district ?? "(bez okresu)";
    const o = okresy.get(k) ?? { hra: 0, manazeri: 0, ai: 0 };
    o.hra += r.vytvorila_hra; o.manazeri += r.od_manazeru; o.ai += r.od_ai;
    okresy.set(k, o);
  }

  return (
    <div className="card p-4">
      <SectionLabel>📊 Odkud se berou hráči na trhu</SectionLabel>
      <div className="text-sm text-muted mb-3">
        Nové tělo, které vytvořila hra, se počítá zvlášť od hráče, kterého jen pustil klub.
        Záznam začal běžet od nasazení, starší dny v něm nejsou.
      </div>

      <div className="flex gap-2 mb-3">
        {[7, 14, 30].map((d) => (
          <button
            key={d}
            onClick={() => setDnu(d)}
            className={`px-3 py-1.5 rounded-soft text-sm font-heading ${
              dnu === d ? "bg-pitch-500 text-white font-bold" : "bg-gray-100 hover:bg-gray-200"
            }`}
          >
            {d} dní
          </button>
        ))}
      </div>

      {nacita && <div className="text-sm text-muted">Načítám…</div>}

      {data && !nacita && (
        <>
          <div className="grid grid-cols-3 gap-3 mb-4">
            <Cislo popisek="vytvořila hra" hodnota={data.souhrn.vytvorila_hra} zvyraznit />
            <Cislo popisek="pustili manažeři" hodnota={data.souhrn.od_manazeru} />
            <Cislo popisek="pustila AI" hodnota={data.souhrn.od_ai} />
          </div>

          {okresy.size > 0 && (
            <div className="overflow-x-auto mb-4">
              <table className="w-full text-sm">
                <thead><tr className="text-muted text-left">
                  <th className="py-1">okres</th><th className="py-1 text-right">hra</th>
                  <th className="py-1 text-right">manažeři</th><th className="py-1 text-right">AI</th>
                </tr></thead>
                <tbody>
                  {[...okresy.entries()].map(([okres, o]) => (
                    <tr key={okres} className="border-t border-gray-100">
                      <td className="py-1.5">{okres}</td>
                      <td className="py-1.5 text-right font-bold">{o.hra}</td>
                      <td className="py-1.5 text-right">{o.manazeri}</td>
                      <td className="py-1.5 text-right">{o.ai}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.podleDnu.length === 0 && (
            <div className="text-sm text-muted">
              Zatím nic. Záznam se plní od nasazení, první čísla přijdou po nejbližším denním ticku.
            </div>
          )}

          {data.podleDnu.length > 0 && (
            <button onClick={() => setShowDays((v) => !v)} aria-expanded={showDays}
              className="text-sm text-pitch-600 underline mb-2">
              {showDays ? "Skrýt rozpis po dnech" : `Rozpis po dnech (${data.podleDnu.length} řádků)`}
            </button>
          )}

          {data.podleDnu.length > 0 && showDays && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-muted text-left">
                  <th className="py-1">den</th><th className="py-1">okres</th>
                  <th className="py-1 text-right">hra</th><th className="py-1 text-right">manažeři</th>
                  <th className="py-1 text-right">AI</th>
                </tr></thead>
                <tbody>
                  {data.podleDnu.map((r, i) => (
                    <tr key={i} className="border-t border-gray-100">
                      <td className="py-1.5 whitespace-nowrap">{r.den}</td>
                      <td className="py-1.5">{r.district ?? "-"}</td>
                      <td className="py-1.5 text-right font-bold">{r.vytvorila_hra}</td>
                      <td className="py-1.5 text-right">{r.od_manazeru}</td>
                      <td className="py-1.5 text-right">{r.od_ai}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.prestupovka.length > 0 && (
            <div className="mt-4">
              <div className="text-sm font-bold mb-1">Přestupovka (inzeráty)</div>
              <div className="text-sm text-muted mb-2">
                Vypsané hráče na přestupovku nikdo netvoří, jsou to lidé, co už v klubech jsou.
              </div>
              <table className="w-full text-sm">
                <thead><tr className="text-muted text-left">
                  <th className="py-1">den</th><th className="py-1 text-right">od manažerů</th>
                  <th className="py-1 text-right">od AI</th>
                </tr></thead>
                <tbody>
                  {data.prestupovka.map((r, i) => (
                    <tr key={i} className="border-t border-gray-100">
                      <td className="py-1.5 whitespace-nowrap">{r.den}</td>
                      <td className="py-1.5 text-right">{r.od_manazeru}</td>
                      <td className="py-1.5 text-right">{r.od_ai}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ── Propojené kluby ── */

interface LinkedClub { teamId: string; name: string; email: string | null; district: string | null }
interface PairClub extends LinkedClub { groupId: string | null }
interface ClubLinksData {
  groups: Array<{ groupId: string; clubs: Array<LinkedClub & { note: string | null; linkedAt: string }> }>;
  pairs: Array<{ a: PairClub; b: PairClub; friendlies: number; transfers: number; loans: number; money: number; linked: boolean }>;
  offPriceTransfers?: Array<{
    offerId: string; resolvedAt: string; playerId: string; playerName: string; age: number | null; position: string | null;
    rating: number | null; buyer: { teamId: string; name: string }; seller: { teamId: string; name: string };
    paid: number; swapValue: number; marketValue: number; ratio: number; linked: boolean;
  }>;
}

/** Podezřelých dvojic bývá desítky, nejdřív stačí ty nejčastější. */
const PAIRS_SHOWN = 10;

/** Příkaz, který propojí dvojici v databázi. Klub, který už ve skupině je, zůstane, druhý se k němu přidá. */
function linkCommand(pair: ClubLinksData["pairs"][number]): string | null {
  const { a, b } = pair;
  if (a.groupId && b.groupId && a.groupId !== b.groupId) return null;
  const groupId = a.groupId ?? b.groupId ?? `g-${a.teamId.slice(0, 8)}`;
  const note = `${pocet(pair.friendlies, "přátelák", "přáteláky", "přáteláků")}, ${pocet(pair.transfers + pair.loans, "obchod", "obchody", "obchodů")}`;
  const rows = [a, b].filter((club) => !club.groupId).map((club) => `("${club.teamId}", "${groupId}", "${note}")`);
  // Produkční DB jen z produkční domény. Localhost běží proti testovací.
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  const dbName = host.endsWith("prales.fun") && !host.includes("test") ? "prales-db-prod" : "prales-db-test";
  return `npx wrangler d1 execute ${dbName} --remote --command 'INSERT INTO club_links (team_id, group_id, note) VALUES ${rows.join(", ")}'`;
}

function ClubLinksSection() {
  const [data, setData] = useState<ClubLinksData | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [showAllPairs, setShowAllPairs] = useState(false);

  useEffect(() => {
    apiFetch<ClubLinksData>("/api/admin/club-links")
      .then(setData)
      .catch((e) => { console.error("propojené kluby:", e); setError("Přehled se nepodařilo načíst."); });
  }, []);

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    } catch (e) {
      console.error("kopírování příkazu:", e);
    }
  };

  if (error) return <div className="card p-4 text-sm text-card-red">{error}</div>;
  if (!data) return <div className="card p-4 text-sm text-muted">Načítám…</div>;

  return (
    <div className="space-y-3">
      <div className="card p-4">
        <SectionLabel>🔗 Propojené kluby</SectionLabel>
        <div className="text-sm text-muted mb-3">
          Kluby jednoho člověka. Mezi sebou nesmí přestupovat, hostovat, podepsat propuštěného hráče
          ani sázet na zápasy toho druhého. Profil týmu ukazuje „Stejný majitel jako…“.
        </div>
        {data.groups.length === 0 && <div className="text-sm text-muted">Zatím žádné propojení.</div>}
        <div className="grid gap-2 sm:grid-cols-2">
          {data.groups.map((g) => (
            <div key={g.groupId} className="rounded-soft bg-gray-50 p-3">
              <div className="text-sm text-muted mb-1">skupina {g.groupId}</div>
              {g.clubs.map((club) => (
                <div key={club.teamId} className="text-sm py-0.5">
                  <a href={`/tym/${club.teamId}`} className="font-heading font-bold text-base hover:underline">{club.name}</a>
                  <span className="text-muted"> · {club.district ?? "?"} · {club.email ?? "bez e-mailu"}</span>
                  {club.note && <div className="text-muted italic">{club.note}</div>}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="card p-4">
        <SectionLabel>🕵️ Podezřelé dvojice</SectionLabel>
        <div className="text-sm text-muted mb-3">
          Kdo spolu nejčastěji hraje přáteláky a uzavírá obchody. Nic se tu netrestá, rozhoduješ ty.
          Propojení zapíše příkaz, který si zkopíruješ a pustíš v terminálu.
        </div>
        {data.pairs.length === 0 && <div className="text-sm text-muted">Žádná dvojice nestojí za pohled.</div>}
        <div className="grid gap-2 lg:grid-cols-2">
          {(showAllPairs ? data.pairs : data.pairs.slice(0, PAIRS_SHOWN)).map((p) => {
            const key = `${p.a.teamId}|${p.b.teamId}`;
            const command = p.linked ? null : linkCommand(p);
            return (
              <div key={key} className="rounded-soft border border-gray-200 p-3">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <a href={`/tym/${p.a.teamId}`} className="font-heading font-bold text-base hover:underline">{p.a.name}</a>
                  <span className="text-muted">a</span>
                  <a href={`/tym/${p.b.teamId}`} className="font-heading font-bold text-base hover:underline">{p.b.name}</a>
                  {p.linked && <span className="text-sm font-heading font-bold text-pitch-600">propojené</span>}
                </div>
                <div className="text-sm mt-1">
                  {pocet(p.friendlies, "přátelák", "přáteláky", "přáteláků")} · {pocet(p.transfers, "přestup", "přestupy", "přestupů")} · {pocet(p.loans, "hostování", "hostování", "hostování")} · {p.money.toLocaleString("cs")} Kč
                </div>
                <div className="text-sm text-muted break-all">
                  {p.a.email ?? "?"} ({p.a.district ?? "?"}) · {p.b.email ?? "?"} ({p.b.district ?? "?"})
                </div>
                {!p.linked && (command ? (
                  <button onClick={() => copy(key, command)}
                    className="mt-2 px-3 py-1.5 rounded-soft text-sm font-heading font-bold bg-gray-100 hover:bg-gray-200">
                    {copied === key ? "Zkopírováno" : "Zkopírovat příkaz k propojení"}
                  </button>
                ) : (
                  <div className="mt-2 text-sm text-muted">Každý klub je v jiné skupině, spoj je ručně.</div>
                ))}
              </div>
            );
          })}
        </div>
        {data.pairs.length > PAIRS_SHOWN && (
          <button onClick={() => setShowAllPairs((v) => !v)} className="text-sm text-pitch-600 underline mt-3">
            {showAllPairs ? "Jen prvních deset" : `Zobrazit všechny dvojice (${data.pairs.length})`}
          </button>
        )}
      </div>

      <div className="card p-4">
        <SectionLabel>💸 Přestupy mimo tržní cenu</SectionLabel>
        <div className="text-sm text-muted mb-3">
          Přestupy mezi lidskými kluby za posledních 30 dní s cenou nad trojnásobkem nebo pod třetinou tržní hodnoty.
          Tržní hodnota je z dnešního hodnocení hráče. Nic se tu neblokuje.
        </div>
        {(data.offPriceTransfers ?? []).length === 0 && <div className="text-sm text-muted">Žádný takový přestup.</div>}
        <div className="grid gap-2 lg:grid-cols-2">
          {(data.offPriceTransfers ?? []).map((t) => (
            <div key={t.offerId} className="rounded-soft border border-gray-200 p-3">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <a href={`/hrac/${t.playerId}`} className="font-heading font-bold text-base hover:underline">{t.playerName}</a>
                <span className="text-sm text-muted">{t.position ?? "?"} · {t.age ?? "?"} let · hodnocení {t.rating ?? "?"}</span>
                {t.linked && <span className="text-sm font-heading font-bold text-pitch-600">propojené kluby</span>}
              </div>
              <div className="text-sm mt-1">
                <a href={`/tym/${t.seller.teamId}`} className="hover:underline">{t.seller.name}</a>
                {" → "}
                <a href={`/tym/${t.buyer.teamId}`} className="hover:underline">{t.buyer.name}</a>
                {" · "}{new Date(t.resolvedAt).toLocaleDateString("cs")}
              </div>
              <div className="text-sm mt-1">
                Zaplaceno {t.paid.toLocaleString("cs")} Kč
                {t.swapValue > 0 && ` a hráči za ${t.swapValue.toLocaleString("cs")} Kč`}
                {" · "}tržní hodnota {t.marketValue.toLocaleString("cs")} Kč
                {" · "}<span className="font-heading font-bold">{t.ratio.toLocaleString("cs")}×</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Cislo({ popisek, hodnota, zvyraznit }: { popisek: string; hodnota: number; zvyraznit?: boolean }) {
  return (
    <div className={`rounded-soft p-3 text-center ${zvyraznit ? "bg-pitch-50 border border-pitch-500" : "bg-gray-50"}`}>
      <div className="font-heading font-bold text-xl">{hodnota}</div>
      <div className="text-sm text-muted">{popisek}</div>
    </div>
  );
}
