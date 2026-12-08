import logging

import pytest

from srhelper.config import Config, load_config

DEFAULT = """[site]
url = https://skyrim-runner.vercel.app
upload_key =

[treadmill]
name_prefix = HZ_
"""


def test_creates_default_config(tmp_path):
    cfg = load_config(tmp_path)
    assert (tmp_path / "config.ini").read_text(encoding="utf-8").replace("\r\n", "\n") == DEFAULT
    assert cfg == Config("https://skyrim-runner.vercel.app", "", "HZ_")


def test_reads_and_strips(tmp_path):
    (tmp_path / "config.ini").write_text(
        "[site]\nurl =  https://x.example/ \nupload_key =  abc \n[treadmill]\nname_prefix = ZZ_\n",
        encoding="utf-8")
    assert load_config(tmp_path) == Config("https://x.example", "abc", "ZZ_")


def test_missing_keys_use_defaults(tmp_path):
    (tmp_path / "config.ini").write_text("[site]\nupload_key = k\n", encoding="utf-8")
    assert load_config(tmp_path) == Config("https://skyrim-runner.vercel.app", "k", "HZ_")


def test_malformed_file_logged_and_not_overwritten(tmp_path, caplog):
    text = "this is [not ini\n"
    p = tmp_path / "config.ini"
    p.write_text(text, encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        cfg = load_config(tmp_path)
    assert cfg == Config("https://skyrim-runner.vercel.app", "", "HZ_")
    assert p.read_text(encoding="utf-8") == text
    assert "config" in caplog.text.lower()


def test_bom_prefixed_file_loads_key(tmp_path):
    (tmp_path / "config.ini").write_bytes(
        b"\xef\xbb\xbf[site]\nurl = https://x.example\nupload_key = abc\n")
    assert load_config(tmp_path) == Config("https://x.example", "abc", "HZ_")


# ---------------------------------------------------------------- the key never reaches the log

KEY48 = "Zq7Xv2Lm9Pk4Rt8Wn3Bc6Hd1Fj5Gs0Ty7Ua2Ei9Ok4Mp8Nb3"   # 48 characters, key-like
assert len(KEY48) == 48


@pytest.mark.parametrize("text", [
    "[site]\nurl = https://x.test\nupload_key =\n" + KEY48 + "\n",          # key on its own line
    "[site]\nurl = https://x.test\nupload_key " + KEY48 + "\n",              # no "="
    "upload_key = " + KEY48 + "\n[site]\n",                                  # before any section
])
def test_malformed_config_never_logs_the_key(tmp_path, caplog, text):
    (tmp_path / "config.ini").write_text(text, encoding="utf-8")
    with caplog.at_level(logging.DEBUG):
        cfg = load_config(tmp_path)
    assert cfg.upload_key == ""
    assert "config.ini" in caplog.text
    assert KEY48 not in caplog.text
    assert KEY48[:12] not in caplog.text
    for r in caplog.records:
        assert KEY48 not in r.getMessage() and KEY48 not in str(r.args)


def test_malformed_config_warning_names_type_and_line(tmp_path, caplog):
    (tmp_path / "config.ini").write_text("[site]\nurl = https://x.test\nupload_key " + KEY48 + "\n",
                                         encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        load_config(tmp_path)
    assert "ParsingError" in caplog.text
    assert "line 3" in caplog.text


def test_malformed_config_warning_is_logged_once_across_loads(tmp_path, caplog):
    (tmp_path / "config.ini").write_text("[site]\nupload_key " + KEY48 + "\n", encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        for _ in range(30):                       # the treadmill loop reloads about every 10 s
            load_config(tmp_path)
    warnings = [r for r in caplog.records if "config.ini" in r.getMessage()]
    assert len(warnings) == 1


def test_config_repr_hides_the_key():
    cfg = Config("https://x.test", KEY48, "HZ_")
    assert KEY48 not in repr(cfg)
    assert cfg.upload_key == KEY48
