"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { clubBadgeMarkup, type VillageClubs } from "./club-badge";
import { buildFieldCells, FIELD_TONES, fieldPath, mapRatio, PITCH_GREENS, placeLabels, type FieldCell, type GeoPoint } from "./field-geometry";
import styles from "./landing-fields.module.css";
import { VillageSign } from "./village-sign";

export interface LandingVillage {
  id: string;
  name: string;
  district: string;
  population: number;
  lat: number;
  lng: number;
  flavor_facts: string | null;
  registration_locked?: number;
  /** Vlastní hranice políčka: má ji okres na mapě republiky, obec ne. */
  border?: GeoPoint[];
}

/** Mapa republiky nemá společnou hranici, každý okres má svou. */
const NO_BORDER: GeoPoint[] = [];

const FURROW_ANGLES = [-28, 8, 34, 71];

/** Hřiště uprostřed políčka: posekané pruhy a bílé lajny. */
function Pitch({ cell, appearing }: { cell: FieldCell; appearing?: boolean }) {
  const w = Math.min(cell.inradius * 1.6, 84);
  const h = w * 0.64;
  const line = Math.max(0.8, w / 48);
  const box = { w: w * 0.15, h: h * 0.52 };
  return (
    <g transform={`translate(${cell.center.x} ${cell.center.y}) rotate(${cell.angle})`}>
      <g className={appearing ? styles.pitchAppears : undefined}>
        {Array.from({ length: 6 }, (_, i) => (
          <rect key={i} x={-w / 2 + (i * w) / 6} y={-h / 2} width={w / 6 + 0.3} height={h} fill={PITCH_GREENS[i % 2]} />
        ))}
        <g fill="none" stroke="#fff" strokeWidth={line}>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} />
          <path d={`M0,${-h / 2}V${h / 2}`} />
          <circle r={h * 0.17} />
          {w > 30 && <><rect x={-w / 2} y={-box.h / 2} width={box.w} height={box.h} /><rect x={w / 2 - box.w} y={-box.h / 2} width={box.w} height={box.h} /></>}
        </g>
      </g>
    </g>
  );
}

function badgeSize(cell: FieldCell): number {
  return Math.max(16, Math.min(26, cell.inradius * 0.72));
}

function Badges({ clubs, x, y, size }: { clubs: VillageClubs; x: number; y: number; size: number }) {
  const shown = clubs.slice(0, 3);
  const step = size * 0.72;
  const left = x - (size + step * (shown.length - 1)) / 2;
  return <>{shown.map((c, i) => (
    <g key={c.id} transform={`translate(${left + i * step} ${y - size / 2})`} dangerouslySetInnerHTML={{ __html: clubBadgeMarkup(c, size) }} />
  ))}</>;
}

/**
 * Okres jako krajina: políčko = obec, posekané hřiště = obec, kde už se hraje.
 * Stejně umí i celou republiku, tam je políčko okres (kluby bez znaků = prázdné pole).
 * Pro klávesnici a čtečku slouží vyhledávání obce vedle mapy, tady se jen kliká.
 */
