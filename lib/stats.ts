import type { Run } from "./types";
import { runTimeSec } from "./run-metrics";

export interface Summary {
  runs: number;
  distanceMi: number;
  /** Total Time: run time plus fight time (runTimeSec). */
  durationSec: number;
  /** Run time: the treadmill's running time. */
  runSec: number;
  fights: number;
  /** Fight time: the seconds the belt stood still in fights. */
  fightSec: number;
  kills: number;
  hits: number;
}

export function summarize(runs: Run[]): Summary {
  let distanceMi = 0;
  let durationSec = 0;
  let runSec = 0;
  let fights = 0;
  let fightSec = 0;
  let kills = 0;
  let hits = 0;
  for (const run of runs) {
    distanceMi += run.distanceMi;
    durationSec += runTimeSec(run);
    runSec += run.durationSec;
    if (run.kind === "tracked" && run.tracked) {
      fights += run.tracked.fights.length;
      fightSec += run.tracked.fightStopSec ?? 0;
      kills += run.tracked.kills;
      hits += run.tracked.hits;
    }
  }
  return { runs: runs.length, distanceMi, durationSec, runSec, fights, fightSec, kills, hits };
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Miles per Monday-start week for the `weeks` weeks ending with today's week, oldest first. */
export function weeklyMiles(runs: Run[], today: Date, weeks = 8): { weekStart: string; miles: number }[] {
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const starts: Date[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(monday);
    d.setDate(monday.getDate() - 7 * i);
    starts.push(d);
  }
  const buckets = starts.map((d) => ({ weekStart: isoDay(d), miles: 0 }));
  for (const run of runs) {
    const [y, m, day] = run.date.split("-").map(Number);
    const t = new Date(y, m - 1, day).getTime();
    for (let i = starts.length - 1; i >= 0; i--) {
      if (t >= starts[i].getTime()) {
        const end = new Date(starts[i]);
        end.setDate(end.getDate() + 7);
        if (t < end.getTime()) buckets[i].miles += run.distanceMi;
        break;
      }
    }
  }
  return buckets;
}
