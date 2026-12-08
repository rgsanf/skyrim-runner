"""Read the in-game world position of every named Tamriel map marker from the game's master files.

The calibration data for drawing in-game paths on the paper map: every named marker's game-world
position. The app (lib/game-map.ts) matches each place in lib/places.json to its marker by exact
name and fits a transform from those (game x, y) points to the places' map pixels, so adding a
place whose marker is listed needs no re-extraction. Nothing in the game folder is modified.

How it works:
  1. Reads Skyrim.esm, Update.esm, Dawnguard.esm, HearthFires.esm, Dragonborn.esm and
     SkyrimVR.esm (in that order) from --data. A later file replaces an earlier record with
     the same form ID (form IDs are resolved through each file's master list).
  2. Walks the Tamriel (WRLD 0x3C) and the five capital city worldspaces' child groups, inflating zlib-compressed records.
  3. Keeps REFR records whose NAME is the MapMarker base object (0x10) and that have an XMRK
     subrecord; each gives a position (DATA) and a name (FULL).
  4. The files are localized, so FULL is a string ID looked up in
     Strings/<plugin>_ENGLISH.STRINGS.
  5. Writes every named marker, and reports any place in lib/places.json that doesn't match
     exactly one marker by name.

usage: python -I scripts/extract_map_markers.py --data "<SkyrimVR>/Data" [--out lib/game-markers.json]
"""
import argparse
import json
import struct
import zlib
from pathlib import Path

PLUGINS = ["Skyrim.esm", "Update.esm", "Dawnguard.esm", "HearthFires.esm", "Dragonborn.esm", "SkyrimVR.esm"]
TAMRIEL = (0, 0x3C)
MAP_MARKER = (0, 0x10)
# The five capitals' own map markers live in their city worldspaces (children of Tamriel that use
# Tamriel-aligned coordinates), not in Tamriel itself: Windhelm, Riften, Markarth, Whiterun, Solitude.
CITY_WORLDS = {(0, 0x1691D), (0, 0x16BB4), (0, 0x16D71), (0, 0x1A26F), (0, 0x37EDF)}
FLAG_LOCALIZED = 0x80
FLAG_DELETED = 0x20
FLAG_COMPRESSED = 0x00040000

ROOT = Path(__file__).resolve().parent.parent


def read_strings(path):
    """STRINGS file -> {id: text}."""
    data = path.read_bytes()
    count = struct.unpack_from("<I", data, 0)[0]
    base = 8 + 8 * count
    out = {}
    for i in range(count):
        sid, off = struct.unpack_from("<II", data, 8 + 8 * i)
        end = data.index(b"\0", base + off)
        out[sid] = data[base + off:end].decode("utf-8", errors="replace")
    return out


def subrecords(data):
    """Yield (type, payload) for each subrecord, honouring XXXX size overrides."""
    pos, big = 0, None
    while pos + 6 <= len(data):
        typ = data[pos:pos + 4].decode("ascii", errors="replace")
        size = struct.unpack_from("<H", data, pos + 4)[0]
        pos += 6
        if typ == "XXXX":
            big = struct.unpack_from("<I", data, pos)[0]
            pos += size
            continue
        if big is not None:
            size, big = big, None
        yield typ, data[pos:pos + size]
        pos += size


