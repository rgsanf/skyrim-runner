"""requirements.txt pins every runtime package the exe bundles: bleak and all it pulls in."""
import re
from importlib import metadata
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

HELPER = Path(__file__).resolve().parent.parent


def pins(name):
    out = {}
    for line in (HELPER / name).read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line or line.startswith("-r"):
            continue
        m = re.fullmatch(r"([A-Za-z0-9_.\-]+)==(\S+)", line)
        assert m, f"{name}: not an exact pin: {line!r}"
        out[canonicalize_name(m.group(1))] = m.group(2)
    return out


def runtime_closure(root="bleak"):
    """bleak plus every requirement it needs on this machine, transitively."""
    seen, todo = set(), [root]
    while todo:
        name = canonicalize_name(todo.pop())
        if name in seen:
            continue
        seen.add(name)
        for spec in metadata.requires(name) or []:
            req = Requirement(spec)
            if req.marker is None or req.marker.evaluate({"extra": ""}):
                todo.append(req.name)
    return seen


def test_every_runtime_package_is_pinned_to_the_installed_version():
    pinned = pins("requirements.txt")
    needed = runtime_closure()
    assert len(needed) > 5                        # bleak, winrt-runtime, the winrt-Windows.* set...
    assert set(pinned) == needed
    for name, version in pinned.items():
        assert metadata.version(name) == version, name


def test_dev_requirements_include_the_runtime_pins():
    text = (HELPER / "requirements-dev.txt").read_text(encoding="utf-8")
    assert "-r requirements.txt" in text.splitlines()
    dev = pins("requirements-dev.txt")
    assert {"pytest", "pyinstaller"} <= set(dev)
    for name, version in dev.items():
        assert metadata.version(name) == version, name
