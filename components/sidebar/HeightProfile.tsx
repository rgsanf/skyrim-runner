"use client";

import { useState } from "react";
import { chartSpan, inclineAt, inclineMax, type InclineSeries, inclineStepPath } from "@/lib/height-chart";
import { formatHeight, type Unit } from "@/lib/units";

interface Props {
  points: { tSec: number; ft: number }[];
  /** The treadmill series; its incline is drawn when it ever rose above 0. */
  series?: InclineSeries;
  unit: Unit;
}

const W = 280;
const H = 90;
const PAD_L = 50;
const PAD_T = 8;
const PAD_B = 16;
const GOLD = "var(--color-sky-gold)";
const FROST = "var(--color-sky-frost)";
const MUTED = "var(--color-sky-muted)";

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
const pct = (n: number) => `${Number(n.toFixed(1))}%`;

/**
 * Skyrim height above sea level over the run: a small area chart with a hover/touch readout.
 * When the treadmill's incline ever rose above 0 it is drawn too, as a stepped line on its own
 * scale on the right, on the same clock from belt start.
 */
export function HeightProfile({ points, series, unit }: Props) {
  const feet = (ft: number) => formatHeight(ft, unit);
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return null;

  const maxIncline = inclineMax(series);
  const incline = maxIncline !== null && series ? series : null;
  const PAD = { l: PAD_L, r: incline ? 30 : 8, t: PAD_T, b: PAD_B };
  const { t0, t1 } = chartSpan(points, incline);
  const lo = Math.min(...points.map((p) => p.ft));
  const hi = Math.max(...points.map((p) => p.ft));
  const spanT = t1 - t0 || 1;
  const spanF = hi - lo || 1;
  const x = (t: number) => PAD.l + ((t - t0) / spanT) * (W - PAD.l - PAD.r);
  const y = (ft: number) => PAD.t + (1 - (ft - lo) / spanF) * (H - PAD.t - PAD.b);

  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.tSec).toFixed(1)} ${y(p.ft).toFixed(1)}`).join(" ");
  const base = H - PAD.b;
  const first = points[0].tSec;
  const last = points[points.length - 1].tSec;
  const area = `${line} L${x(last).toFixed(1)} ${base} L${x(first).toFixed(1)} ${base} Z`;
  const yIncline = (p: number) => PAD.t + (1 - p / (maxIncline ?? 1)) * (H - PAD.t - PAD.b);
  const inclinePath = incline ? inclineStepPath(incline, x, yIncline) : "";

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
  const hpIncline = hp && incline ? inclineAt(incline, hp.tSec) : null;
  const label = hp ? `${clock(hp.tSec - t0)} · ${feet(hp.ft)}${hpIncline !== null ? ` · ${pct(hpIncline)}` : ""}` : "";
  const labelW = label.length * 5.4 + 10;
  const tipX = hp ? Math.min(Math.max(x(hp.tSec) - labelW / 2, PAD.l), W - PAD.r - labelW) : 0;

  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between">
        <h3 className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">Height</h3>
        {incline && (
          <span className="font-cinzel text-[9px] tracking-wider">
            <span className="text-sky-gold">— height</span> <span className="text-sky-frost">— incline</span>
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`Height profile, ${feet(lo)} to ${feet(hi)} over ${clock(spanT)}${maxIncline !== null ? `, incline 0 to ${pct(maxIncline)}` : ""}`}
        className="mt-1 block touch-pan-y"
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setHover(null)}
      >
        <path d={area} fill={GOLD} fillOpacity={0.15} />
        <path d={line} fill="none" stroke={GOLD} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {incline && <path d={inclinePath} fill="none" stroke={FROST} strokeWidth={1.5} strokeLinejoin="round" />}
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
        {incline && maxIncline !== null && (
          <g fill={FROST} fontSize={9} fontFamily="var(--font-cinzel), serif">
            <text x={W - PAD.r + 4} y={yIncline(maxIncline) + 3} textAnchor="start">
              {pct(maxIncline)}
            </text>
            <text x={W - PAD.r + 4} y={yIncline(0) + 3} textAnchor="start">
              0%
            </text>
          </g>
        )}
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
