"""Tripwire: the helper must never write to the treadmill.

Scans every .py/.pyw file under mod/helper/ (except .venv, build, dist, tests)
for GATT write calls, the FTMS control point (0x2AD9) and stop_notify. Comments are ignored;
strings and docstrings count. The only treadmill operations allowed are scanning, connect,
start_notify and disconnect.
"""
import io
import tokenize
from pathlib import Path

FORBIDDEN = ("write_gatt_char", "write_gatt_descriptor", "2ad9", "control_point", "stop_notify")
ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".venv", "build", "dist", "tests"}


def scanned_files():
    return sorted(f for pat in ("*.py", "*.pyw") for f in ROOT.rglob(pat)
                  if not SKIP_DIRS & set(f.relative_to(ROOT).parts[:-1]))


def find_forbidden(path):
    """Return [(line_number, word)] for forbidden words outside comments."""
    source = Path(path).read_text(encoding="utf-8")
    hits = []
    for tok in tokenize.generate_tokens(io.StringIO(source).readline):
        if tok.type == tokenize.COMMENT:
            continue
        lowered = tok.string.lower()
        for word in FORBIDDEN:
            start = 0
            while (i := lowered.find(word, start)) != -1:
                line = tok.start[0] + tok.string.count("\n", 0, i)
                hits.append((line, word))
                start = i + 1
    return sorted(hits)


def test_package_never_writes_to_the_treadmill():
    problems = []
    files = scanned_files()
    assert ROOT / "srhelper" / "__init__.py" in files
    for f in files:
        for line, word in find_forbidden(f):
            problems.append(f"{f.relative_to(ROOT).as_posix()}:{line}: {word}")
    assert not problems, "Forbidden treadmill write/control-point reference:\n" + "\n".join(problems)


def test_guard_catches_a_write(tmp_path):
    f = tmp_path / "bad.py"
    f.write_text("await client.write_gatt_char(uuid, b'x')\n", encoding="utf-8")
    assert find_forbidden(f) == [(1, "write_gatt_char")]

    f.write_text("UUID = 0x2AD9\n", encoding="utf-8")
    assert find_forbidden(f) == [(1, "2ad9")]

    f.write_text('name = "Control_Point"\n', encoding="utf-8")
    assert find_forbidden(f) == [(1, "control_point")]

    f.write_text('"""doc\nwrite_gatt_descriptor"""\n', encoding="utf-8")
    assert find_forbidden(f) == [(2, "write_gatt_descriptor")]

    f.write_text("x = 1  # write_gatt_char 0x2AD9 control_point\ns = '#'; y = '2ad9'\n", encoding="utf-8")
    assert find_forbidden(f) == [(2, "2ad9")]

    f.write_text("# write_gatt_char is forbidden\nx = 1\n", encoding="utf-8")
    assert find_forbidden(f) == []

    f.write_text("await client.stop_notify(UUID)\n", encoding="utf-8")
    assert find_forbidden(f) == [(1, "stop_notify")]
