"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTeam } from "@/context/team-context";
import { apiFetch, type Player } from "@/lib/api";
import { Button, Spinner } from "@/components/ui";
import { NapovedaOnboarding } from "@/components/ui/napoveda";
import { StepLocation } from "@/components/onboarding/step-location";
import { StepManager } from "@/components/onboarding/step-manager";
import { StepClubName } from "@/components/onboarding/step-club-name";
import { StepTeam } from "@/components/onboarding/step-team";
import { StepReveal } from "@/components/onboarding/step-reveal";
import { pushStep, replaceStep, seedSteps, stepInHistory } from "@/lib/onboarding-history";
import type { DistrictStart, ManagerBackstory } from "@okresni-masina/shared";

interface OnboardingState {
  village: VillageSelection | null;
  managerName: string;
  managerBackstory: ManagerBackstory | null;
  managerAvatar: Record<string, unknown> | null;
  teamName: string;
  stadiumName: string;
  sponsor?: {
    sponsorId?: number;
    name: string;
    type: string;
    seasonBonus: number;
    seasons: number;
    terminationFee: number;
    isNamingRights: boolean;
  };
  primaryColor: string;
  secondaryColor: string;
  createdTeamId: string | null;
  players: Player[];
}

export interface VillageSelection {
  id: string;
  name: string;
  code?: string;
  district: string;
  region: string;
  population: number;
  category?: string;
  size?: string;
  pitchType?: string;
  baseBudget?: number;
}

interface ReclaimOffer {
  teamId: string;
  name: string;
}

/** Bývalý vlastník klubu, který mezitím vedl AI trenér, se může vrátit místo zakládání nového. */
function ReclaimCard({ offer, busy, error, onReclaim, newClubBelow }: { offer: ReclaimOffer; busy: boolean; error: string; onReclaim: () => void; newClubBelow: boolean }) {
  return (
    <div className="card p-5 w-full max-w-lg mx-auto text-left">
      <p className="font-heading font-bold text-lg mb-1">Tvůj klub na tebe čeká</p>
      <p className="text-sm mb-4">
        Zatímco jsi byl pryč, vedl klub AI trenér. Můžeš se vrátit i se svým trenérem a převzít klub
        v tom stavu, v jakém ho nechal.
      </p>
      <button className="btn btn-primary w-full" disabled={busy} onClick={onReclaim}>
        {busy ? "Vracíme tě ke klubu..." : `Vrátit se ke klubu ${offer.name}`}
      </button>
      {error && <p className="text-sm text-card-red mt-3">{error}</p>}
      {newClubBelow && <p className="text-sm text-muted mt-3">Nebo níž založ úplně nový klub.</p>}
    </div>
  );
}

const EMPTY_STATE: OnboardingState = {
  village: null, managerName: "", managerBackstory: null, managerAvatar: null,
  teamName: "", stadiumName: "", sponsor: undefined,
  primaryColor: "#2D5F2D", secondaryColor: "#FFFFFF", createdTeamId: null, players: [],
};

/** Nejdál, kam se s vyplněnými údaji dá dojít. */
function furthestStep(state: OnboardingState): number {
  if (!state.village) return 1;
  if (!state.managerName) return 2;
  return state.teamName ? 4 : 3;
}

function restoreOnboarding(): { step: number; state: OnboardingState } {
  if (typeof window === "undefined") return { step: 1, state: EMPTY_STATE };

  const savedState = sessionStorage.getItem("onboarding_state");
  const savedStep = sessionStorage.getItem("onboarding_step");

  if (!savedState || !savedStep) return { step: 1, state: EMPTY_STATE };

  let parsed: OnboardingState;
  try { parsed = JSON.parse(savedState); } catch { return { step: 1, state: EMPTY_STATE }; }

  // If team was already created, go to reveal step (step 5)
  if (parsed.createdTeamId) {
    return { step: 5, state: parsed };
  }

  // Návrat na starší záznam v historii otevře jeho krok, jinak platí poslední rozdělaný.
  // Validate step has required data. If not, fall back to the highest valid step.
  return { step: Math.min(stepInHistory() ?? (Number(savedStep) || 1), furthestStep(parsed)), state: parsed };
}

