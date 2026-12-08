"""Helper config: config.ini in the tracker dir, created with defaults if missing."""

import configparser
import logging
from dataclasses import dataclass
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


@dataclass(frozen=True)
class Config:
    url: str
    upload_key: str
    name_prefix: str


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
        log.warning("config.ini is unreadable, using defaults: %s", e)
        return defaults
    url = parser.get("site", "url", fallback=DEFAULT_URL).strip().rstrip("/")
    key = parser.get("site", "upload_key", fallback="").strip()
    prefix = parser.get("treadmill", "name_prefix", fallback=DEFAULT_PREFIX)
    return Config(url or DEFAULT_URL, key, prefix)
