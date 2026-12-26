import type { Metadata } from "next";
import { InvitePageClient } from "./client";

export const runtime = "edge";

const API = process.env.NEXT_PUBLIC_API_URL ?? "https://api.prales.fun";

interface TeamData {
  id: string;
  name: string;
  village_name: string;
  district: string;
  region: string;
  primary_color: string;
  secondary_color: string;
  badge_pattern: string;
  reputation: number;
  league_id: string;
}

interface ManagerData {
  name: string;
  backstory: string;
  age: number;
  avatar: Record<string, unknown> | null;
}

async function fetchTeam(teamId: string): Promise<TeamData | null> {
  try {
    const r = await fetch(`${API}/api/teams/${teamId}`, { cache: "no-store" });
    if (!r.ok) return null;
    return r.json();
  } catch (e) {
    console.warn("pozvánka: načtení týmu", e);
    return null;
  }
}

async function fetchManager(teamId: string): Promise<ManagerData | null> {
  try {
    const r = await fetch(`${API}/api/teams/${teamId}/manager`, { cache: "no-store" });
    if (!r.ok) return null;
    return r.json();
  } catch (e) {
    console.warn("pozvánka: načtení trenéra", e);
    return null;
  }
}

async function fetchPosition(teamId: string): Promise<number | null> {
  try {
    const r = await fetch(`${API}/api/teams/${teamId}/standings`, { cache: "no-store" });
    if (!r.ok) return null;
    const standings = await r.json();
    const idx = standings.findIndex?.((t: { team_id: string }) => t.team_id === teamId);
    return idx >= 0 ? idx + 1 : null;
  } catch (e) {
    console.warn("pozvánka: načtení tabulky", e);
    return null;
  }
}

/** Číslo právě hrané sezóny pro text pozvánky. Když se nenačte, text se obejde bez něj. */
async function fetchSeason(): Promise<number | null> {
  try {
    const r = await fetch(`${API}/api/public/landing`, { cache: "no-store" });
    if (!r.ok) return null;
    const data = await r.json() as { stats?: { season?: number | null } };
    return data.stats?.season ?? null;
  } catch (e) {
    console.warn("pozvánka: načtení sezóny", e);
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ teamId: string }> }): Promise<Metadata> {
  const { teamId } = await params;
  const [team, manager] = await Promise.all([fetchTeam(teamId), fetchManager(teamId)]);

  if (!team) {
    return { title: "Prales", robots: { index: false, follow: true } };
  }

  const managerName = manager?.name ?? "Trenér";
  const title = `${team.name} tě vyzývá! | Prales`;
  // Obec by za „z" musela být ve 2. pádě (z Lhoty). Název klubu za „z klubu" se neskloňuje.
  const description = `${managerName} z klubu ${team.name} tě zve do okresního přeboru ${team.district}. Přijmi výzvu a založ si svůj tým!`;

  return {
    title,
    description,
    // Pozvánky jsou skoro stejné stránky pro konkrétní lidi, do vyhledávače nepatří. Náhled odkazu funguje dál.
    robots: { index: false, follow: true },
    openGraph: {
      title,
      description,
      url: `/pozvanka/${teamId}`,
      type: "website",
      siteName: "Prales",
      locale: "cs_CZ",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function InvitePage({ params }: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await params;
  const [team, manager, position, season] = await Promise.all([
    fetchTeam(teamId),
    fetchManager(teamId),
    fetchPosition(teamId),
    fetchSeason(),
  ]);

  if (!team) {
    return (
      <main className="min-h-dvh bg-auth flex items-center justify-center">
        <div className="text-white text-center">
          <h1 className="text-2xl font-heading font-bold mb-2">Tým nenalezen</h1>
          <p className="text-white/50 mb-6">Tento odkaz je neplatný.</p>
          <a href="/" className="btn btn-primary-dark">Zpět na hlavní stránku</a>
        </div>
      </main>
    );
  }

  return <InvitePageClient team={team} manager={manager} position={position} season={season} />;
}
