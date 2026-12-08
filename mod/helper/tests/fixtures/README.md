# Treadmill fixtures

Real recordings from Ryan's Horizon 7.0 AT-05 (advertises as `HZ_7.0AT-05/-25_1C2D`), made with `tools/record_ftms.py` on 2026-12-07. Read-only: the recorder only subscribes to Treadmill Data (0x2ACD).

Each line is `{"t": <epoch s>, "hex": "<notification bytes>"}`, or `{"t": ..., "event": "connected"|"disconnected"}`. Times below are seconds after the first line (`t0 = 1796703410.129`).

## ftms-session1.jsonl

What Ryan did. Speeds are what the console reported (6.43 km/h = 4 mph, 8.04 km/h = 5 mph, 3.22 km/h = 2 mph):

| Time (s) | What happened |
|---|---|
| before 0 | Belt already started 32 s before recording (first packet says elapsed 32, distance 50 m) |
| 0.0 | Connected. Walking at 6.43 km/h, 0% |
| 88 | Speed up to 8.04 km/h |
| 148 | Incline up to 5% |
| 207.2 -> 241.6 | **Pause** (last moving packet at 207.2, next moving packet at 241.6) |
| 301.6 -> 337.3 | **Stop pressed, restarted** about 36 s later |
| 344.5 | Incline back to 0% |
| 397.2 | **Stop.** Last packet. Connected and silent until... |
| 553.2 | **Console powered off:** `disconnected` event immediately |
| 658.7 | Console powered on: `connected` |
| 661.8 | Belt started: new console workout. About 2 mph, then speed and incline raised every ~10 s, up to 4.5 km/h and 2% |
| 721.7 | Stop. Last packet |
| 746.3 | Console powered off: `disconnected` |

## Observations

1. **Packets only flow while the belt moves.** About one every 0.66 s (never more than 0.78 s apart while moving). When the belt stops, pause and stop alike, packets stop at once. The last packet before the silence still shows full speed; there is no speed-0 packet at the stop. An idle console stays connected and silent (156 s here, no sleep seen).
2. **Resuming:** the first packets after a silence can be speed 0.0 (once, after the pause) and 0.8 km/h (the belt ramping up), then the speed from before the pause.
3. **Pause and stop look the same on the wire.** Neither resets the counters: across the pause, distance stayed 480 and elapsed went 239 -> 240 -> 241; across the stop, distance stayed 610 and elapsed went 300 -> 301. The elapsed counter does not advance while stopped, so it counts moving time.
4. **Powering the console off** gives an immediate `disconnected`. Powering it on reconnects (here within ~10 s) while idle, before the belt starts.
5. **A power cycle starts a new console workout: every counter resets.** The first two packets after the belt starts carry no counters, then elapsed 1, kcal 0, and distance 10 at elapsed 10. No stale values from the old workout appear.
6. **Fields vary per packet.** Speed and incline are in every packet. Elapsed is in about 2 of 3, distance in about 1 of 7 (every ~4-5 s), kcal in about 1 of 9. Heart rate appears only while the hand grips are held (part 2: 28 readings, 55-101 bpm); otherwise it is 0, which parses as None. A missing field means "not in this packet", never zero.
7. **Resolution:** distance counts in 10 m steps; incline in 0.5% steps (0 to 15); speed in 0.01 km/h.

## Expected totals, whole file as one run

These are the belt tracker's totals on its own (`BeltTracker`, `test_belt.py`). The app splits this recording into **two runs** (0.46 mi / 360 s, then 0.04 mi / 59 s), because the console was powered off 156 s after the belt stopped (397.2 to 553.2) and stayed off for more than 60 s, which ends the run.

The silence from 397.2 to 661.8 is 264.6 s, under the 300 s pause limit, so with `pause_end_s = 300` the whole file is **one run with three pauses**, the last one spanning a power cycle and a counter reset.

| Value | Expected | From |
|---|---|---|
| distance | 800 m = **0.4971 mi** | 740 m (part 1, counted from 0) + 60 m (part 2, after the reset) |
| duration (moving) | **419 s** | elapsed 360 + 59 |
| calories | **57** | kcal 54 + 3 |
| average heart rate | **73** | mean of the 28 grip readings (72.68) |
| climb | **47.7 ft** (within 1 ft) | sum of each distance delta x the incline at that packet |
| incline average | **1.73%** (within 0.05) | time-weighted over moving intervals |
| started_at | t0 + 0.1 - 32 | first packet's time minus its elapsed counter |
| ended_at | t0 + 721.7 | last moving packet |

Shift every line after 553.2 by +40 s and the last silence becomes 304.6 s: then it is two runs, 740 m / 360 s and 60 m / 59 s.
