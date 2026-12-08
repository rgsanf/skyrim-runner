import type { Run } from "./types";
import { CAPITAL_IDS } from "./places";
import { ROAD_NETWORK } from "./road-network";
import { routeForStops } from "./routing";
import { skyrimMiles } from "./skyrim-miles";

export interface Summary {
  runs: number;
  distanceMi: number;
  durationSec: number;
  paceSecPerMi: number | null;
  skyrimMi: number;
  holdsVisited: number;
  inGameMi: number;
  fights: number;
  fightSec: number;
  kills: number;
}

export function summarize(runs: Run[]): Summary {
  const capitals = new Set(CAPITAL_IDS);
  const visited = new Set<string>();
  let distanceMi = 0;
  let durationSec = 0;
  let skyrimMi = 0;
  let inGameMi = 0;
  let fights = 0;
  let fightSec = 0;
  let kills = 0;
  for (const run of runs) {
    distanceMi += run.distanceMi;
    durationSec += run.durationSec;
    if (run.kind === "tracked" && run.tracked) {
      // stops are towns the run passed, not a planned route: use the derived figures
      const t = run.tracked;
      skyrimMi += t.storyMi;
      inGameMi += t.inGameMi;
      fights += t.fights.length;
      fightSec += t.fightSec;
      kills += t.kills;
      for (const id of run.stops) if (capitals.has(id)) visited.add(id);
      continue;
    }
    const route = routeForStops(ROAD_NETWORK, run.stops);
    if (!route) continue; // a stop that no longer exists: still counts toward distance and time
    skyrimMi += skyrimMiles(route.lengthPx);
    for (const id of route.placeIds) if (capitals.has(id)) visited.add(id);
  }
  return {
    runs: runs.length,
    distanceMi,
    durationSec,
    paceSecPerMi: distanceMi > 0 ? durationSec / distanceMi : null,
    skyrimMi,
    holdsVisited: visited.size,
    inGameMi,
    fights,
    fightSec,
    kills,
  };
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
