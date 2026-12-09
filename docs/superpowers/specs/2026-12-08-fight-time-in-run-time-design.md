# Fight time in a run's Time

**Why:** the owner wants the time spent fighting to count as part of the run. The treadmill's
elapsed clock stops while the belt is stopped, and the belt stops for every fight, so a tracked
run's Time (`durationSec`) leaves the fights out. On the 2026-12-08 run it showed 24:22, with
about 3½ minutes of fighting missing.

**Decided with the owner:**
- A run's Time = the treadmill's running time + the seconds the belt stood still during fights
  with a kill.
- Pace and average speed keep using the running time alone (a fight covers no distance).

**Approaches:**
- Add the whole fight windows. Rejected: combat while the belt kept moving would be counted twice.
- Use wall-clock time. Rejected: it also counts stops with no kill, which the owner ruled are
  not fights.
- Chosen: add only the belt-stopped seconds inside fights with a kill.

**Design (builder's calls):**
- The site works it out when it derives a run, from the stored speed series (5 s steps, each
  sample held for its step) and the fights with a kill. Overlapping fights count once, and time
  past the series' end counts as stopped.
- It is stored as `TrackedInfo.fightStopSec`, which is optional on runs stored earlier until
  "Redraw tracked runs" fills it in.
- `runTimeSec(run)` feeds the run's Time tile, the run list row and the stats Time total.
  `durationSec` stays the running time.
- The helper, the plugin and the upload format are unchanged.
