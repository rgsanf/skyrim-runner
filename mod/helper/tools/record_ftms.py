"""Record raw treadmill notifications to a JSONL file (read-only), reconnecting after drops."""
import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from srhelper.ftms import TreadmillLink  # noqa: E402
from srhelper.recorder import record_session  # noqa: E402


async def record(args) -> int:
    count = 0
    with open(args.out, "w", encoding="utf-8") as f:
        def emit(obj):
            nonlocal count
            f.write(json.dumps(obj) + "\n")
            f.flush()
            if "hex" in obj:
                count += 1
            else:
                print(f"{obj['event']}", flush=True)

        print(f"Recording up to {args.seconds:g}s to {args.out} (waiting for the treadmill)",
              flush=True)
        try:
            found = await record_session(TreadmillLink, args.seconds, emit,
                                         args.name_prefix, min(15.0, args.find_timeout))
        except (KeyboardInterrupt, asyncio.CancelledError):
            print("Stopped by user.")
            found = True
    if not found:
        print(f"Treadmill not found (name starting {args.name_prefix!r}) in {args.seconds:g}s. "
              "Is the console on?", file=sys.stderr)
        return 1
    print(f"Done: {count} messages written to {args.out}")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--seconds", type=float, required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--name-prefix", default="HZ_")
    p.add_argument("--find-timeout", type=float, default=15,
                   help="per-search timeout in seconds (capped at 15)")
    try:
        return asyncio.run(record(p.parse_args()))
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
