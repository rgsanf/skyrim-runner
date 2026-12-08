"""Packaging check behind `--selftest`. Self-contained and side-effect free.

No mutex, tracker folder, status.json, helper.log or Bluetooth: it only parses real
treadmill packets, builds an upload, and imports bleak's WinRT modules (import only,
no scanning) so a missing PyInstaller hidden import fails here, not at the first run.
The exit code is the proof; a windowed exe has no stdout.
"""
import importlib
import sys
import traceback
from datetime import timezone

from .belt import BeltTracker, RunEnded
from .ftms import parse_treadmill_data
from .gamelog import ON_MAP_WS, GameSession, Sample
from .join import build_upload

# (seconds after first packet, hex) copied from tests/fixtures/ftms-session1.jsonl
PACKETS = [
    (0.000, "ee0483027602320000000001000f010200f000042000"),
    (0.660, "4804830200000000002100"),
    (1.320, "4804830200000000002200"),
    (1.980, "480083020000010001"),
    (2.640, "4e04830280023c000000000000002300"),
    (3.300, "4804830200000000002400"),
    (3.960, "480083020000010001"),
    (4.560, "4804830200000000002500"),
    (5.220, "480083020000010001"),
    (5.880, "c804830200000100010300f000042600"),
    (6.540, "4804830200000000002700"),
    (7.200, "480083020000010001"),
    (7.860, "4c04830246000000000100012800"),
    (8.460, "4804830200000000002900"),
    (9.120, "480083020000010001"),
    (9.780, "4804830200000100012a00"),
    (10.440, "4804830200000000002b00"),
    (11.100, "480083020000010001"),
    (11.760, "4804830200000100012c00"),
    (12.420, "4c04830250000000000000002d00"),
    (13.020, "480083020000010001"),
    (13.680, "4804830200000000002e00"),
    (14.340, "4804830200000000002f00"),
    (15.000, "480083020000010001"),
    (15.660, "4804830200000000003000"),
    (16.320, "4804830200000000003100"),
    (16.980, "480083020000010001"),
    (17.580, "4804830200000000003200"),
    (18.240, "cc0483025a000000000000000400f000043300"),
    (18.900, "480083020000010001"),
    (19.559, "4804830200000000003400"),
    (20.219, "480083020000010001"),
    (20.880, "4804830200000100013500"),
    (21.480, "4804830200000000003600"),
    (22.139, "480083020000010001"),
    (22.799, "4804830200000100013700"),
    (23.459, "4c04830264000000000000003800"),
    (24.120, "480083020000010001"),
    (24.780, "4804830200000100013900"),
    (25.439, "4804830200000000003a00"),
    (26.039, "480083020000010001"),
    (26.700, "4804830200000000003b00"),
    (27.359, "4804830200000000003c00"),
    (28.019, "480083020000010001"),
    (28.679, "4804830200000000003d00"),
    (29.339, "4804830200000000003e00"),
    (30.059, "480083020000010001"),
    (30.600, "cc0483026e000000000000000500f000043f00"),
    (31.259, "4804830200000000004000"),
    (31.919, "480083020000010001"),
    (32.579, "4804830200000000004100"),
    (33.299, "480083020000010001"),
    (33.899, "4804830200000100014200"),
    (34.499, "4804830200000000004300"),
    (35.159, "480083020000010001"),
    (35.819, "4c04830278000000000100014400"),
    (36.479, "4804830200000000004500"),
    (37.139, "480083020000010001"),
    (37.799, "4804830200000100014600"),
    (38.459, "4804830200000000004700"),
]

BLEAK_MODULES = (
    "bleak",
    "bleak.backends.winrt.client",
    "bleak.backends.winrt.scanner",
    "bleak.backends.winrt.adapter",
    "bleak.backends.winrt.util",
    "winrt.runtime",
    "winrt.windows.foundation",
    "winrt.windows.foundation.collections",
    "winrt.windows.storage.streams",
    "winrt.windows.devices.enumeration",
    "winrt.windows.devices.radios",
    "winrt.windows.devices.bluetooth",
    "winrt.windows.devices.bluetooth.advertisement",
    "winrt.windows.devices.bluetooth.genericattributeprofile",
)

UPLOAD_KEYS = ("v", "date", "startedAt", "endedAt", "durationSec", "distanceMi",
               "inclinePct", "climbFt", "series", "track", "fights")


def _finished_run():
    t0 = 1_000_000.0
    belt = BeltTracker(5)
    for dt, hex_ in PACKETS:
        belt.feed(parse_treadmill_data(t0 + dt, bytes.fromhex(hex_)))
    end = t0 + PACKETS[-1][0]
    for wait in (5, 10, 20):
        for ev in belt.tick(end + wait, False):
            if isinstance(ev, RunEnded):
                return ev.run
    raise AssertionError("no run ended")


def run():
    """Raise on any failure."""
    for name in BLEAK_MODULES:
        importlib.import_module(name)
    fin = _finished_run()
    assert fin.distance_mi > 0 and fin.duration_s >= 1, fin
    ws = next(iter(ON_MAP_WS))
    game = GameSession(samples=[
        Sample(fin.started_at + 1 + 2 * i, ws, 1000 + 50 * i, 2000, 0, 1) for i in range(5)])
    up = build_upload(fin, game, "selftest", timezone.utc)
    assert up is not None
    missing = [k for k in UPLOAD_KEYS if k not in up]
    assert not missing, missing


def main() -> int:
    try:
        run()
    except Exception:
        if sys.stderr is not None:
            traceback.print_exc()
        return 1
    if sys.stdout is not None:
        print("selftest ok")
    return 0
