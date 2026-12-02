import { ImageResponse } from "next/og";
import { LOGO_WORDMARK_LIGHT_DATA_URI } from "@/lib/brand-logo-data";

export const runtime = "edge";
export const alt = "Prales: pozvánka do okresního fotbalu";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

export default async function Image({ params }: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await params;

  let teamName = "Prales";
  let villageName = "";
  let district = "";
  let managerName = "";
  let color = "#2D5F2D";
  let initials = "P";

  try {
    const [teamRes, mgrRes] = await Promise.all([
      fetch(`${API}/api/teams/${teamId}`).then((r) => r.json()).catch((e) => { console.warn("obrázek pozvánky: tým", e); return null; }),
      fetch(`${API}/api/teams/${teamId}/manager`).then((r) => r.json()).catch((e) => { console.warn("obrázek pozvánky: trenér", e); return null; }),
    ]);
    if (teamRes?.name) {
      teamName = teamRes.name;
      villageName = teamRes.village_name || "";
      district = teamRes.district || "";
      color = teamRes.primary_color || "#2D5F2D";
      initials = teamName.split(" ").map((w: string) => w[0]).filter(Boolean).slice(0, 3).join("").toUpperCase();
    }
    if (mgrRes?.name) managerName = mgrRes.name;
  } catch (e) {
    // Obrázek se vykreslí s výchozími hodnotami.
    console.warn("obrázek pozvánky:", e);
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #0f170f 0%, #1e2d1e 50%, #0f170f 100%)",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        {/* Logo */}
        {/* eslint-disable-next-line @next/next/no-img-element -- generátor náhledu umí jen <img> */}
        <img src={LOGO_WORDMARK_LIGHT_DATA_URI} alt="Prales" width={157} height={80} style={{ marginBottom: 24 }} />

        {/* Badge */}
        <div
          style={{
            width: 100,
            height: 100,
            borderRadius: 24,
            background: color,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 36,
            fontWeight: 800,
            color: "white",
            marginBottom: 24,
            boxShadow: `0 0 60px ${color}66`,
          }}
        >
          {initials}
        </div>

        {/* Team name */}
        <div style={{ fontSize: 48, fontWeight: 800, color: "white", marginBottom: 8 }}>
          {teamName}
        </div>

        {/* Location */}
        <div style={{ fontSize: 20, color: "rgba(255,255,255,0.4)", marginBottom: 32 }}>
          {villageName}{district ? ` \u00B7 ${district}` : ""}
        </div>

        {/* Challenge */}
        <div
          style={{
            display: "flex",
            background: "rgba(255,255,255,0.05)",
            borderRadius: 16,
            padding: "20px 40px",
            border: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          <div style={{ fontSize: 24, color: "rgba(255,255,255,0.8)" }}>
            {managerName ? `${managerName} tě vyzývá!` : "Přijmi výzvu!"}
          </div>
        </div>

        {/* CTA */}
        <div
          style={{
            display: "flex",
            marginTop: 32,
            background: "#2D5F2D",
            borderRadius: 12,
            padding: "14px 32px",
            fontSize: 20,
            fontWeight: 700,
            color: "white",
          }}
        >
          {"Založ si svůj tým zdarma"}
        </div>
      </div>
    ),
    { ...size },
  );
}
