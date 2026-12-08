import logging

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
