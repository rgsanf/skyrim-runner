"use client";

import { useRunDetail } from "@/hooks/useRunDetail";
import { foeText, runFoes } from "@/lib/foes";
import { fightLine } from "@/lib/page-view";
import { formatDuration, formatPace, paceSecPerMi, runTimeSec, speedMph } from "@/lib/run-metrics";
import type { Run } from "@/lib/types";
import { HeightProfile } from "./HeightProfile";

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-sky-border bg-sky-bg/60 px-2 py-1.5">
      <div className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">{label}</div>
      <div className="font-cinzel text-base text-sky-parchment">{value}</div>
    </div>
  );
}

const int = (n: number) => Math.round(n).toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The numbers, fights and height profile of a tracked run, shown under its row in the list. */
export function RunDetails({ run }: { run: Run }) {
  const t = run.tracked;
  const { detail, loading, error } = useRunDetail(t ? run.id : null);
  if (!t) return null;
  const foes = foeText(runFoes(t.fights).foes, t.kills);

  return (
    <div className="px-1 pb-2 pt-2">
      <div className="grid grid-cols-2 gap-1.5">
        <Tile label="Distance" value={`${run.distanceMi.toFixed(2)} mi`} />
        <Tile label="Time" value={formatDuration(runTimeSec(run))} />
        <Tile label="Pace" value={formatPace(paceSecPerMi(run.distanceMi, run.durationSec))} />
        <Tile label="Avg speed" value={`${speedMph(run.distanceMi, run.durationSec).toFixed(1)} mph`} />
        {run.inclinePct !== undefined && <Tile label="Avg incline" value={`${run.inclinePct.toFixed(1)}%`} />}
        <Tile label="Feet climbed" value={int(t.climbFt)} />
        {run.calories !== undefined && <Tile label="Calories" value={int(run.calories)} />}
        <Tile label="Story miles" value={t.storyMi.toFixed(1)} />
        <Tile label="Skyrim feet climbed" value={int(t.skyrimClimbFt)} />
      </div>

      {t.fights.length > 0 && (
        <div className="mt-3">
          <h3 className="font-cinzel text-[10px] uppercase tracking-[0.18em] text-sky-muted">Fights</h3>
          <p className="mt-1 font-fell text-xs text-sky-parchment">
            {plural(t.fights.length, "fight", "fights")} · {formatDuration(t.fightSec)} · {plural(t.kills, "kill", "kills")} ·{" "}
            {plural(t.hits, "hit", "hits")}
          </p>
          {foes && <p className="mt-0.5 font-fell text-xs text-sky-parchment">{foes}</p>}
          <ul className="mt-1 space-y-0.5">
            {t.fights.map((f, i) => (
              <li key={i} className="font-fell text-xs text-sky-muted">
                {fightLine(f)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {detail && <HeightProfile points={detail.heightProfile} />}
      {loading && <p className="mt-3 font-fell text-xs text-sky-muted">Loading…</p>}
      {error && <p className="mt-3 font-fell text-xs italic text-sky-muted">Details not available</p>}
    </div>
  );
}