def parse_plugin(path, load_index, load_index_by_name, strings):
    """Return (markers, deleted): {(owner load index, local id): (name, (x, y, z))} for the map markers this
    plugin defines, and the set of keys of REFRs it flags deleted (tombstones for earlier plugins' records)."""
    data = path.read_bytes()
    assert data[:4] == b"TES4", path
    hdr_size, hdr_flags = struct.unpack_from("<II", data, 4)
    localized = bool(hdr_flags & FLAG_LOCALIZED)
    masters = [
        p.decode("ascii").rstrip("\0")
        for t, p in subrecords(data[24:24 + hdr_size])
        if t == "MAST"
    ]

    def resolve(fid):
        idx = fid >> 24
        owner = load_index_by_name[masters[idx].lower()] if idx < len(masters) else load_index
        return (owner, fid & 0xFFFFFF)

    found = {}
    deleted = set()

    def handle_refr(flags, fid, payload):
        if flags & FLAG_DELETED:
            # Deleted records usually carry no NAME/XMRK/DATA, so record the key unconditionally.
            deleted.add(resolve(fid))
            return
        if flags & FLAG_COMPRESSED:
            payload = zlib.decompress(payload[4:])
        base = pos = name = None
        is_marker = False
        for typ, sub in subrecords(payload):
            if typ == "NAME":
                base = resolve(struct.unpack("<I", sub)[0])
            elif typ == "XMRK":
                is_marker = True
            elif typ == "DATA":
                pos = struct.unpack_from("<3f", sub)
            elif typ == "FULL":
                if localized:
                    name = strings.get(struct.unpack("<I", sub)[0])
                else:
                    name = sub.rstrip(b"\0").decode("utf-8", errors="replace")
        if base == MAP_MARKER and is_marker and pos is not None:
            found[resolve(fid)] = (name, pos)

    def walk(start, end, in_tamriel):
        p = start
        while p < end:
            typ = data[p:p + 4]
            size, a, b = struct.unpack_from("<III", data, p + 4)
            if typ == b"GRUP":
                label, gtype = data[p + 8:p + 12], struct.unpack_from("<i", data, p + 12)[0]
                inner = in_tamriel
                if gtype == 1:  # world children
                    inner = resolve(struct.unpack("<I", label)[0]) in CITY_WORLDS | {TAMRIEL}
                walk(p + 24, p + size, inner)
                p += size
            else:
                if typ == b"REFR" and in_tamriel:
                    handle_refr(a, b, data[p + 24:p + 24 + size])
                p += 24 + size

    # top-level groups: only descend into WRLD
    p = 24 + hdr_size
    while p < len(data):
        size = struct.unpack_from("<I", data, p + 4)[0]
        if data[p:p + 4] == b"GRUP" and data[p + 8:p + 12] == b"WRLD":
            walk(p + 24, p + size, False)
        p += size
    return found, deleted


def merge_plugins(results):
    """Merge per-plugin (markers, deleted) results in load order: later records override earlier ones
    and a later plugin's deletion removes an earlier plugin's marker."""
    merged = {}
    for found, deleted in results:
        merged.update(found)
        for key in deleted:
            merged.pop(key, None)
    return merged


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="the game's Data folder")
    ap.add_argument("--out", default=str(ROOT / "lib" / "game-markers.json"))
    args = ap.parse_args()
    data_dir = Path(args.data)

    load_index_by_name = {name.lower(): i for i, name in enumerate(PLUGINS)}
    results = []
    for i, name in enumerate(PLUGINS):
        strings_path = data_dir / "Strings" / f"{Path(name).stem}_ENGLISH.STRINGS"
        strings = read_strings(strings_path) if strings_path.exists() else {}
        found, deleted = parse_plugin(data_dir / name, i, load_index_by_name, strings)
        print(f"{name}: {len(found)} marker records, {len(deleted)} deleted refs")
        results.append((found, deleted))
    merged = merge_plugins(results)

    named = {}
    for name, pos in merged.values():
        if name:
            named.setdefault(name, []).append(pos)

    places = json.loads((ROOT / "lib" / "places.json").read_text(encoding="utf-8"))
    missing = [
        f'{place["name"]} ({len(named.get(place["name"], []))} matches)'
        for place in places
        if len(named.get(place["name"], [])) != 1
    ]

    all_named = sorted(
        ({"name": n, "x": round(p[0]), "y": round(p[1])} for n, ps in named.items() for p in ps),
        key=lambda m: (m["name"], m["x"], m["y"]),
    )
    out = {"source": ", ".join(PLUGINS), "allNamed": all_named}
    Path(args.out).write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    print(f"{len(places) - len(missing)}/{len(places)} places matched; {len(all_named)} named Tamriel markers")
    if missing:
        print("unmatched: " + "; ".join(missing))


if __name__ == "__main__":
    main()
