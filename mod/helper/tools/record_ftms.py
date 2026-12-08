"""Record raw treadmill notifications to a JSONL file (read-only)."""
import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from bleak import BleakClient  # noqa: E402

from srhelper.ftms import TREADMILL_DATA_UUID, TreadmillLink  # noqa: E402


async def record(args) -> int:
    device = await TreadmillLink.find(args.name_prefix, args.find_timeout)
    if device is None:
        print(f"Treadmill not found (name starting {args.name_prefix!r}) within "
              f"{args.find_timeout:g}s. Is the console on?", file=sys.stderr)
        return 1
    count = 0
    with open(args.out, "w", encoding="utf-8") as f:
        def notified(_char, data):
            nonlocal count
            f.write(json.dumps({"t": time.time(), "hex": bytes(data).hex()}) + "\n")
            f.flush()
            count += 1

        async with BleakClient(device) as client:
            print(f"Connected to {device.name}; recording {args.seconds:g}s to {args.out}")
            await client.start_notify(TREADMILL_DATA_UUID, notified)
            await asyncio.sleep(args.seconds)
            await client.stop_notify(TREADMILL_DATA_UUID)
    print(f"Done: {count} messages written to {args.out}")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--seconds", type=float, required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--name-prefix", default="HZ_")
    p.add_argument("--find-timeout", type=float, default=90)
    return asyncio.run(record(p.parse_args()))


if __name__ == "__main__":
    sys.exit(main())
