"use client";

import { useState } from "react";
import { inclineMax, inclineStepPath, readingAt, seriesEnd, speedLinePath, type TreadmillSeries } from "@/lib/speed-chart";
import { SPEED_UNIT, speedIn, type Unit } from "@/lib/units";

interface Props {
  series: TreadmillSeries;
  unit: Unit;
  /** Seconds into the series to mark with a line: when the run passed the spot under the map's pointer. */
  marks?: number[];
}

const W = 280;
const H = 90;
const PAD_L = 30;
const PAD_T = 8;
const PAD_B = 16;
const GOLD = "var(--color-sky-gold)";
const FROST = "var(--color-sky-frost)";
const MUTED = "var(--color-sky-muted)";

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const pct = (n: number) => `${Number(n.toFixed(1))}%`;

/**
 * A tracked run's speed over the run, smoothed over 35 s, with a hover/touch readout of the real
 * reading at that moment. When the treadmill's incline ever rose above 0 it is drawn too, as steps
 * on its own scale on the right. Marks (from the map's hover) are drawn as the hover line is, a
 * line with a dot on the reading, without its readout, which the map gives.
 */
export function SpeedChart({ series, unit, marks = [] }: Props) {
  const [hover, setHover] = useState<number | null>(null); // a reading's index
  const n = series.speedMph.length;
  if (n < 2) return null;

  const step = series.stepSec;
  const maxIncline = inclineMax(series);
  const PAD = { l: PAD_L, r: maxIncline !== null ? 30 : 8, t: PAD_T, b: PAD_B };
  const end = seriesEnd(series);
  const topMph = Math.max(...series.speedMph) || 1;
  const x = (t: number) => PAD.l + (t / end) * (W - PAD.l - PAD.r);
  const y = (mph: number) => PAD.t + (1 - mph / topMph) * (H - PAD.t - PAD.b);
  const yIncline = (p: number) => PAD.t + (1 - p / (maxIncline ?? 1)) * (H - PAD.t - PAD.b);
  const base = H - PAD.b;
  const speedUnit = SPEED_UNIT[unit];
  const speed = (mph: number) => speedIn(mph, unit).toFixed(1);

  const line = speedLinePath(series, x, y);
  const area = `${line} V${base} H${x(step / 2).toFixed(1)} Z`;
  const inclinePath = maxIncline !== null ? inclineStepPath(series, x, yIncline) : "";

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    const t = ((vx - PAD.l) / (W - PAD.l - PAD.r)) * end;
    setHover(Math.min(n - 1, Math.max(0, Math.floor(t / step))));
  };

  const tHover = hover === null ? 0 : (hover + 0.5) * step;
  const reading = hover === null ? null : readingAt(series, tHover);
  const label = reading
    ? [clock(tHover), `${speed(reading.mph)} ${speedUnit}`, ...(maxIncline !== null ? [pct(reading.inclinePct)] : [])].join(" · ")
    : "";
  const labelW = label.length * 5.4 + 10;
  const tipX = Math.max(0, Math.min(Math.max(x(tHover) - labelW / 2, PAD.l), W - PAD.r - labelW));

  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between">
        <h3 className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">
          {maxIncline !== null ? "Speed & incline" : "Speed"}
        </h3>
        {maxIncline !== null ? (
          <span className="font-cinzel text-[9px] tracking-wider">
            <span className="text-sky-gold">— {speedUnit}</span> <span className="text-sky-frost">— incline</span>
          </span>
        ) : (
          <span className="font-cinzel text-[9px] tracking-wider text-sky-muted">{speedUnit}</span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`Speed, 0 to ${speed(topMph)} ${speedUnit} over ${Math.round(end / 60)} min${maxIncline !== null ? `, incline 0 to ${pct(maxIncline)}` : ""}`}
        className="mt-1 block touch-pan-y"
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setHover(null)}
      >
        <path d={area} fill={GOLD} fillOpacity={0.15} />
        {inclinePath && <path d={inclinePath} fill="none" stroke={FROST} strokeWidth={1.5} strokeLinejoin="round" />}
        <path d={line} fill="none" stroke={GOLD} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <line x1={PAD.l} x2={W - PAD.r} y1={base} y2={base} stroke={MUTED} strokeOpacity={0.4} strokeWidth={1} />
        <g fill={MUTED} fontSize={9} fontFamily="var(--font-cinzel), serif">
          <text x={PAD.l - 4} y={y(topMph) + 3} textAnchor="end">
            {speed(topMph)}
          </text>
          <text x={PAD.l - 4} y={y(0) + 3} textAnchor="end">
            0
          </text>
          <text x={PAD.l} y={H - 4} textAnchor="start">
            0 min
          </text>
          <text x={W - PAD.r} y={H - 4} textAnchor="end">
            {Math.round(end / 60)} min
          </text>
        </g>
        {maxIncline !== null && (
          <g fill={FROST} fontSize={9} fontFamily="var(--font-cinzel), serif">
            <text x={W - PAD.r + 4} y={yIncline(maxIncline) + 3} textAnchor="start">
              {pct(maxIncline)}
            </text>
            <text x={W - PAD.r + 4} y={yIncline(0) + 3} textAnchor="start">
              0%
            </text>
          </g>
        )}
        {marks.map((t, i) => {
          const r = readingAt(series, t);
          return (
            r && (
              <g key={i} pointerEvents="none" className="speed-mark">
                <line x1={x(t)} x2={x(t)} y1={PAD.t} y2={base} stroke={MUTED} strokeOpacity={0.7} strokeWidth={1} />
                <circle cx={x(t)} cy={y(r.mph)} r={3.5} fill={GOLD} stroke="var(--color-sky-surface)" strokeWidth={1.5} />
              </g>
            )
          );
        })}
        {reading && (
          <g pointerEvents="none">
            <line x1={x(tHover)} x2={x(tHover)} y1={PAD.t} y2={base} stroke={MUTED} strokeOpacity={0.7} strokeWidth={1} />
            <circle cx={x(tHover)} cy={y(reading.mph)} r={3.5} fill={GOLD} stroke="var(--color-sky-surface)" strokeWidth={1.5} />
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