export function FieldMap({ villages, border = NO_BORDER, clubsByVillage, selectedId, onSelect, label }: {
  villages: LandingVillage[];
  /** Hranice okresu, kterou si obce rozdělí na políčka. */
  border?: GeoPoint[];
  clubsByVillage: Map<string, VillageClubs>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Popis mapy pro čtečku. */
  label: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState<{ w: number; maxH: number } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const uid = useId().replace(/:/g, "");

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    // Na počítači se má celý okres vejít do okna, na mobilu rozhoduje šířka.
    const measure = () => setSpace({ w: el.clientWidth, maxH: Math.max(560, window.innerHeight - 225) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const small = (space?.w ?? 0) < 520;
  const size = useMemo(
    () => (space && villages.length > 0 ? { w: space.w, h: Math.round(Math.min(space.maxH, space.w * mapRatio(villages, border))) } : null),
    [space, villages, border],
  );
  const cells = useMemo(() => (size ? buildFieldCells(villages, border, size.w, size.h) : []), [villages, border, size]);
  const byId = useMemo(() => new Map(villages.map((v) => [v.id, v])), [villages]);
  const fontSize = small ? 12 : 14;
  const selected = cells.find((c) => c.id === selectedId) ?? null;
  const selectedVillage = selectedId ? byId.get(selectedId) ?? null : null;

  const labels = useMemo(() => {
    const items = cells
      .filter((c) => c.id !== selectedId)
      .map((c) => {
        const v = byId.get(c.id)!;
        const played = clubsByVillage.has(c.id);
        const below = played ? Math.max(small ? 0 : badgeSize(c) / 2, Math.min(c.inradius * 0.55, 30)) + fontSize : fontSize * 0.35;
        return { id: c.id, name: v.name, x: c.center.x, y: c.center.y + below, weight: (played ? 1e7 : 0) + v.population };
      })
      .sort((a, b) => b.weight - a.weight);
    // Cedule vybrané obce má přednost před popisky pod ní.
    const sign = selected && selectedVillage
      ? [{ x: selected.center.x - selectedVillage.name.length * 5.5 - 14, y: selected.center.y - 62, w: selectedVillage.name.length * 11 + 28, h: 46 }]
      : [];
    const badges = small ? [] : cells.filter((c) => c.id !== selectedId && clubsByVillage.get(c.id)?.length).map((c) => {
      const s = badgeSize(c);
      const w = s * (1 + 0.72 * (Math.min(3, clubsByVillage.get(c.id)!.length) - 1));
      return { x: c.center.x - w / 2, y: c.center.y - s / 2, w, h: s };
    });
    return placeLabels(items, fontSize, [...sign, ...badges]);
  }, [cells, selectedId, selected, selectedVillage, byId, clubsByVillage, fontSize, small]);

  const hovered = hoveredId && hoveredId !== selectedId ? cells.find((c) => c.id === hoveredId) ?? null : null;

  return (
    <div ref={frame} className={styles.mapFrame} style={size ? { height: size.h, minHeight: 0 } : undefined}>
      {size && cells.length > 0 && (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} role="img" aria-label={label} className={styles.mapSvg}>
          <defs>
            {FIELD_TONES.flatMap((tone, t) => FURROW_ANGLES.map((angle, a) => (
              <pattern key={`${t}-${a}`} id={`${uid}-f${t}-${a}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform={`rotate(${angle})`}>
                <rect width="7" height="7" fill={tone} />
                <rect width="7" height="2.2" fill="#3b2a10" opacity={t % 2 ? 0.07 : 0.12} />
              </pattern>
            )))}
          </defs>
          {/* Stín lesa kolem polí, ať políčka leží na mýtině a neplavou. */}
          <g transform="translate(0 7)" fill="#0b2411" opacity=".55" stroke="#0b2411" strokeWidth="10" strokeLinejoin="round">
            {cells.map((c) => <path key={c.id} d={fieldPath(c)} />)}
          </g>
          {/* Výběžky za hranicí okresu leží pod ním, i když jsou vybrané. */}
          {[true, false].map((patches) => (
            <g key={patches ? "patches" : "fields"}>
              <g stroke="#EADFB8" strokeWidth={small ? 1.2 : 2} strokeLinejoin="round">
                {cells.map((c, i) => c.isPatch === patches && (
                  <path key={c.id} d={fieldPath(c)} className={styles.field}
                    fill={`url(#${uid}-f${c.tone}-${i % FURROW_ANGLES.length})`}
                    onClick={() => onSelect(c.id)}
                    onPointerEnter={(e) => { if (e.pointerType === "mouse") setHoveredId(c.id); }}
                    onPointerLeave={() => setHoveredId(null)} />
                ))}
              </g>
              <g pointerEvents="none">
                {hovered?.isPatch === patches && <path d={fieldPath(hovered)} fill="#fff" fillOpacity=".28" />}
                {selected?.isPatch === patches && <path d={fieldPath(selected)} fill="#8BA855" stroke="#fff" strokeWidth={small ? 2.5 : 4} strokeLinejoin="round" />}
              </g>
            </g>
          ))}
          <g pointerEvents="none">
            {cells.filter((c) => c.id !== selectedId && clubsByVillage.has(c.id)).map((c) => <Pitch key={c.id} cell={c} />)}
            {selected && <Pitch key={`selected-${selected.id}`} cell={selected} appearing={!clubsByVillage.has(selected.id)} />}
            {!small && cells.filter((c) => c.id !== selectedId && clubsByVillage.get(c.id)?.length).map((c) => (
              <Badges key={c.id} clubs={clubsByVillage.get(c.id)!} x={c.center.x} y={c.center.y} size={badgeSize(c)} />
            ))}
            <g className={styles.mapLabels} fontSize={fontSize}>
              {labels.map((l) => (
                <text key={l.id} x={l.x} y={l.y} textAnchor="middle">
                  {l.lines.map((line, i) => <tspan key={line} x={l.x} dy={i === 0 ? 0 : fontSize}>{line}</tspan>)}
                </text>
              ))}
            </g>
          </g>
        </svg>
      )}
      {size && selected && selectedVillage && (
        <div key={selected.id} className={styles.signOnMap} aria-hidden="true"
          style={{ left: Math.max(76, Math.min(size.w - 76, selected.center.x)), top: selected.center.y }}>
          <VillageSign name={selectedVillage.name} />
        </div>
      )}
      {hovered && !labels.some((l) => l.id === hovered.id) && (
        <div className={styles.hoverLabel} style={{ left: hovered.center.x, top: hovered.center.y }}>{byId.get(hovered.id)?.name}</div>
      )}
    </div>
  );
}
