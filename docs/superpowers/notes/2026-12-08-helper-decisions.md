# Helper (part 2): decisions and deferred items

The record of every decision made while building the helper (`mod/helper/`) under subagent-driven development, 2026-12-07 to 2026-12-08, copied from the build ledger before it was deleted. Each ruling reads: what was decided, why, and what it costs if wrong. Later rulings marked REVISES replace earlier ones.

## Rulings (43)

- Ruling: work on main; local commits allowed (Ryan 2026-12-07: "Do whatever"), no Co-authored-by or any trailers, no pushes — supersedes the plan's "No commits" constraint — cost if wrong: commits to squash
- Ruling: treadmill is read/subscribe only (Ryan: "don't brick my treadmill") — every dispatch repeats it; any new Bluetooth operation goes to Ryan first — cost: none
- T2: Ruling: T2 also widens the guard to every .py/.pyw under mod/helper except .venv, build, dist and tests, and asserts srhelper/__init__.py is among the scanned files — the read-only rule is the one thing that can brick Ryan's treadmill; cheap hardening — cost: none
- T2: Ruling: tools/record_ftms.py keeps searching until found and reconnects after a drop until --seconds elapses, writing {"t","event":"connected"|"disconnected"} lines alongside {"t","hex"} — T3 step 2 starts with the console asleep and Review Focus #2 needs real reconnect data — cost: none
- T5: Ruling: SessionFollower(dir) takes the sessions directory; Sample.t = t_ms/1000; any unparsable line is skipped (not only the last); unknown kinds ignored; poll() holds a partial last line until its newline — cost: none
- T5: Ruling: add read_window(dir, start, end) -> GameSession merging every session file's samples/events inside the window — a VR crash + relaunch mid-run splits the path across two files and the join must not lose the first part (spec anti-goal: lost runs) — cost: none
- T5: Ruling: in_combat(t) = the latest sample at or before t is within 5 s and has COMBAT; on_foot_moving_s(since) sums min(Δt, 2 s) over consecutive samples with none of PAUSED/LOADING/MOUNTED/SITTING/DEAD whose (x, y) changed — cost: none
- T7: Ruling: StatusWriter continues seq from the existing status.json (unreadable → 0) — the plugin reads seq once at game start, so a helper restart that reset seq would hide every message — cost: none
- T7: Ruling: status.json replace retries briefly on Windows PermissionError (the plugin may be reading it), then logs and gives up — never crashes — cost: one lost message in a rare race
- T7: Ruling: status.py holds the exact formats §2 texts as constants (tested) for T8 — cost: none
- T7: Ruling: send() logs HTTP status + ≤500 chars of response body via the srhelper logger, never the key; non-listed statuses (404, 405, other 5xx) → retry — cost: a wrong URL retries forever (visible in helper.log)
- T7: Ruling: a malformed config.ini is logged and defaults are used, never overwritten; outbox files that don't parse move to rejected/ with reason "unreadable" — cost: none
- T3: Ruling: belt stop is detected by silence — the console sends packets (~0.66 s apart, max 0.78) only while the belt moves and sends no speed-0 packet at a stop, so Paused(t) fires from tick() when no reading for > 3 s, with t = the last moving reading's time; speed 0.0 / 0.8 km/h ramp packets on resume follow the speed_kmh > 0 rule — cost if wrong: a BLE hiccup >3 s mid-run shows as a short pause (counters still give correct totals)
- T3: Ruling: pause and stop are indistinguishable on the wire and keep the console's counters; only the 300 s rule ends a run — cost: none
- T3: Ruling: a disconnect is "not moving" (Paused if moving), never an immediate run end; the 300 s countdown runs from the last moving reading, so power-off then power-on within 5 min continues the run (fixture: 264.6 s silence spanning a power cycle = one run) — cost: a finished run posts 5 min after the last step, not at power-off
- T3: Ruling: counters (distance, elapsed, kcal) keep one `last` value per tracker across runs and reconnects; a new value v adds v - last when v >= last, adds v when v < last (reset), and adds v when last is None (a workout already under way when the helper first saw it counts from 0) — cost if wrong: a helper restarted mid-console-workout would re-count the console's earlier distance (rare: Ryan powers off after runs)
- T3: Ruling: when a run's first elapsed value counts from a None baseline (value E at time t), started_at = min(first moving reading t, t - E) so the span covers the pre-connect moving time — cost: none
- T3: Ruling: a missing field means "not in this packet": carry the last value; never treat it as 0. HR readings outside 30..250 are ignored; avg_hr = rounded mean of the rest, None when there are none — cost: none
- T3: Ruling: duration_s = sum of elapsed deltas when the elapsed counter is seen, else sum of reading intervals while moving (each capped at 3 s); distance without a counter integrates speed over the same intervals; climb uses the incline current at each distance delta; incline_avg is time-weighted over moving intervals — cost: none
- T3: Ruling: Task 4's fixture tests use the README's "Expected totals" table (0.4971 mi, 419 s, 57 kcal, avg HR 73, climb 47.7 ft ±1, incline 1.73% ±0.05, started_at t0+0.1-32, ended_at t0+721.7) and its +40 s shift for the two-run case; console sleep timing was not observed (Ryan powers off), so no rule depends on it — cost: none
- T4: Ruling: accept implementer's gap calls — incline_avg and speed integration weight each interval by the previous reading's values, climb uses the current reading's incline (matches how the README totals were computed); samples at started_at + k s; tick() also emits Paused on >3 s silence (ruling 1 intended this); duration_s uses elapsed only if seen within that run; combat_extended = an in_combat tick after the last moving reading in the final pause — cost: none
- T6: Ruling: build_upload returns None (signature -> dict | None) when distance rounds to 0.00 mi or duration rounds below 1 s; T8 logs and discards — implements the pre-flight ruling inside the pure function — cost: none
- T6: Ruling: startedAt = floor(started_at), endedAt = ceil(ended_at), UTC "YYYY-MM-DDTHH:MM:SSZ"; every tSec/startSec/endSec = round(t - floor(started_at)) clamped >= 0; date = local date of started_at in tz — keeps every time inside the site's span check — cost: none
- T6: Ruling: rounding/clamps — distanceMi 2 dp (same number the headset shows); durationSec int clamp 1..86400; inclinePct 1 dp clamp 0..15; climbFt int >= 0; calories int clamp 0..10000 and avgHr 30..250, each key omitted when None; series speed 2 dp clamp 0..30, incline 1 dp clamp 0..15 — so the site never answers 400 on a real run — cost: none
- T6: Ruling: kills/hits count when start - 2 s <= t <= end + 2 s, each event in at most one fight — the killing blow lands between 1 Hz samples, after the last COMBAT-flagged sample, and would otherwise be missed — cost: a hit up to 2 s outside a fight counts toward it
- T6: Ruling: fights are those that START within [started_at, ended_at]; endSec clamps to span + 60; fights sourced from COMBAT samples in any worldspace (interiors give onMap false); at most 500 kept (first 500) — cost: a fight after the last belt step is not in the run
- T6: Ruling: track — game samples sorted by t; teleport jump measured in x/y; points outside |x|,|y| <= 400000, |z| <= 100000 dropped; pieces with < 2 points dropped (can't draw a line); total > 30000 thins each piece by keeping every k-th point plus its last — cost: a 1-sample on-map stretch isn't drawn
- T6: Ruling: accept gap calls — an out-of-world track point breaks the piece like a non-drawable sample; a fight's out-of-world first sample is clamped into bounds (kept, site-valid); series truncated to the first 30000 steps; run_id unused in the body (it's the URL id, formats §4); "earliest matching fight" untestable since 5 s merge gap > 2 s + 2 s slack, replaced by a not-in-either-window test — cost: none
- T8: Ruling: TRACKER_DIR = <Windows known Documents folder (SHGetKnownFolderPath / FOLDERID_Documents via ctypes)>\My Games\Skyrim VR\SKSE\SkyrimRunner, falling back to %USERPROFILE%\Documents — the game writes My Games under the known folder, which OneDrive can redirect (Ryan's is not redirected today) — cost: none
- T8: Ruling: rulings for T8 written to task-8-rulings.md (13 items) — highlights: TreadmillLink.run may gain an optional on_connected pass-through (no new BLE op); config reloaded before every send so a key set mid-session works; outbox retries are silent except rejection; NO_KEY said once per launch at the first run end, SAVED_PENDING after; exit needs all conditions to hold continuously for 60 s and a failed tasklist counts as "game running"; identical repeated errors logged at most once per 10 min; --selftest left to T9 — cost: none
- T8: Ruling: accept gap calls — a no-key retry counts as "failed" for the exit rule (else a keyless helper never exits); first sight of the game closed triggers an immediate outbox retry; a retry pass stops at the first "retry" result; a run counts as open until its upload was attempted; mutex checked before any folder/log is created, unhandled exception in main logged and exit 1 — cost: none
- T9: Ruling: proof is the exe's exit code (windowed exe has no stdout) via Start-Process -Wait -PassThru; --selftest is side-effect free (no mutex, TRACKER_DIR, status, log or Bluetooth), embeds real fixture hex, and imports bleak's WinRT backend so a missing hidden import fails the selftest; PE Subsystem 2 checked from the header; spec/work/dist under mod/helper/build|dist — cost: none
- T10: Ruling: live check targets a throwaway production build on :3100 (next build + next start) with KV_REST_API_URL/TOKEN set empty, RUNS_FILE in scratch and a generated UPLOAD_TOKEN in the process env only — Ryan's .env points at Upstash (likely the live database), so the plan's ":3000 + add UPLOAD_TOKEN to .env" would edit his file and put a test run into real data; no .env edit means no ask needed for it — cost: the test run shows on the throwaway site, not his own
- T10: Ruling: helper exe runs with --dir <scratch tracker dir> --test-pause-end 60 so the real My Games config.ini/status.json aren't touched; a copy of ping.exe named SkyrimVR.exe stands in for the game (keeps the helper alive, then killing it tests the exit rule); a scratch script writes a live session file near Whiterun with one short fight — cost: none
- Final: Ruling: REVISES T3 "a disconnect is never an immediate run end" — the spec says "After 5 minutes stopped, or the console going to sleep, the run ends"; now (a) a clean game exit (`end` line seen) with the belt not moving ends the open run at once, (b) a link that drops after the belt had already stopped (last moving reading >= 3 s old) and stays down 60 s with no combat ends the run, (c) a drop while moving keeps the 5-min rule; plus an open-run checkpoint (open-run.json on every Paused and every 60 s, finalized into the outbox at the next launch, also seeding the counter baseline if < 6 h old) — Ryan's routine is stop, power off, quit, shut down — cost: powering the console off mid-break and back on within 5 min now splits the run in two
- Final: Ruling: REVISES T6 "fights must start inside [started_at, ended_at]" — keep fights starting up to ended_at + 60 s (the site's slack) and read the game log to ended_at + 60, endSec clamped to span + 60 — the fight that keeps a run open is the common "stop the belt for an enemy" case — cost: a fight starting more than 60 s after the last step is still dropped (fixing that needs a formats/site change: Ryan's call)
- Final: Ruling: 401 follows formats §4 ("Don't retry until the key changes"), not the plan's Review Focus 4 — keep the run in outbox/, say REJECTED once per bad key, skip sends while config's key hash equals the refused one; 400/413 still go to rejected/ — cost: none
- Final: Ruling: M1 declined — keep the 3 s "moving at drop" window; widening it to ~10 s would misread Ryan's normal stop-then-power-off as a mid-run drop (spurious "treadmill disconnected" and the 5-min wait instead of the 60 s end); real drops are still covered by the not-connected warning and the checkpoint — cost: a radio drop reported >3 s late shows no "treadmill disconnected" message
- Final: Ruling: M3 declined — 3xx/404/405 keep retrying with "will post when online" (formats §2 copy is fixed; the HTTP status is in helper.log; runs aren't lost) — cost: a wrong url shows as offline until Ryan checks the log or the site
- Final: Ruling: M9 declined — a BLE loss of more than 5 min while still running splits the run (the second run gets the gap's counter distance; nothing is lost or doubled) — cost: one run shown as two in that rare case
- Final: Ruling: M4 — drop stop_notify (disconnect alone ends the subscription) and add it to the read-only guard's forbidden words, so the only treadmill operations are scanning, connect, start_notify and disconnect — cost: none
- Final: Ruling: declined-to-judge items — plugin launch semantics (periodic mutex re-check, pass --dir, create TRACKER_DIR) carry into the plugin plan's Task 4; Vercel/site setup and Defender flagging, WinRT behavior after PC sleep, BLE scanning stutter in VR, console workout retention go to Ryan as notes and the plugin's VR end-to-end check; NTP steps, _MEI leftovers, pathological performance left as is — cost: a hardware-only problem surfaces in the VR session rather than now
- Final: Ruling: I5 kill-count scope — keep reading the game log to run end + 60 s; kills and hits after that in a fight that began within it aren't counted — only a fight that starts in the last seconds of a run and lasts over a minute is affected, and the fight's shown end is clamped to the same point, so the numbers agree with the marker — cost if wrong: such a fight under-reports kills/hits (the run itself is unaffected).

## Deferred minors (15)

Found in review and left for later on purpose. None loses a run on its own.

- Task 2: minor (deferred): recorder loop doesn't sleep when find returns None immediately; emit errors inside bleak's callback are only logged by bleak; Ctrl+C before discovery exits 0; no direct test of TreadmillLink.run; 0.01 s sleeps in recorder tests could be timing-sensitive
- Task 5: minor (deferred): out-of-order samples give negative Δt in on_foot_moving_s; follower detects replacement only by shrink; read_window "ended" ignores files contributing only events; in_combat uses list order not time order
- Task 7: minor (deferred): pending() aborts if moving an unreadable file to rejected raises OSError (blocks good runs that loop); add() leaves .tmp on failure, no fsync; outbox ids not validated (helper-generated UUIDs); status temp file left on non-PermissionError OSError; http→https redirect on PUT retries forever (logged) **[fixed in the final fix wave (M2)]**
- Task 4: minor (deferred): backdated started_at = t - elapsed is unbounded (a helper restarted mid-console-workout backdates by the whole workout, which matches counting from 0, but an implausible counter would stretch samples/series); disconnected(t) ignores t (interface-mandated); belt.py written before tests (no RED evidence, tests judged able to fail)
- Task 6: minor (deferred): load-split check scans all loads per sample (bisect would do); test name "count toward the nearer one" doesn't match its assertion; a drawable-but-out-of-world fight start gets clamped coordinates with onMap true (can't occur in Tamriel's ±250k)
- Task 6: minor (deferred): thinning re-runs k += 1 passes over the whole track (O(N) each) before dropping pieces — slow only for pathological 100k-point mixes
- Task 8: minor (deferred): StatusWriter.say can block the loop up to ~1 s on a locked status.json (below the 3 s silence rule); outbox.pending() globbed every second even while the game runs; exit can cancel a retry mid-send (safe: PUT is idempotent on run_id); acquire_mutex/setup_logging outside main's try; no app-level test of a mid-run drop+reconnect continuing one run (belt tests cover it); rejection reason is a fixed string (upload.send logs the status)
- Task 8: minor (deferred): residual loss path — outbox.add failed AND _upload raises (e.g. outbox.rejected on the same failing disk) leaves the payload in neither outbox nor _unsaved; Flaky test uses a class-level flag and doesn't assert the guarded path ran; a run open inside the tracker when tracker.disconnected raises may leave open_runs accounting stale (unchecked); app.py 402 lines (guideline ~400)
- Task 9: minor (deferred): selftest checks payload keys only (not non-empty track/series, distance > 0); a failed windowed selftest gives no traceback (build could fall back to python -m srhelper --selftest); --collect-submodules winrt is broad; bare asserts (harmless at optimize 0); `from . import selftest` outside main's try
- Task 10: minor (deferred): the helper logs no line when it exits (an "exiting: game closed, outbox empty" line would help diagnose) **[fixed in the final fix wave (I1)]**
- Final: minor (deferred): a run that failed outbox.add (memory only) loses checkpoint protection when the next run's first save overwrites open-run.json (needs a double fault; no worse than before).
- Final: minor (deferred): a transient read error on open-run.json at startup leaves it in place, and the next run's first save overwrites it (leftover run lost, with a log line).
- Final: minor (deferred): a later run's first periodic checkpoint can lag up to 60 s (Paused still saves at once).
- Final: minor (deferred): app.py:142 `belt =asyncio.create_task` spacing.
- Final: minor (deferred): Outbox.pending() parses every outbox file once a second while the game is closed.

## Detailed rules: task-4-rulings

# Task 4 rulings (binding; refine the brief's Rules; given to the implementer verbatim)

1. Belt stop is silence. The console sends packets ~every 0.66 s ONLY while the belt moves and sends no speed-0 packet at a stop. So the run pauses when no reading arrives for more than 3 s. `Paused(t)` carries t = the last moving reading's time. On resume, packets may show speed 0.0 once and 0.8 km/h (ramp) before full speed; the `speed_kmh > 0` rule handles them.
2. `feed()` detects a silence gap itself (previous reading > 3 s before this one): it emits Paused (at the previous moving reading's time) and then, if this reading is moving, Resumed — or RunEnded followed by RunStarted when the gap exceeded pause_end_s with no combat seen. Run boundaries must be the same whether or not `tick()` was called during the silence. Combat info only arrives via `tick()`; with no ticks there was no combat.
3. Pause and stop look the same on the wire and keep the console's counters. Only the pause_end_s rule ends a run.
4. `disconnected(t)` = "not moving": Paused if the run was moving, never RunEnded. The pause_end_s countdown runs from the last moving reading. The fixture's 264.6 s silence, spanning a console power-off and power-on, is one run.
5. Run end: `tick(t, in_combat)` ends the run when t - max(last moving reading time, last in_combat=True tick time during the pause) >= pause_end_s. `FinishedRun.ended_at` is always the last moving reading's time. `combat_extended` is True when combat delayed the end.
6. Counters (distance_m, elapsed_s, kcal) keep ONE `last` value per tracker across runs and reconnects. New value v adds v - last when v >= last, adds v when v < last (console reset), adds v when last is None (a workout under way when first seen counts from 0). Readings outside a run still update `last`. A missing field means "not in this packet", never 0.
7. If a run's first elapsed value counts from a None baseline (value E at time t), started_at = min(first moving reading time, t - E); otherwise the first moving reading's time.
8. duration_s = sum of elapsed deltas when the elapsed counter has been seen; else sum of reading intervals while moving, each capped at 3 s. Distance with no counter integrates speed over the same intervals. climb_ft = sum of distance delta (ft) x incline current at that reading / 100. incline_avg time-weighted over moving intervals. calories = sum of kcal deltas (None if never seen). HR outside 30..250 ignored; avg_hr = rounded mean of the rest, None if none.
9. `samples`: one per whole second from started_at to ended_at, (t, speed_mph, incline_pct): latest reading's values while moving, speed 0 while paused (mph = km/h / 1.609344); before the first reading (backdated start) the first reading's values.
10. Fixture tests use the README "Expected totals" (0.4971 mi, 419 s, 57 kcal, avg HR 73, climb 47.7 ft within 1 ft, incline 1.73% within 0.05, started_at = t0 + 0.1 - 32, ended_at = t0 + 721.7, and the +40 s shift giving two runs). "reconnect continues from counters" and "counter reset adds" use the fixture's power cycle; "six minutes stopped" and "combat keeps the run open" are synthetic.

Controller's later ruling on the implementer's gap calls (accepted): interval weighting uses the previous reading's values, climb uses the current reading's incline; samples at started_at + k s; tick() also emits Paused on >3 s silence; duration_s uses elapsed only if seen within that run; combat_extended = an in_combat tick after the last moving reading in the final pause.

## Detailed rules: task-6-rulings

# Task 6 rulings (binding; refine the brief)

1. `build_upload(run, game, run_id, tz) -> dict | None`. It returns None when `round(run.distance_mi, 2) == 0` or `round(run.duration_s) < 1`. The app (Task 8) logs these and discards them, because the site rejects a 0-distance run with 400.
2. Times:
   - `startedAt = floor(run.started_at)` and `endedAt = ceil(run.ended_at)`, both formatted as UTC `YYYY-MM-DDTHH:MM:SSZ`.
   - Every tSec, startSec and endSec is `round(t - floor(run.started_at))`, as an int clamped to >= 0.
   - `date` is the local calendar date of `run.started_at` in `tz` (a `tzinfo`; `None` means the system's local zone).
3. Rounding and clamps, so a real run is never refused by the site:

   | Field | Rule |
   |---|---|
   | distanceMi | round 2 dp |
   | durationSec | int(round()), clamp 1..86400 |
   | inclinePct | round 1 dp, clamp 0..15 |
   | climbFt | int(round()), clamp >= 0 |
   | calories | int, clamp 0..10000; key omitted when None |
   | avgHr | int; key omitted when None or outside 30..250 |
   | series speedMph | round 2 dp, clamp 0..30 |
   | series inclinePct | round 1 dp, clamp 0..15 |
   | `v` | always 1 |
4. Series:
   - Step k = 0..floor((ended_at - started_at) / 5) is at time `started_at + 5k`.
   - Each step's value comes from `run.samples` (per-second `(t, speed_mph, incline_pct)`): use the last sample at or before that time, or the first sample if there is none.
   - Both arrays have equal length, at most 30000.
5. Track:
   - Sort the game samples by t and keep those in `[run.started_at, run.ended_at]`.
   - A point is drawable when `ws in ON_MAP_WS` and it has none of PAUSED|LOADING|MOUNTED|SITTING|DEAD.
   - A new piece starts:
     - after a `load` event with `prev.t < load_t <= cur.t`;
     - when consecutive kept samples are more than 5 s apart;
     - after any non-drawable stretch;
     - on an x/y jump of more than 2000 units between consecutive samples.
   - Drop any point with |x| or |y| > 400000 or |z| > 100000.
   - Drop pieces with fewer than 2 points.
   - Points are `[tSec, x, y, z]`, all ints.
   - If the total exceeds 30000, thin each piece: keep every k-th point (k = ceil(total / 30000)) plus the piece's last point.
6. Fights:
   - Built from COMBAT-flagged game samples in any worldspace, sorted by t. Consecutive COMBAT samples less than 5 s apart belong to the same fight. start = first COMBAT sample's t; end = last COMBAT sample's t.
   - Kills and hits count toward a fight when `start - 2 <= t <= end + 2` (the killing blow lands between 1 Hz samples, after the last COMBAT sample). Each event counts in at most one fight, the earliest that matches.
   - Drop a fight with `end - start < 5` that has 0 hits and 0 kills.
   - Keep fights that START within `[run.started_at, run.ended_at]`. Clamp endSec to `(endedAt - startedAt) + 60`, keeping endSec >= startSec.
   - Position is the fight's first sample (x, y, z ints). `onMap` is whether that sample is drawable (rule 5).
   - Keep at most 500 fights, the first 500.
7. Key set: the "exactly the keys of fixtures/tracked-run.sample.json" test uses a run that has calories and avg_hr. That fixture lives at the REPO ROOT (`fixtures/tracked-run.sample.json`, i.e. `mod/helper/tests/../../../fixtures/`); don't copy it. Add a second check that `calories` and `avgHr` are absent when the run has None.

Controller's later ruling on the implementer's gap calls (accepted): an out-of-world track point breaks the piece like a non-drawable sample; a fight whose first sample is out of world is clamped into bounds; series is truncated to the first 30000 steps; run_id is unused in the body (it is the URL id); "earliest matching fight" can't happen (5 s merge gap > 2 s + 2 s slack) and is replaced by a test that an event outside both windows isn't counted.

## Detailed rules: task-8-rulings

# Task 8 rulings (binding; refine the brief)

## Files and folders
1. TRACKER_DIR = <the Windows known Documents folder> + `\My Games\Skyrim VR\SKSE\SkyrimRunner`.
   - Get the Documents folder with SHGetKnownFolderPath / FOLDERID_Documents via ctypes. Fall back to `%USERPROFILE%\Documents` if that fails.
   - OneDrive can redirect Documents, and the game writes under the known folder.
   - `--dir PATH` overrides TRACKER_DIR, for tests.
   - The sessions folder is `TRACKER_DIR\sessions`. Create TRACKER_DIR if it is missing.
2. Logging goes to `TRACKER_DIR\helper.log` through a RotatingFileHandler (maxBytes 1_000_000, backupCount 2, so 3 files), encoding utf-8.
   - Never log the upload key.
   - Every exception that reaches a loop's top is logged with its traceback, and the loop continues. An unhandled exception in `main()` is logged before exit.
   - An identical repeated error, such as the Bluetooth adapter being off every 10 s, is logged at most once per 10 min.
3. Housekeeping: at startup, delete `sessions\*.jsonl` older than 30 days by mtime. Log errors and continue.

## Single instance
4. `CreateMutexW(None, False, "SkyrimRunnerHelper")`. If `GetLastError() == 183` (ERROR_ALREADY_EXISTS), exit 0 at once.
   - Hold the handle for the life of the process.
   - The name is exactly `SkyrimRunnerHelper`, with no `Global\` or `Local\` prefix. The game plugin checks it with `OpenMutexW(SYNCHRONIZE, FALSE, L"SkyrimRunnerHelper")`.
   - In tests, the mutex sits behind a function you can fake or point at a unique name, so tests never hold the real one.

## Treadmill (read-only, binding)
5. Use the existing `TreadmillLink.find(prefix, timeout)` and `TreadmillLink.run(...)` from `srhelper/ftms.py`.
   - You may add an optional `on_connected: Callable[[], None] | None = None` parameter to `TreadmillLink.run`, passed through to `run_raw`. That adds no Bluetooth operation.
   - Add NO other Bluetooth call of any kind. Never write a characteristic or descriptor, and never reference the control point. `tests/test_read_only.py` enforces this.
   - Loop: `find` with a 10 s timeout. If nothing is found, try again (about every 10 s). `run` returns when the link drops; then loop.
   - Bleak exceptions, such as the adapter being off, are logged (rate-limited per rule 2) and retried after 10 s.

## Belt and messages
6. Feed every reading to `BeltTracker.feed` as it arrives.
   - Once a second: `follower.poll()`, then `tracker.tick(now, follower.in_combat(now))`.
   - On link drop: `tracker.disconnected(now)`.
   - `pause_end_s` is 300, or the `--test-pause-end SECONDS` value.
7. Status messages use the constants in `srhelper/status.py` (`StatusWriter.say`):
   - CONNECTED on every successful connect (on_connected).
   - RUN_STARTED on `RunStarted`. Paused and Resumed say nothing.
   - DISCONNECTED only when the link drops while the belt is moving (the last reading was moving and under 3 s old) and it isn't back within 10 s. Ryan powers the console off after every run, so a drop while paused is normal and silent.
   - NOT_CONNECTED when there is no treadmill connection and `follower.on_foot_moving_s(since) >= 120`, where `since = max(launch time, last disconnect time, last NOT_CONNECTED time)`. At most once per 10 min.
8. On `RunEnded(run)`:
   - Get `game = read_window(sessions_dir, run.started_at, run.ended_at)` and `payload = build_upload(run, game, run_id, None)`, with `run_id = str(uuid.uuid4())` (lowercase).
   - If the payload is None (a 0.00 mi run), log it and discard it, with no message.
   - Otherwise `outbox.add(run_id, payload)`, then:
     - **No upload key:** keep the run in the outbox. Say NO_KEY the first time this happens in a launch, and SAVED_PENDING after that.
     - **Key present:** `send(url, key, run_id, payload)`:
       - `"ok"`: `outbox.sent(run_id)` and `run_saved(payload["distanceMi"])`;
       - `"retry"`: SAVED_PENDING;
       - `"rejected"`: `outbox.rejected(run_id, "<status from log>")` and REJECTED.
   - Reload `config.ini` (`load_config`) before every send attempt, so a key or url Ryan sets while the helper runs takes effect without a restart.
9. Outbox retry runs at startup and every 5 min: send each `outbox.pending()` item. It is silent except: ok gives `outbox.sent`, and rejected gives `outbox.rejected` plus REJECTED. No key means skip, silently.

## Exit
10. Check `game_running()` every 30 s. The real check runs `tasklist /FI "IMAGENAME eq SkyrimVR.exe" /NH` with CREATE_NO_WINDOW and looks for `SkyrimVR.exe` in the output. A failed check counts as "running" (never exit on an error).
    - Exit when all of these hold continuously for 60 s:
      - the game is not running;
      - no run is open (started and not yet ended);
      - the outbox is empty, or a retry has failed since the game was last seen running.
    - If any condition breaks during the 60 s, for example the game relaunching, the countdown resets.
    - Exit code 0.

## Structure and tests
11. `Deps` bundles:
    - `now() -> float`, `sleep(s)` (async);
    - the treadmill link (with `find`/`run`, fakeable);
    - the session follower, outbox, `send`, status writer;
    - `game_running()`, `load_config()`, tracker_dir.

    Tests use a fake clock and a fake treadmill that replays `tests/fixtures/ftms-session1.jsonl` readings on the fake clock. No real Bluetooth, network or mutex in tests.
12. `srhelper/__main__.py` uses absolute imports (`from srhelper.app import main`) so PyInstaller works. Leave `--selftest` to Task 9; don't add it here.
13. The brief's five tests, plus tests for:
    - DISCONNECTED rules (drop while moving, not back in 10 s, gives the message; drop while paused gives none);
    - no key (NO_KEY once, then SAVED_PENDING, runs kept);
    - a 0.00 mi run is discarded;
    - the exit countdown resetting when the game comes back.

Controller's later ruling on the implementer's gap calls (accepted): a no-key retry counts as "failed" for the exit rule; first sight of the game closed triggers an immediate outbox retry; a retry pass stops at the first "retry" result; a run counts as open until its upload was attempted; the mutex is checked before any folder or log is created, and an unhandled exception in main is logged and exits 1.

## Detailed rules: task-9-rulings

# Task 9 rulings (binding; refine the brief)

1. **Proof is the exit code, not printed text.** A `--noconsole` (windowed) PyInstaller exe has no usable stdout (`sys.stdout` may be None).
   - `--selftest` prints `selftest ok` only when `sys.stdout` is usable. It exits 0 on success and 1 on any failure, logging the traceback to stderr if usable.
   - The exit code is the proof.
   - PowerShell does not wait for a GUI-subsystem exe launched with `&`, so `build.ps1` checks it with `Start-Process -Wait -PassThru` and reads `.ExitCode`.
2. **`--selftest` is self-contained and side-effect free.**
   - It must NOT:
     - acquire the mutex;
     - create or touch TRACKER_DIR;
     - write status.json or helper.log;
     - scan, connect to or otherwise use Bluetooth.
   - It must work while the real helper is running.
   - It embeds a short run of real treadmill notification hex strings copied from `tests/fixtures/ftms-session1.jsonl` (the exe can't read the tests folder). Enough moving packets with counters to finish a run.
   - Run them through `parse_treadmill_data` and `BeltTracker` (with a small pause_end_s), producing a `FinishedRun`.
   - Then call `build_upload` with a synthetic `GameSession` holding a few on-map samples, and check the payload has the formats §4 keys.
   - It also imports bleak's WinRT backend modules (import only, no scanning), so a missing hidden import fails the selftest instead of failing at Ryan's first run.
   - Put the selftest in `srhelper/selftest.py`, called from `main()` on `--selftest` before any mutex or folder work. Add a pytest that runs it in-process and expects success.
3. **Build.**
   - `mod/helper/build.ps1` uses the venv's PyInstaller (`mod/helper/.venv/Scripts/pyinstaller.exe` or `python -m PyInstaller`) and works from any current directory.
   - Flags: `--onefile --noconsole --name SkyrimRunnerHelper`, with `--paths` pointing at `mod/helper` so `srhelper` imports resolve. Use `--distpath mod/helper/dist`, `--workpath mod/helper/build` and `--specpath mod/helper/build`, so no stray `.spec` lands in the repo; commit a `.spec` only if a custom one is genuinely needed.
   - Add the hidden imports or `--collect-submodules` that bleak 3.1.0's WinRT backend needs. Find them by building and running the selftest.
   - The script stops on the first error (`$ErrorActionPreference = 'Stop'` plus exit-code checks), runs the selftest on the built exe, prints the exe size, and fails if the selftest exit code isn't 0.
4. **No console window.** Verify by reading the built exe's PE header: the Subsystem field must be 2 (IMAGE_SUBSYSTEM_WINDOWS_GUI). A short PowerShell or Python check is enough; build.ps1 may do it.
5. **Size:** report the size. If it is over about 30 MB, say what is pulling it in, and exclude obvious unneeded packages (e.g. tkinter) if they are bundled. Don't shrink at the cost of a failing selftest.
6. **Read-only treadmill:** no new Bluetooth operations anywhere. `tests/test_read_only.py` scans new `.py` files, including `selftest.py`.
