import { ImageResponse } from "next/og";
import { managersCount } from "@/components/landing/district/district-text";
import { clubBadgeMarkup } from "@/components/landing/fields/club-badge";
import { districtBorder } from "@/components/landing/fields/district-borders";
import borderData from "@/components/landing/fields/district-borders.json";
import { buildFieldCells, fieldPath, FIELD_TONES, PITCH_GREENS } from "@/components/landing/fields/field-geometry";
import { LOGO_WORDMARK_LIGHT_DATA_URI } from "@/lib/brand-logo-data";
import { OG_SIZE, ogImageOptions } from "@/lib/og-kit";
import { fetchDistrict, type DistrictPageData } from "@/lib/public-district";

export const runtime = "edge";
export const alt = "Prales: mapa obcí okresu s hřišti klubů";
export const size = OG_SIZE;
export const contentType = "image/png";

const MAP = { w: 620, h: 590 };

/** Mapa okresu jako na stránce: políčko = obec, hřiště se znakem = klub. Text v SVG generátor neumí. */
function mapSvg(district: DistrictPageData): string {
  const cells = buildFieldCells(district.villages, districtBorder(borderData, district.name), MAP.w, MAP.h);
  const fields = cells.map((c) => `<path d="${fieldPath(c)}" fill="${FIELD_TONES[c.tone]}" stroke="#153615" stroke-width="3"/>`);
  const pitches = cells.flatMap((c) => {
    const clubs = district.clubs.filter((club) => club.villageId === c.id);
    if (clubs.length === 0) return [];
    const w = Math.min(c.inradius * 1.6, 84), h = w * 0.64, badge = Math.max(24, Math.min(44, c.inradius));
    return [
      `<g transform="translate(${c.center.x} ${c.center.y}) rotate(${c.angle})"><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" fill="${PITCH_GREENS[0]}" stroke="#fff" stroke-width="2"/><path d="M0,${-h / 2}V${h / 2}" stroke="#fff" stroke-width="2"/></g>`,
      `<g transform="translate(${c.center.x - badge / 2} ${c.center.y - badge / 2})">${clubBadgeMarkup({ ...clubs[0], badge: { ...clubs[0].badge, initials: " ", symbol: null } }, badge)}</g>`,
    ];
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${MAP.w}" height="${MAP.h}" viewBox="0 0 ${MAP.w} ${MAP.h}">${fields.join("")}${pitches.join("")}</svg>`;
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const district = await fetchDistrict((await params).slug).catch((e) => { console.warn("náhled okresu: data se nenačetla", e); return null; });
  const name = district?.name ?? "Prales";
  const invite = district?.full ? "" : " Založ klub ve své obci.";
  const line = !district ? "Český fotbalový manažer"
    : district.closed && district.managers === 0 ? "Okres je zatím zavřený."
    : district.managers > 0 ? `Ligu tu hraje ${managersCount(district.managers)}.${invite}` : `Okres čeká na svůj první klub.${invite}`;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", background: "#153615", padding: "20px 24px 20px 64px", color: "#ffffff", fontFamily: "Body" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: 520, width: 460 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- generátor náhledu umí jen <img> */}
          <img src={LOGO_WORDMARK_LIGHT_DATA_URI} alt="Prales" width={196} height={100} />
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
            <div style={{ display: "flex", fontSize: 34 }}>Okres</div>
            <div style={{ display: "flex", marginTop: 10, border: "5px solid #000000", outline: "5px solid #ffffff", borderRadius: 14, background: "#ffffff", color: "#000000", padding: "8px 26px 14px", fontFamily: "Heading", fontSize: name.length > 11 ? 58 : 80, lineHeight: 1.02 }}>{name}</div>
          </div>
          <div style={{ display: "flex", fontSize: 30, lineHeight: 1.35, color: "rgba(255,255,255,0.9)" }}>{line}</div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- generátor náhledu umí jen <img> */}
        {district && <img src={`data:image/svg+xml;utf8,${encodeURIComponent(mapSvg(district))}`} alt="" width={MAP.w} height={MAP.h} />}
      </div>
    ),
    ogImageOptions(),
  );
}
