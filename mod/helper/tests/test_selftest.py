"""The packaged exe's --selftest, run in-process. Exit code 0 is the proof."""
import pytest

from srhelper import app as app_mod
from srhelper import selftest


def test_selftest_passes_in_process():
    assert selftest.main() == 0


def test_flag_runs_before_mutex_or_folders():
    def boom():
        raise AssertionError("mutex touched")

    assert app_mod.main(["--selftest"], acquire_mutex=boom) == 0


def test_selftest_failure_returns_one(monkeypatch):
    monkeypatch.setattr(selftest, "run", lambda: (_ for _ in ()).throw(RuntimeError("x")))
    assert selftest.main() == 1
