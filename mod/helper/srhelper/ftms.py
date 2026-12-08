"""Read-only link to the treadmill's FTMS Treadmill Data notifications.

Only scanning, subscribing to notifications and stopping them are used here.
"""
import asyncio
import logging
import struct
import time
from dataclasses import dataclass
from typing import Callable, Optional

from bleak import BleakClient, BleakScanner

log = logging.getLogger(__name__)

TREADMILL_DATA_UUID = "00002acd-0000-1000-8000-00805f9b34fb"


@dataclass
class TreadmillReading:
    t: float
    speed_kmh: Optional[float]
    incline_pct: Optional[float]
    distance_m: Optional[int]
    elapsed_s: Optional[int]
    kcal: Optional[int]
    hr: Optional[int]


def parse_treadmill_data(t: float, data: bytes) -> TreadmillReading:
    """Parse an FTMS Treadmill Data message. Raises ValueError if it is too short."""
    data = bytes(data)
    pos = 0

    def take(fmt):
        nonlocal pos
        size = struct.calcsize(fmt)
        if pos + size > len(data):
            raise ValueError(f"treadmill data too short: {len(data)} bytes")
        vals = struct.unpack_from(fmt, data, pos)
        pos += size
        return vals

    (flags,) = take("<H")
    speed = incline = distance = elapsed = kcal = hr = None
    if not flags & 0x0001:
        speed = take("<H")[0] / 100
    if flags & 0x0002:
        take("<H")
    if flags & 0x0004:
        lo, hi = take("<HB")
        distance = lo | (hi << 16)
    if flags & 0x0008:
        raw, _ramp = take("<hh")
        incline = None if raw == 0x7FFF else raw / 10
    if flags & 0x0010:
        take("<HH")
    if flags & 0x0020:
        take("<B")
    if flags & 0x0040:
        take("<B")
    if flags & 0x0080:
        total, _per_hour, _per_min = take("<HHB")
        kcal = None if total == 0xFFFF else total
    if flags & 0x0100:
        bpm = take("<B")[0]
        hr = bpm or None
    if flags & 0x0200:
        take("<B")
    if flags & 0x0400:
        elapsed = take("<H")[0]
    if flags & 0x0800:
        take("<H")
    if flags & 0x1000:
        take("<hh")
    return TreadmillReading(t, speed, incline, distance, elapsed, kcal, hr)


class TreadmillLink:
    @staticmethod
    async def find(name_prefix: str, timeout: float):
        """Find the treadmill (not its speaker) by advertised name; None if not seen in time."""
        def match(device, adv):
            name = device.name or getattr(adv, "local_name", None) or ""
            return name.startswith(name_prefix) and "SPK" not in name.upper()

        return await BleakScanner.find_device_by_filter(match, timeout=timeout)

    @staticmethod
    async def run_raw(device, on_data: Callable[[bytes], None],
                      on_connected: Callable[[], None],
                      on_disconnect: Callable[[], None]) -> None:
        """Subscribe to Treadmill Data and hand over raw messages until the link drops.

        on_connected fires once notifications are on; on_disconnect fires once on the way out.
        """
        gone = asyncio.Event()

        def disconnected(_client):
            gone.set()

        def notified(_char, data):
            on_data(bytes(data))

        client = BleakClient(device, disconnected_callback=disconnected)
        try:
            await client.connect()
            await client.start_notify(TREADMILL_DATA_UUID, notified)
            on_connected()
            await gone.wait()
        finally:
            if client.is_connected:
                try:
                    await client.stop_notify(TREADMILL_DATA_UUID)
                except Exception:
                    log.debug("stop_notify failed", exc_info=True)
                try:
                    await client.disconnect()
                except Exception:
                    log.debug("disconnect failed", exc_info=True)
            on_disconnect()

    @classmethod
    async def run(cls, device, on_reading: Callable[[TreadmillReading], None],
                  on_disconnect: Callable[[], None],
                  on_connected: Optional[Callable[[], None]] = None) -> None:
        """Subscribe to Treadmill Data until the link drops, then call on_disconnect once.

        on_connected (optional) fires once notifications are on.
        """
        def on_data(data):
            try:
                reading = parse_treadmill_data(time.time(), data)
            except ValueError as e:
                log.warning("skipping bad treadmill message %s: %s", data.hex(), e)
                return
            on_reading(reading)

        await cls.run_raw(device, on_data, on_connected or (lambda: None), on_disconnect)
