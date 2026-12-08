"""Reconnecting raw recorder loop (read-only): find, subscribe, repeat until time is up."""
import asyncio
import sys
import time


async def record_session(link, seconds, emit, name_prefix="HZ_", find_timeout=15.0,
                         retry_delay=1.0, clock=time.time, err=sys.stderr):
    """Record for `seconds` overall, reconnecting after drops. Returns True if ever found.

    emit(dict) is called for each event and notification line.
    """
    deadline = clock() + seconds
    found_ever = False
    while (remaining := deadline - clock()) > 0:
        try:
            device = await link.find(name_prefix, min(find_timeout, remaining))
        except Exception as e:
            print(f"search failed: {e!r}; retrying", file=err)
            await asyncio.sleep(retry_delay)
            continue
        if device is None:
            continue
        found_ever = True
        connected = False

        def on_data(data):
            emit({"t": clock(), "hex": data.hex()})

        def on_connected():
            nonlocal connected
            connected = True
            emit({"t": clock(), "event": "connected"})

        def on_disconnect():
            if connected:
                emit({"t": clock(), "event": "disconnected"})

        try:
            await asyncio.wait_for(link.run_raw(device, on_data, on_connected, on_disconnect),
                                   timeout=max(deadline - clock(), 0.001))
        except asyncio.TimeoutError:
            break
        except Exception as e:
            print(f"link error: {e!r}; retrying", file=err)
        if deadline - clock() > 0:
            await asyncio.sleep(retry_delay)
    return found_ever
