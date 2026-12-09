import logging
import mmap
import os
import struct

from srhelper import beltshare
from srhelper.beltshare import MAGIC, SIZE, VERSION, BeltShare, NullBeltShare, pack_into


def unpack(buf):
    return struct.unpack_from("<IIIfI", buf)


def test_pack_into_writes_the_whole_layout():
    b = bytearray(b"\xff" * SIZE)
    pack_into(b, 4, 5.0, True)
    assert unpack(b) == (0x544C4542, 1, 4, 5.0, 1)
    assert bytes(b[:4]) == b"BELT"
    assert bytes(b[20:32]) == bytes(12)
    assert (MAGIC, VERSION, SIZE) == (0x544C4542, 1, 32)


class SpyBuffer(bytearray):
    """Remembers the seq in the block each time the speed field is written."""

    def __init__(self):
        super().__init__(SIZE)
        self.seq_at_speed_write = []

    def __setitem__(self, key, value):
        super().__setitem__(key, value)
        if isinstance(key, slice) and key.start == 12:
            self.seq_at_speed_write.append(struct.unpack_from("<I", self, 8)[0])


def test_publish_bumps_seq_by_two_and_writes_inside_an_odd_seq():
    buf = SpyBuffer()
    share = BeltShare(opener=lambda: buf)
    share.publish(5.0, True)
    share.publish(5.0, True)
    assert unpack(buf) == (MAGIC, VERSION, 4, 5.0, 1)
    assert buf.seq_at_speed_write and all(s % 2 == 1 for s in buf.seq_at_speed_write)


def test_close_leaves_the_belt_stopped():
    buf = bytearray(SIZE)
    share = BeltShare(opener=lambda: buf)
    share.publish(6.5, True)
    share.close()
    _, _, seq, mph, moving = unpack(buf)
    assert (mph, moving) == (0.0, 0)
    assert seq % 2 == 0


def test_an_opener_that_fails_never_raises_and_logs_once_per_ten_minutes(caplog):
    clock = [1000.0]

    def broken():
        raise OSError("no mapping")

    share = BeltShare(opener=broken, now=lambda: clock[0])
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        share.publish(5.0, True)
        share.publish(5.0, True)
        clock[0] += 599
        share.publish(5.0, True)
        clock[0] += 2
        share.publish(5.0, True)
        share.close()
    lines = [r.getMessage() for r in caplog.records if "belt share" in r.getMessage()]
    assert len(lines) == 2
    assert lines[0].startswith("belt share: could not open shared memory: ")


def test_null_belt_share_does_nothing():
    n = NullBeltShare()
    n.publish(5.0, True)
    n.close()


def test_real_named_mapping_round_trips():
    name = f"Local\\SkyrimRunnerBeltTest{os.getpid()}"
    share = BeltShare(opener=lambda: mmap.mmap(-1, SIZE, tagname=name))
    share.publish(5.0, True)
    reader = mmap.mmap(-1, SIZE, tagname=name)
    try:
        assert unpack(reader) == (MAGIC, VERSION, 2, 5.0, 1)
    finally:
        reader.close()
        share.close()
    assert beltshare.NAME == "Local\\SkyrimRunnerBelt"
