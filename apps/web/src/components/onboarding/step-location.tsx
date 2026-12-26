"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import type { DistrictStart, VillageSelection } from "@/app/onboarding/page";
import { apiFetch } from "@/lib/api";
import { takeLandingVillage } from "@/lib/landing-village";
import { Button, PageLoading } from "@/components/ui";

type Village = {
  id: string;
  name: string;
  district: string;
  region: string;
  population: number;
  size: string;
  /** 1 = v obci už nejde založit další klub (je jich tam moc). */
  registration_locked?: number;
};

type Stats = {
  villageCounts: Record<string, number>;
  districtCounts: Record<string, number>;
  regionCounts: Record<string, number>;
  fullDistricts?: string[];
};

type Step = "region" | "district" | "village";

function getSizeBadge(size: string): { label: string; bg: string; text: string } {
  switch (size) {
    case "hamlet": return { label: "Hardcore", bg: "bg-card-red/10", text: "text-card-red" };
    case "village": return { label: "Výzva", bg: "bg-gold-500/10", text: "text-gold-600" };
    case "town": return { label: "Dobrý start", bg: "bg-pitch-500/8", text: "text-pitch-500" };
    default: return { label: "Easy", bg: "bg-pitch-100", text: "text-pitch-400" };
  }
}

interface Props {
  onSelect: (village: VillageSelection) => void;
  allowedDistricts: string[];
  /** Co klub v okrese čeká: hrající liga, nová liga, nebo přípravné období. */
  districtStarts?: Record<string, DistrictStart | null>;
}

function toSelection(v: Village): VillageSelection {
  return { id: v.id, name: v.name, district: v.district, region: v.region, population: v.population, size: v.size };
}

/** Věta o tom, kdy se v okrese začne hrát. Hráč ji má vidět dřív, než klub založí. */
function startNote(district: string, start: DistrictStart | null | undefined): string | null {
  if (!start || start.mode === "join") return null;
  if (start.mode === "new_league") return `V okrese ${district} zakládáš novou ligu. Ostatní kluby zatím povedou AI trenéři a hrát se začne během pár dní.`;
  const after = start.startsAfter ? new Date(start.startsAfter) : null;
  const date = after && !Number.isNaN(after.getTime()) ? ` po ${after.getDate()}. ${after.getMonth() + 1}.` : "";
  return `V okrese ${district} zakládáš novou ligu, ale do konce sezóny už zbývá málo hracích dnů. Liga začne až s novou sezónou${date || "."} Do té doby tě čeká přípravné období: trénink, přestupy a přáteláky.`;
}

