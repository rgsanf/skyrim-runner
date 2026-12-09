"use client";

import { useState } from "react";
import { formatHeight, type Unit } from "@/lib/units";

interface Props {
  points: { tSec: number; ft: number }[];
  unit: Unit;
}

const W = 280;
const H = 90;
const PAD = { l: 50, r: 8, t: 8, b: 16 };
const GOLD = "var(--color-sky-gold)";
const MUTED = "var(--color-sky-muted)";

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

/** Skyrim height above sea level over the run: a small area chart with a hover/touch readout. */
export function HeightProfile({ points, unit }: Props) {
  const feet = (ft: number) => formatHeight(ft, unit);
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return null;

  const t0 = points[0].tSec;
  const t1 = points[points.length - 1].tSec;
  const lo = Math.min(...points.map((p) => p.ft));
  const hi = Math.max(...points.map((p) => p.ft));
  const spanT = t1 - t0 || 1;
  const spanF = hi - lo || 1;
  const x = (t: number) => PAD.l + ((t - t0) / spanT) * (W - PAD.l - PAD.r);
  const y = (ft: number) => PAD.t + (1 - (ft - lo) / spanF) * (H - PAD.t - PAD.b);

  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.tSec).toFixed(1)} ${y(p.ft).toFixed(1)}`).join(" ");
  const base = H - PAD.b;
  const area = `${line} L${x(t1).toFixed(1)} ${base} L${x(t0).toFixed(1)} ${base} Z`;

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    const t = t0 + ((vx - PAD.l) / (W - PAD.l - PAD.r)) * spanT;
    let a = 0;
    let b = points.length - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (points[mid].tSec < t) a = mid;
      else b = mid;
    }
    setHover(Math.abs(points[a].tSec - t) <= Math.abs(points[b].tSec - t) ? a : b);
  };

  const hp = hover === null ? null : points[hover];
  const label = hp ? `${clock(hp.tSec - t0)} · ${feet(hp.ft)}` : "";
  const labelW = label.length * 5.4 + 10;
  const tipX = hp ? Math.min(Math.max(x(hp.tSec) - labelW / 2, PAD.l), W - PAD.r - labelW) : 0;

  return (
    <div className="mt-3">
      <h3 className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">Height</h3>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`Height profile, ${feet(lo)} to ${feet(hi)} over ${clock(spanT)}`}
        className="mt-1 block touch-pan-y"
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setHover(null)}
      >
        <path d={area} fill={GOLD} fillOpacity={0.15} />
        <path d={line} fill="none" stroke={GOLD} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <line x1={PAD.l} x2={W - PAD.r} y1={base} y2={base} stroke={MUTED} strokeOpacity={0.4} strokeWidth={1} />
        <g fill={MUTED} fontSize={9} fontFamily="var(--font-cinzel), serif">
          <text x={PAD.l - 4} y={y(hi) + 3} textAnchor="end">
            {feet(hi)}
          </text>
          <text x={PAD.l - 4} y={y(lo) + 3} textAnchor="end">
            {feet(lo)}
          </text>
          <text x={PAD.l} y={H - 4} textAnchor="start">
            0 min
          </text>
          <text x={W - PAD.r} y={H - 4} textAnchor="end">
            {Math.round(spanT / 60)} min
          </text>
        </g>
        {hp && (
          <g pointerEvents="none">
            <line x1={x(hp.tSec)} x2={x(hp.tSec)} y1={PAD.t} y2={base} stroke={MUTED} strokeOpacity={0.7} strokeWidth={1} />
            <circle cx={x(hp.tSec)} cy={y(hp.ft)} r={3.5} fill={GOLD} stroke="var(--color-sky-surface)" strokeWidth={1.5} />
            <rect x={tipX} y={0} width={labelW} height={14} fill="var(--color-sky-bg)" stroke="var(--color-sky-border)" />
            <text x={tipX + labelW / 2} y={10} textAnchor="middle" fontSize={9} fill="var(--color-sky-parchment)">
              {label}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
