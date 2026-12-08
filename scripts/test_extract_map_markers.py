"""Checks for extract_map_markers.py that need no game files: python -I scripts/test_extract_map_markers.py"""
import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract_map_markers as m


def record(typ, flags, fid, payload=b""):
    return typ + struct.pack("<IIIIHH", len(payload), flags, fid, 0, 0, 0) + payload


def sub(typ, payload):
    return typ + struct.pack("<H", len(payload)) + payload


def grup(label, gtype, body):
    return b"GRUP" + struct.pack("<I", 24 + len(body)) + label + struct.pack("<iHHHH", gtype, 0, 0, 0, 0) + body


def synthetic_plugin(refrs, masters=()):
    mast = b"".join(sub(b"MAST", name + b"\0") for name in masters)
    tes4 = record(b"TES4", 0, 0, sub(b"HEDR", b"\0" * 12) + mast)
    tamriel = grup(struct.pack("<I", 0x3C), 1, b"".join(refrs))
    return tes4 + grup(b"WRLD", 0, tamriel)


class Tombstones(unittest.TestCase):
    def test_deleted_refr_without_subrecords_is_a_tombstone(self):
        marker = record(b"REFR", 0, 0x100, sub(b"NAME", struct.pack("<I", 0x10)) + sub(b"XMRK", b"")
                        + sub(b"DATA", struct.pack("<6f", 1, 2, 3, 0, 0, 0)))
        gone = record(b"REFR", m.FLAG_DELETED, 0x100)
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d, "a.esm"), Path(d, "b.esm")
            a.write_bytes(synthetic_plugin([marker]))
            b.write_bytes(synthetic_plugin([gone], [b"a.esm"]))
            idx = {"a.esm": 0, "b.esm": 1}
            ra = m.parse_plugin(a, 0, idx, {})
            rb = m.parse_plugin(b, 1, idx, {})
        self.assertEqual(list(ra[0]), [(0, 0x100)])
        self.assertEqual(rb[0], {})
        self.assertEqual(rb[1], {(0, 0x100)})

    def test_later_deletion_removes_earlier_marker(self):
        key = (0, 0x100)
        merged = m.merge_plugins([({key: ("X", (1, 2, 3))}, set()), ({}, {key})])
        self.assertEqual(merged, {})


if __name__ == "__main__":
    unittest.main()