export function StepLocation({ onSelect, allowedDistricts, districtStarts }: Props) {
  const [villages, setVillages] = useState<Village[]>([]);
  const [stats, setStats] = useState<Stats>({ villageCounts: {}, districtCounts: {}, regionCounts: {} });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<Step>("region");
  const [selectedRegion, setSelectedRegion] = useState("");
  const [selectedDistrict, setSelectedDistrict] = useState("");
  // Obec z úvodní mapy, která čeká na potvrzení (v okrese se teprve zakládá liga).
  const [fromMap, setFromMap] = useState<Village | null>(null);
  const latest = useRef({ onSelect, districtStarts });
  latest.current = { onSelect, districtStarts };

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setLoadError(false);
    Promise.all([
      apiFetch<Village[]>("/api/villages"),
      apiFetch<Stats>("/api/villages/stats").catch(() => ({ villageCounts: {}, districtCounts: {}, regionCounts: {}, fullDistricts: [] })),
    ]).then(([v, s]) => {
      if (cancelled) return;
      const available = v.filter(village => allowedDistricts.includes(village.district));
      setVillages(available);
      if (allowedDistricts.length === 1) {
        setSelectedDistrict(allowedDistricts[0]);
        setSelectedRegion(available[0]?.region ?? "");
        setStep("village");
      }
      setStats(s);
      // Obec už si hráč vybral na úvodní mapě. Přeskočit výběr jde jen tam, kde mu není co říct
      // o začátku ligy; jinak se obec nabídne nahoře k potvrzení.
      const wanted = takeLandingVillage();
      const chosen = wanted && available.find(village => village.district === wanted.district && village.name === wanted.name && !village.registration_locked);
      if (chosen && !(s.fullDistricts ?? []).includes(chosen.district)) {
        if (!startNote(chosen.district, latest.current.districtStarts?.[chosen.district])) { latest.current.onSelect(toSelection(chosen)); return; }
        setSelectedRegion(chosen.region); setSelectedDistrict(chosen.district); setStep("village"); setFromMap(chosen);
      }
      setLoading(false);
    }).catch(() => { if (!cancelled) { setLoadError(true); setLoading(false); } });
    return () => { cancelled = true; };
  }, [allowedDistricts, attempt]);

  const fullDistrictsSet = useMemo(() => new Set(stats.fullDistricts ?? []), [stats]);

  // Derived data
  const regions = useMemo(() => {
    const map = new Map<string, { count: number; villages: number }>();
    for (const v of villages) {
      const existing = map.get(v.region) || { count: 0, villages: 0 };
      existing.villages++;
      map.set(v.region, existing);
    }
    return [...map.entries()]
      .map(([name, data]) => ({
        name,
        villages: data.villages,
        players: stats.regionCounts[name] ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "cs"));
  }, [villages, stats]);

  const districts = useMemo(() => {
    if (!selectedRegion) return [];
    const map = new Map<string, number>();
    for (const v of villages) {
      if (v.region !== selectedRegion) continue;
      map.set(v.district, (map.get(v.district) ?? 0) + 1);
    }
    return [...map.entries()]
      .map(([name, villageCount]) => ({
        name,
        villages: villageCount,
        players: stats.districtCounts[name] ?? 0,
        isFull: fullDistrictsSet.has(name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "cs"));
  }, [villages, selectedRegion, stats, fullDistrictsSet]);

  const districtVillages = useMemo(() => {
    if (!selectedDistrict) return [];
    return villages
      .filter((v) => v.district === selectedDistrict)
      .sort((a, b) => a.name.localeCompare(b.name, "cs"));
  }, [villages, selectedDistrict]);

  function handleRegion(region: string) {
    setSelectedRegion(region);
    setStep("district");
  }

  function handleDistrict(district: string) {
    if (fullDistrictsSet.has(district)) return; // Blocked because the league is full.
    setSelectedDistrict(district);
    setStep("village");
  }

  function handleBack() {
    if (step === "village") { setStep("district"); setSelectedDistrict(""); }
    else if (step === "district") { setStep("region"); setSelectedRegion(""); }
  }

  const breadcrumb = step === "region" ? "Vyber kraj" : step === "district" ? selectedRegion : `${selectedRegion} › ${selectedDistrict}`;

  return (
    <div className="flex-1 flex flex-col p-5 sm:p-8 w-full max-w-3xl mx-auto">
      <div className="mb-6">
        <p className="text-label mb-2">Krok 1 ze 4</p>
        <h2 className="text-h1 text-ink">Kde hraješ?</h2>
        <p className="text-muted mt-1">{breadcrumb}</p>
      </div>

      {step !== "region" && allowedDistricts.length !== 1 && (
        <button onClick={handleBack} className="btn btn-ghost btn-sm mb-4 -ml-2 self-start">
          &#8592; Zpět
        </button>
      )}

      {loadError ? <div role="alert"><p>Obce se nepodařilo načíst.</p><button className="btn btn-primary mt-3" onClick={() => setAttempt(v => v + 1)}>Zkusit znovu</button></div> : loading ? (
        <PageLoading />
      ) : step === "region" ? (
        /* ═══ Region selection ═══ */
        <>
        <div className="bg-pitch-50 border border-pitch-200 rounded-xl px-4 py-3 mb-4 text-sm text-pitch-800 leading-relaxed">
          Vybíráš jen z okresů s připravenými daty a otevřenou registrací týmů.
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {regions.map((r) => (
            <button
              key={r.name}
              onClick={() => handleRegion(r.name)}
              className="card card-hover p-4 text-left flex items-center justify-between"
            >
              <div>
                <div className="font-heading font-bold text-base">{r.name}</div>
                <div className="text-sm text-muted">{r.villages} obcí</div>
              </div>
              <div className="text-right">
                <div className={`font-heading font-bold text-lg ${r.players > 0 ? "text-pitch-500" : "text-muted-light"}`}>{r.players}</div>
                <div className="text-micro text-muted">hráčů</div>
              </div>
            </button>
          ))}
        </div>
        </>
      ) : step === "district" ? (
        /* ═══ District selection ═══ */
        <>
        <div className="bg-pitch-50 border border-pitch-200 rounded-xl px-4 py-3 mb-4 text-sm text-pitch-800 leading-relaxed">
          Tyhle okresy už jsou připravené. Vyber si soutěž pro svůj klub.
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {districts.map((d) => (
            <button
              key={d.name}
              onClick={() => handleDistrict(d.name)}
              disabled={d.isFull}
              className={`card p-4 text-left flex items-center justify-between ${
                d.isFull ? "opacity-50 cursor-not-allowed" : "card-hover"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <div className="font-heading font-bold text-base">{d.name}</div>
                  {d.isFull && (
                    <span className="text-micro font-heading font-bold px-2 py-0.5 rounded-control bg-card-red/10 text-card-red whitespace-nowrap">
                      Liga plná
                    </span>
                  )}
                </div>
                <div className="text-sm text-muted">
                  {d.isFull ? "Připravujeme nižší soutěž" : `${d.villages} obcí`}
                </div>
              </div>
              <div className="text-right shrink-0 ml-2">
                <div className={`font-heading font-bold text-lg ${d.players > 0 ? "text-pitch-500" : "text-muted-light"}`}>{d.players}</div>
                <div className="text-micro text-muted">hráčů</div>
              </div>
            </button>
          ))}
        </div>
        </>
      ) : (
        /* ═══ Village selection ═══ */
        <>
          {startNote(selectedDistrict, districtStarts?.[selectedDistrict]) && (
            <div role="status" className="bg-gold-50 border border-gold-300 rounded-xl px-4 py-3 mb-4 text-sm text-ink leading-relaxed">
              {startNote(selectedDistrict, districtStarts?.[selectedDistrict])}
            </div>
          )}
          {fromMap?.district === selectedDistrict && (
            <Button size="lg" className="w-full mb-4" onClick={() => onSelect(toSelection(fromMap))}>Založit klub v obci {fromMap.name}</Button>
          )}
          <p className="text-sm text-muted mb-3">{districtVillages.length} obcí v okrese {selectedDistrict}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {districtVillages.map((v) => {
              const badge = getSizeBadge(v.size);
              const playerCount = stats.villageCounts[v.id] ?? 0;
              const locked = !!v.registration_locked;
              return (
                <button
                  key={v.id}
                  disabled={locked}
                  onClick={() => onSelect(toSelection(v))}
                  className={`card p-4 text-left flex items-center gap-3 ${locked ? "opacity-60 cursor-not-allowed" : "card-hover"}`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="font-heading font-bold text-base truncate">{v.name}</div>
                    <div className="text-sm text-muted">{v.population.toLocaleString("cs")} obyvatel</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {playerCount > 0 && (
                      <div className="text-center">
                        <div className="font-heading font-bold text-pitch-500 text-sm">{playerCount}</div>
                        <div className="text-micro text-muted">hráčů</div>
                      </div>
                    )}
                    {locked ? (
                      <span className="text-micro font-heading font-bold px-2 py-1 rounded-control bg-surface text-ink">
                        Obsazeno
                      </span>
                    ) : (
                      <span className={`text-micro font-heading font-bold px-2 py-1 rounded-control ${badge.bg} ${badge.text}`}>
                        {badge.label}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
