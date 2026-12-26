import { ImageResponse } from "next/og";
import { OG_SIZE, OgBadge, ogImageOptions } from "@/lib/og-kit";

export const runtime = "edge";
export const alt = "Oficiální klubový web";
export const size = OG_SIZE;
export const contentType = "image/png";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

function initials(name: string): string {
  return name
    .split(" ")
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 3)
    .join("")
    .toUpperCase();
}

/** Zkrátí text na celá slova, ať motto nekončí uprostřed slova. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[\s,;:.]+$/, "")}…`;
}

export default async function Image({ params }: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await params;

  let name = "Fotbalový klub";
  let nickname = "";
  let motto = "";
  let village = "";
  let district = "";
  let leagueName = "Okresní soutěž";
  let stadiumName = "Místní hřiště";
  let capacity: number | null = null;
  let playerCount: number | null = null;
  let primary = "#2D5F2D";
  let secondary = "#FFFFFF";
  let badgeInitials = "";
  let badgeSymbol: string | null = null;
  let badgePattern: string | null = null;
  let badgePrimary = "";
  let badgeSecondary = "";
  let foundingYear: number | null = null;
  // Fotka vlastního stadionu z 3D modelu (JPEG) jako pozadí náhledu; bez ní obecný náhled
  let photoUrl: string | null = null;
  // Poslední výsledek z pohledu klubu, např. „Výhra 3:1 s Horní Lhota“
  let lastResult: string | null = null;

  try {
    const r = await fetch(`${API}/api/teams/${encodeURIComponent(decodeURIComponent(teamId))}/website`, { cache: "no-store" });
    if (r.ok) {
      const data = await r.json();
      if (data?.team) {
        const t = data.team;
        name = t.name || name;
        nickname = t.identity?.nickname || "";
        motto = t.identity?.motto || "";
        foundingYear = t.identity?.foundingYear || null;
        village = t.village?.name || "";
        district = t.village?.district || "";
        primary = t.primaryColor || t.badge?.primary || primary;
        secondary = t.secondaryColor || t.badge?.secondary || secondary;
        badgeInitials = t.badge?.customInitials || initials(name);
        badgeSymbol = t.badge?.symbol || null;
        badgePattern = t.badge?.pattern || null;
        badgePrimary = t.badge?.primary || primary;
        badgeSecondary = t.badge?.secondary || secondary;
        stadiumName = t.stadium?.name || stadiumName;
        capacity = t.stadium?.capacity || null;
        playerCount = data.roster?.aTeam?.length || null;
        leagueName = t.league?.name || leagueName;
        photoUrl = data.stadiumPhotos?.photos?.overview ?? null;
        const lm = data.matches?.lastMatch;
        if (lm?.opponent?.name) {
          const ours = lm.isHome ? lm.scoreHome : lm.scoreAway;
          const theirs = lm.isHome ? lm.scoreAway : lm.scoreHome;
          const word = ours > theirs ? "Výhra" : ours === theirs ? "Remíza" : "Prohra";
          lastResult = `${word} ${ours}:${theirs} s ${shorten(lm.opponent.name, 26)}`;
        }
      }
    } else if (r.status !== 404) {
      console.error("náhled klubu: API vrátilo chybu", teamId, r.status);
    }
  } catch (e) {
    // Bez dat se vykreslí obecný náhled, ale chybu chceme vidět v logu
    console.error("náhled klubu: načtení dat selhalo", teamId, e);
  }

  if (!badgeInitials) {
    badgeInitials = initials(name);
  }

  const nameSize = name.length > 25 ? 58 : name.length > 18 ? 70 : 84;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "50px 60px",
          background: `radial-gradient(circle at 85% 15%, ${primary}66 0%, #07100a 60%, #040805 100%)`,
          fontFamily: "Body",
          color: "#ffffff",
          position: "relative",
        }}
      >
        {photoUrl && (
          <img
            src={photoUrl}
            width={1200}
            height={630}
            style={{ position: "absolute", left: 0, top: 0, width: "1200px", height: "630px", objectFit: "cover" }}
          />
        )}
        {photoUrl && (
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: "1200px",
              height: "630px",
              display: "flex",
              background: "linear-gradient(90deg, rgba(4,8,5,0.92) 0%, rgba(4,8,5,0.78) 45%, rgba(4,8,5,0.35) 100%)",
            }}
          />
        )}
        {/* Subtle decorative stadium pitch lines in background */}
        <div
          style={{
            position: "absolute",
            right: "-100px",
            top: "-100px",
            width: "550px",
            height: "550px",
            borderRadius: "50%",
            border: "2px solid rgba(255,255,255,0.06)",
            display: "flex",
          }}
        />
        <div
          style={{
            position: "absolute",
            right: "50px",
            bottom: "-150px",
            width: "400px",
            height: "400px",
            borderRadius: "50%",
            border: "2px solid rgba(255,255,255,0.04)",
            display: "flex",
          }}
        />

        {/* Left Column: Team Crest / Badge */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            width: "320px",
            flexShrink: 0,
            gap: "16px",
          }}
        >
          <OgBadge primary={badgePrimary || primary} secondary={badgeSecondary || secondary} pattern={badgePattern} initials={badgeInitials} symbol={badgeSymbol} size={310} />

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "6px 18px",
              borderRadius: "20px",
              background: "rgba(0,0,0,0.5)",
              border: "1px solid rgba(255,255,255,0.15)",
              fontSize: "14px",
              fontWeight: 700,
              color: "#f5c542",
              textTransform: "uppercase",
              letterSpacing: "1.5px",
            }}
          >
            {foundingYear ? `Založeno ${foundingYear}` : "Oficiální klub"}
          </div>
        </div>

        {/* Right Column: Club Identity & Information */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            flex: 1,
            marginLeft: "50px",
            minWidth: 0,
            height: "100%",
          }}
        >
          {/* Top badges bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              marginBottom: "16px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                background: "#dc2626",
                color: "#ffffff",
                padding: "6px 14px",
                borderRadius: "12px",
                fontSize: "13px",
                fontWeight: 900,
                letterSpacing: "1px",
                textTransform: "uppercase",
              }}
            >
              <span>OFICIÁLNÍ WEBOVÁ STRÁNKA</span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                background: "rgba(255,255,255,0.1)",
                color: "#e2e8f0",
                padding: "6px 14px",
                borderRadius: "12px",
                fontSize: "13px",
                fontWeight: 700,
              }}
            >
              <span>🏆</span>
              <span>{leagueName}</span>
            </div>
          </div>

          {/* Club Name */}
          <div
            style={{
              fontSize: nameSize,
              fontFamily: "Heading",
              fontWeight: 900,
              color: "#ffffff",
              lineHeight: 1.1,
              marginBottom: "6px",
              letterSpacing: "-0.5px",
              display: "flex",
            }}
          >
            {name}
          </div>

          {/* Nickname */}
          {nickname && (
            <div
              style={{
                fontSize: "26px",
                fontWeight: 700,
                color: "#f5c542",
                marginBottom: "8px",
                display: "flex",
              }}
            >
              „{nickname}“
            </div>
          )}

          {/* Location */}
          {(village || district) && (
            <div
              style={{
                fontSize: "22px",
                fontWeight: 600,
                color: "rgba(255,255,255,0.85)",
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginBottom: motto ? "10px" : "18px",
              }}
            >
              <span>📍</span>
              <span>
                {village}
                {district ? ` · okres ${district}` : ""}
              </span>
            </div>
          )}

          {/* Motto */}
          {motto && (
            <div
              style={{
                fontSize: "20px",
                fontStyle: "italic",
                color: "rgba(255,255,255,0.75)",
                marginBottom: "20px",
                display: "flex",
                borderLeft: "4px solid #f5c542",
                paddingLeft: "14px",
              }}
            >
              {`„${shorten(motto, 85)}“`}
            </div>
          )}

          {/* Quick Stats Grid */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              marginTop: "auto",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "8px 16px",
                borderRadius: "14px",
                background: "rgba(0,0,0,0.4)",
                border: "1px solid rgba(255,255,255,0.12)",
                fontSize: "14px",
                fontWeight: 700,
                color: "rgba(255,255,255,0.9)",
              }}
            >
              <span>🏟️</span>
              <span>{capacity ? `${shorten(stadiumName, 26)} (${capacity} míst)` : shorten(stadiumName, 34)}</span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "8px 16px",
                borderRadius: "14px",
                background: "rgba(0,0,0,0.4)",
                border: "1px solid rgba(255,255,255,0.12)",
                fontSize: "14px",
                fontWeight: 700,
                color: "rgba(255,255,255,0.9)",
              }}
            >
              <span>{lastResult ? "⚽" : "👥"}</span>
              <span>{lastResult ?? (playerCount ? `A-tým: ${playerCount} hráčů` : "A-tým")}</span>
            </div>

            <div
              style={{
                display: "flex",
                flexShrink: 0,
                marginLeft: "auto",
                fontSize: "12px",
                fontWeight: 900,
                color: "rgba(255,255,255,0.4)",
                letterSpacing: "3px",
                textTransform: "uppercase",
              }}
            >
              PRALES.FUN
            </div>
          </div>
        </div>
      </div>
    ),
    ogImageOptions(),
  );
}