/** Kde smí účet založit klub (z /api/registration/access). */
interface RegistrationAccess {
  /** Okres, na který je účet zamčený. */
  district: string | null;
  name: string;
  districts: string[];
  homeFull?: boolean;
  /** Domovský okres zavřel správce, liga v něm tedy nemusí být plná. */
  homeClosed?: boolean;
  /** V domovském okrese právě zakládá první klub zakladatel ligy. */
  homeHeld?: boolean;
  /** Kdy se domovský okres nejpozději otevře ostatním (ISO). Null = neví se. */
  homeOpensAt?: string | null;
  starts?: Record<string, DistrictStart | null>;
}

/** Kdy se okres otevře: „do 14:35“, u delšího čekání i s datem. */
function opensAtText(iso: string | null | undefined): string {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return "jakmile klub založí";
  const time = at.toLocaleTimeString("cs-CZ", { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString()
    ? `do ${time}`
    : `do ${at.getDate()}. ${at.getMonth() + 1}. ${time}`;
}

export default function OnboardingPage() {
  const restored = restoreOnboarding();
  const [step, setStep] = useState(restored.step);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const { token, isLoading, teamId, setTeam } = useTeam();
  const router = useRouter();

  const [access, setAccess] = useState<RegistrationAccess | null>(null);
  const [accessError, setAccessError] = useState("");
  const [accessAttempt, setAccessAttempt] = useState(0);
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setAccessError("");
    apiFetch<RegistrationAccess>("/api/registration/access")
      .then(data => {
        if (cancelled) return;
        setAccess(data);
        setState(previous => {
          if (previous.createdTeamId) return previous;
          if (previous.village && !data.districts.includes(previous.village.district)) {
            setStep(1);
            return { ...EMPTY_STATE, managerName: data.name };
          }
          return { ...previous, managerName: previous.managerName || data.name };
        });
      })
      .catch(() => { if (!cancelled) setAccessError("Připravenost okresu teď nejde ověřit. Zkus to znovu."); });
    return () => { cancelled = true; };
  }, [token, accessAttempt]);

  // Redirect to register if not authenticated
  useEffect(() => {
    // Kdo přišel na zakládání klubu bez účtu, chce hrát: registrace mu ukáže okresy,
    // kde se hraje a je volno, ne výzvu k založení nové ligy.
    if (!isLoading && !token) router.replace("/registrace?vstup=hra");
  }, [isLoading, token, router]);

  // Klub, který mezitím vedl AI trenér: bývalý vlastník se k němu může vrátit.
  const [reclaim, setReclaim] = useState<ReclaimOffer | null>(null);
  const [reclaiming, setReclaiming] = useState(false);
  const [reclaimError, setReclaimError] = useState("");
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    apiFetch<{ club: ReclaimOffer | null }>("/api/teams/reclaim-offer")
      .then((data) => { if (!cancelled) setReclaim(data.club); })
      .catch((e) => console.error("Nabídka návratu ke klubu se nenačetla:", e));
    return () => { cancelled = true; };
  }, [token]);

  async function handleReclaim() {
    if (!reclaim || reclaiming) return;
    setReclaiming(true);
    setReclaimError("");
    try {
      const result = await apiFetch<{ id: string; name: string }>("/api/teams/reclaim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId: reclaim.teamId }),
      });
      sessionStorage.removeItem("onboarding_step");
      sessionStorage.removeItem("onboarding_state");
      setTeam(result.id, result.name);
      router.push("/prehled");
    } catch (e) {
      console.error("Návrat ke klubu selhal:", e);
      setReclaimError((e as Error).message || "Návrat ke klubu se nepovedl, zkus to znovu.");
      setReclaiming(false);
    }
  }

  const [state, setState] = useState<OnboardingState>(restored.state);

  // If user already has a team AND we're not in reveal step, redirect to dashboard
  useEffect(() => {
    if (!isLoading && teamId && step < 5 && !state.createdTeamId) router.replace("/prehled");
  }, [isLoading, teamId, step, state.createdTeamId, router]);

  // Zpět a Vpřed v prohlížeči chodí po krocích zakládání, ne ven z něj.
  useEffect(() => {
    if (access && !teamId) seedSteps(step);
    // Jen po ověření okresu: do té doby kroky nejsou vidět a krok se ještě může vrátit na výběr obce.
  }, [access]);
  useEffect(() => {
    const onPopState = () => {
      const target = stepInHistory();
      if (target === null) return;
      if (state.createdTeamId) router.replace("/prehled");
      else setStep(Math.min(target, furthestStep(state)));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [state, router]);

  function goToStep(next: number) {
    pushStep(next);
    setStep(next);
  }
  const goBack = () => window.history.back();

  // Persist step + state to sessionStorage (but not step 5 / completed state)
  useEffect(() => {
    if (step < 5 && !state.createdTeamId) {
      sessionStorage.setItem("onboarding_step", String(step));
      sessionStorage.setItem("onboarding_state", JSON.stringify(state));
    }
  }, [step, state]);

  async function handleCreateTeam(teamName: string, primary: string, secondary: string, jerseyPattern?: string, badgePattern?: string) {
    if (!state.village || creating || !access?.districts.includes(state.village.district)) return;
    setCreating(true);
    setError("");

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const result = await apiFetch<{ id: string; name: string }>("/api/teams", {
        method: "POST",
        headers,
        body: JSON.stringify({
          villageId: state.village.id,
          name: teamName,
          primaryColor: primary,
          secondaryColor: secondary,
          managerName: state.managerName || undefined,
          managerBackstory: state.managerBackstory || undefined,
          managerAvatar: state.managerAvatar || undefined,
          jerseyPattern: jerseyPattern || undefined,
          badgePattern: badgePattern || undefined,
          stadiumName: state.stadiumName || undefined,
        }),
      });

      const players = await apiFetch<Player[]>(`/api/teams/${result.id}/players`);
      setTeam(result.id, result.name);

      // Clear onboarding persistence after completion.
      sessionStorage.removeItem("onboarding_step");
      sessionStorage.removeItem("onboarding_state");

      setState((s) => ({
        ...s,
        teamName,
        primaryColor: primary,
        secondaryColor: secondary,
        createdTeamId: result.id,
        players,
      }));

      replaceStep(5);
      setStep(5);
    } catch (e) {
      if ((e as any).status === 409 && (e as Error).message === "league_full") {
        setError("V tomto okrese už není volné místo v žádné soutěži. Vyber si prosím jiný okres.");
      } else {
        setError((e as Error).message);
      }
    } finally {
      setCreating(false);
    }
  }

  if (!access || (access.districts.length === 0 && !state.createdTeamId)) {
    return <main className="min-h-dvh bg-paper flex flex-col items-center justify-center gap-4 p-6">
      {reclaim && <ReclaimCard offer={reclaim} busy={reclaiming} error={reclaimError} onReclaim={handleReclaim} newClubBelow={false} />}
      <div className="card p-8 max-w-lg text-center">
        <h1 className="text-h1 mb-4">{access ? (access.homeClosed ? `Okres ${access.district} je zatím zavřený` : access.homeFull ? `Liga v okrese ${access.district} je plná` : "Tvůj okres se chystá na výkop") : "Ověřujeme tvůj okres"}</h1>
        <p className="mb-5">{accessError || (access?.homeClosed ? "Klub v něm teď založit nejde a jiný otevřený okres zatím není. Ozveme se, až ho otevřeme." : access?.homeFull ? "V tvém okrese teď není volný klub a jiný otevřený okres zatím není. Ozveme se, až se místo uvolní." : access?.homeHeld ? `První klub tu právě zakládá zakladatel ligy. Ostatním se okres otevře ${opensAtText(access.homeOpensAt)}.` : access ? "Týmy odemkneme po dokončení místních dat. Zatím dej dohromady partu kamarádů." : "Načítáme připravené okresy pro založení týmu.")}</p>
        {!access && !accessError ? <Spinner /> : <button className="btn btn-primary" onClick={() => setAccessAttempt(v => v + 1)}>Znovu ověřit stav</button>}
        <a href="/" className="block mt-6 underline">Zpátky do Pralesa</a>
      </div>
    </main>;
  }

  return (
    <main className="min-h-dvh flex flex-col bg-paper">
      {/* Header with progress */}
      <div className="bg-pitch-800 px-5 py-3 flex items-center justify-between">
        <img src="/brand/logo-wordmark.png" alt="Prales" width={720} height={367} className="h-8 w-auto" />
        <div className="flex items-center gap-2">
          {[1, 2, 3, 4, 5].map((s) => (
            <div key={s} className={`w-8 h-1.5 rounded-full transition-all ${s <= step ? "bg-pitch-400" : "bg-white/10"}`} />
          ))}
        </div>
      </div>

      <div className="flex-1 flex flex-col">
        {/* Návrat ke klubu, který mezitím vedl AI trenér, nad běžným založením */}
        {step === 1 && reclaim && !state.createdTeamId && (
          <div className="px-4 pt-4">
            <ReclaimCard offer={reclaim} busy={reclaiming} error={reclaimError} onReclaim={handleReclaim} newClubBelow />
          </div>
        )}

        {/* Účet zamčený na plný nebo zavřený okres si vybírá jiný otevřený. */}
        {step === 1 && access.homeFull && !state.createdTeamId && (
          <div className="px-4 pt-4 w-full max-w-3xl mx-auto">
            <div role="status" className="bg-gold-50 border border-gold-300 rounded-xl px-4 py-3 text-sm text-ink leading-relaxed">
              <strong>{access.homeClosed ? `Okres ${access.district} je zatím zavřený.` : `Liga v okrese ${access.district} je plná.`}</strong> Klub tu teď založit nejde. Vyber si jiný okres s volným místem, nejživější ligy jsou nahoře.
            </div>
          </div>
        )}

        {/* Okres čeká na klub svého zakladatele: buď chvíli počkat, nebo hrát jinde. */}
        {step === 1 && access.homeHeld && !state.createdTeamId && (
          <div className="px-4 pt-4 w-full max-w-3xl mx-auto">
            <div role="status" className="bg-gold-50 border border-gold-300 rounded-xl px-4 py-3 text-sm text-ink leading-relaxed">
              <strong>V okrese {access.district} právě zakládá klub první manažer.</strong> Ostatním se okres otevře {opensAtText(access.homeOpensAt)}. Můžeš chvíli počkat, nebo si založit klub v jiném okrese.
              <div className="mt-3"><Button variant="secondary" size="sm" onClick={() => setAccessAttempt(v => v + 1)}>Zkusit okres {access.district} znovu</Button></div>
            </div>
          </div>
        )}

        {/* Step 1: Location */}
        {step === 1 && (
          <StepLocation
            allowedDistricts={access.districts}
            districtStarts={access.starts}
            onSelect={(village) => {
              setState((s) => ({
                ...s,
                village,
                teamName: `SK ${village.name}`,
              }));
              goToStep(2);
            }}
          />
        )}

        {/* Step 2: Manager profile */}
        {step === 2 && state.village && (
          <StepManager
            villageName={state.village.name}
            initialName={state.managerName}
            initialBackstory={state.managerBackstory}
            initialAvatar={state.managerAvatar}
            onBack={goBack}
            onSubmit={(name, backstory, avatar) => {
              setState((s) => ({
                ...s,
                managerName: name,
                managerBackstory: backstory,
                managerAvatar: avatar,
              }));
              goToStep(3);
            }}
          />
        )}

        {/* Step 3: Club name */}
        {step === 3 && state.village && (
          <StepClubName
            village={state.village}
            initialTeamName={state.teamName}
            onBack={goBack}
            onSubmit={(data) => {
              setState((s) => ({
                ...s,
                teamName: data.teamName,
                stadiumName: data.stadiumName,
              }));
              goToStep(4);
            }}
          />
        )}

        {/* Step 4: Visual (colors, jersey, badge) */}
        {step === 4 && state.village && (
          <>
            <StepTeam
              village={state.village}
              teamName={state.teamName}
              primaryColor={state.primaryColor}
              secondaryColor={state.secondaryColor}
              onBack={goBack}
              onSubmit={handleCreateTeam}
              creating={creating}
            />
            {creating && (
              <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[var(--z-sheet)]">
                <div className="bg-white rounded-card p-8 flex flex-col items-center gap-3">
                  <Spinner />
                  <p className="font-heading font-bold text-pitch-500">{"Generuji tým..."}</p>
                </div>
              </div>
            )}
            {error && (
              <div className="fixed bottom-4 left-4 right-4 bg-card-red text-white p-4 rounded-card text-center">
                {error}
              </div>
            )}
          </>
        )}

        {/* Step 5: Reveal */}
        {step === 5 && state.createdTeamId && (
          <StepReveal
            village={state.village!}
            teamName={state.teamName}
            primaryColor={state.primaryColor}
            secondaryColor={state.secondaryColor}
            players={state.players}
            onComplete={() => router.push("/prehled")}
          />
        )}
      </div>

      <NapovedaOnboarding step={step === 1 ? "location" : step === 2 ? "manager" : step === 3 ? "club" : step === 4 ? "team" : "reveal"} />
    </main>
  );
}
