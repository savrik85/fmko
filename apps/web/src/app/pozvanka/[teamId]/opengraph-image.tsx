import { ImageResponse } from "next/og";
import { LOGO_WORDMARK_LIGHT_DATA_URI } from "@/lib/brand-logo-data";
import { OG_SIZE, OgBadge, ogImageOptions } from "@/lib/og-kit";

export const runtime = "edge";
export const alt = "Prales: pozvánka do okresního fotbalu";
export const size = OG_SIZE;
export const contentType = "image/png";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface InviteTeam {
  name: string; district: string | null; primary_color: string | null; secondary_color: string | null; badge_pattern: string | null;
  badge_primary_color: string | null; badge_secondary_color: string | null; badge_initials: string | null; badge_symbol: string | null;
}

async function fetchTeam(teamId: string): Promise<InviteTeam | null> {
  try {
    const r = await fetch(`${API}/api/teams/${encodeURIComponent(teamId)}`, { cache: "no-store" });
    if (!r.ok) {
      console.warn("obrázek pozvánky: tým se nenačetl", teamId, r.status);
      return null;
    }
    return (await r.json()) as InviteTeam;
  } catch (e) {
    console.warn("obrázek pozvánky: tým se nenačetl", teamId, e);
    return null;
  }
}

function initialsOf(name: string): string {
  return name.split(" ").map((w) => w[0]).filter(Boolean).slice(0, 3).join("").toUpperCase();
}

export default async function Image({ params }: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await params;
  const team = await fetchTeam(teamId);
  const name = team?.name ?? "Prales";

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", background: "#0d220d", padding: "60px 72px", color: "#ffffff", fontFamily: "Body" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%", width: 640 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- generátor náhledu umí jen <img> */}
          <img src={LOGO_WORDMARK_LIGHT_DATA_URI} alt="Prales" width={196} height={100} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontFamily: "Heading", fontSize: name.length > 22 ? 72 : 92, lineHeight: 1 }}>{team ? `${name} tě vyzývá!` : "Přijmi výzvu!"}</div>
            <div style={{ display: "flex", fontSize: 32, lineHeight: 1.35, marginTop: 26, color: "rgba(255,255,255,0.86)" }}>
              {team?.district ? `Založ si vlastní klub v okrese ${team.district} a hraj proti nim ligu.` : "Založ si vlastní klub a hraj okresní ligu."}
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 26, color: "rgba(255,255,255,0.86)" }}>Fotbalový manažer zdarma v prohlížeči</div>
        </div>
        <OgBadge
          primary={team?.badge_primary_color || team?.primary_color || "#2D5F2D"} secondary={team?.badge_secondary_color || team?.secondary_color || "#FFFFFF"}
          pattern={team?.badge_pattern ?? null} initials={team?.badge_initials || initialsOf(name)} symbol={team?.badge_symbol ?? null} size={390}
        />
      </div>
    ),
    ogImageOptions(),
  );
}
