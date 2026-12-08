"""Helper config: config.ini in the tracker dir, created with defaults if missing.

The upload key must never reach the log: a parse error is logged by type and line number
only (configparser's own message quotes the offending line), once per version of the file.
"""

import configparser
import logging
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger("srhelper")

DEFAULT_URL = "https://skyrim-runner.vercel.app"
DEFAULT_PREFIX = "HZ_"

DEFAULT_TEXT = """[site]
url = https://skyrim-runner.vercel.app
upload_key =

[treadmill]
name_prefix = HZ_
"""

_warned: set = set()            # (path, mtime_ns, size) of config files already reported


@dataclass(frozen=True)
class Config:
    url: str
    upload_key: str = field(repr=False)
    name_prefix: str


def _line_numbers(e: BaseException) -> list:
    lines = [n for n, _ in getattr(e, "errors", None) or []]
    lineno = getattr(e, "lineno", None)
    if lineno is not None:
        lines.append(lineno)
    return sorted({n for n in lines if isinstance(n, int)})


def _warn_unreadable(path: Path, e: BaseException) -> None:
    """Type and line numbers only, never the text; once per version of the file."""
    try:
        st = path.stat()
        version = (str(path), st.st_mtime_ns, st.st_size)
    except OSError:
        version = (str(path), None, None)
    if version in _warned:
        return
    if len(_warned) > 100:
        _warned.clear()
    _warned.add(version)
    lines = _line_numbers(e)
    where = f" (line {', '.join(map(str, lines))})" if lines else ""
    log.warning("config.ini is unreadable, using defaults: %s%s", type(e).__name__, where)


def load_config(dir) -> Config:
    path = Path(dir) / "config.ini"
    defaults = Config(DEFAULT_URL, "", DEFAULT_PREFIX)
    if not path.exists():
        try:
            Path(dir).mkdir(parents=True, exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(DEFAULT_TEXT)
        except OSError as e:
            log.warning("could not create config.ini: %s", e)
        return defaults
    parser = configparser.ConfigParser(interpolation=None)
    try:
        with open(path, encoding="utf-8-sig") as f:
            parser.read_file(f)
    except (configparser.Error, OSError, UnicodeDecodeError) as e:
        _warn_unreadable(path, e)
        return defaults
    url = parser.get("site", "url", fallback=DEFAULT_URL).strip().rstrip("/")
    key = parser.get("site", "upload_key", fallback="").strip()
    prefix = parser.get("treadmill", "name_prefix", fallback=DEFAULT_PREFIX)
    return Config(url or DEFAULT_URL, key, prefix)
