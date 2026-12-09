"""Belt share: the belt's speed for the game plugin, in a named shared-memory block.

Formats section 5. 32 bytes, little-endian: magic "BELT", version 1, seq, speed in mph (f32),
moving (u32 0/1), then zeros. The seq is a seqlock: odd while a write is under way, even when
it's done, +2 per publish. The plugin treats the belt as stopped once seq hasn't changed for
2 s, so a helper that dies mid-run stops the character too.

Only local memory is written here; nothing is ever sent to the treadmill.
"""
import logging
import mmap
import struct
import time
from typing import Any, Callable, Optional

log = logging.getLogger("srhelper")

NAME = "Local\\SkyrimRunnerBelt"
SIZE = 32
MAGIC = 0x544C4542  # the bytes "BELT"
VERSION = 1
WARN_EVERY_S = 600


def pack_into(buf, seq: int, mph: float, moving: bool) -> None:
    """Write the whole layout into buf (a bytearray or an mmap of SIZE bytes)."""
    struct.pack_into("<IIIfI12x", buf, 0, MAGIC, VERSION, seq, mph, 1 if moving else 0)


def _open_mapping():
    return mmap.mmap(-1, SIZE, tagname=NAME)


class BeltShare:
    def __init__(self, opener: Callable[[], Any] = _open_mapping, now: Callable[[], float] = time.time):
        self._opener = opener
        self._now = now
        self._buf: Optional[Any] = None
        self._seq = 0
        self._last_warn: Optional[float] = None

    def _open(self):
        buf = self._opener()
        magic, version, seq = struct.unpack_from("<III", buf, 0)
        # A block a previous helper left (the plugin still holds it): carry on from its seq.
        self._seq = seq & ~1 if (magic, version) == (MAGIC, VERSION) else 0
        self._buf = buf
        return buf

    def publish(self, mph: float, moving: bool) -> None:
        """Share one reading. Never raises: a failure is logged at most every 10 minutes."""
        try:
            buf = self._buf if self._buf is not None else self._open()
            seq = self._seq
            buf[0:8] = struct.pack("<II", MAGIC, VERSION)
            buf[8:12] = struct.pack("<I", (seq + 1) & 0xFFFFFFFF)        # odd: writing
            buf[12:20] = struct.pack("<fI", float(mph), 1 if moving else 0)
            buf[20:32] = bytes(12)
            buf[8:12] = struct.pack("<I", (seq + 2) & 0xFFFFFFFF)        # even: done
            self._seq = (seq + 2) & 0xFFFFFFFF
        except Exception as e:
            now = self._now()
            if self._last_warn is None or now - self._last_warn >= WARN_EVERY_S:
                self._last_warn = now
                verb = "open" if self._buf is None else "write"
                log.warning("belt share: could not %s shared memory: %s", verb, e)

    def close(self) -> None:
        """Leave the belt stopped for the plugin, then let the block go."""
        self.publish(0.0, False)
        buf, self._buf = self._buf, None
        if buf is not None and hasattr(buf, "close"):
            try:
                buf.close()
            except Exception:
                pass


class NullBeltShare:
    """Shares nothing (tests, and anything without a plugin to read it)."""

    def publish(self, mph: float, moving: bool) -> None:
        pass

    def close(self) -> None:
        pass
