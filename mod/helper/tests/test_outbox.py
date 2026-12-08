import os

from srhelper.outbox import Outbox


def test_add_and_pending_oldest_first(tmp_path):
    ob = Outbox(tmp_path)
    ob.add("b", {"n": 2})
    ob.add("a", {"n": 1})
    os.utime(tmp_path / "outbox" / "b.json", (1000, 1000))
    os.utime(tmp_path / "outbox" / "a.json", (2000, 2000))
    assert ob.pending() == [("b", {"n": 2}), ("a", {"n": 1})]


def test_sent_deletes(tmp_path):
    ob = Outbox(tmp_path)
    ob.add("a", {"n": 1})
    ob.sent("a")
    assert ob.pending() == []
    assert not (tmp_path / "outbox" / "a.json").exists()


def test_rejected_moves_with_reason(tmp_path):
    ob = Outbox(tmp_path)
    ob.add("a", {"n": 1})
    ob.rejected("a", "HTTP 400")
    rej = tmp_path / "outbox" / "rejected"
    assert ob.pending() == []
    assert (rej / "a.json").exists()
    assert (rej / "a.reason.txt").read_text(encoding="utf-8").strip() == "HTTP 400"


def test_unparseable_file_moved_not_returned(tmp_path):
    ob = Outbox(tmp_path)
    ob.add("good", {"n": 1})
    (tmp_path / "outbox" / "bad.json").write_text("{oops", encoding="utf-8")
    assert ob.pending() == [("good", {"n": 1})]
    rej = tmp_path / "outbox" / "rejected"
    assert (rej / "bad.json").read_text(encoding="utf-8") == "{oops"
    assert "unreadable" in (rej / "bad.reason.txt").read_text(encoding="utf-8")


def test_no_temp_files_left(tmp_path):
    Outbox(tmp_path).add("a", {"n": 1})
    assert [p.name for p in (tmp_path / "outbox").iterdir()] == ["a.json"]


def test_unicode_roundtrip(tmp_path):
    ob = Outbox(tmp_path)
    ob.add("a", {"s": "é"})
    assert ob.pending() == [("a", {"s": "é"})]


def test_a_file_that_cannot_be_moved_aside_does_not_abort_the_listing(tmp_path, caplog):
    import logging

    ob = Outbox(tmp_path)
    (tmp_path / "outbox").mkdir()
    (tmp_path / "outbox" / "bad.json").write_text("{oops", encoding="utf-8")
    ob.add("a", {"n": 1})
    ob.add("b", {"n": 2})
    os.utime(tmp_path / "outbox" / "bad.json", (1000, 1000))     # oldest: listed first
    os.utime(tmp_path / "outbox" / "a.json", (2000, 2000))
    os.utime(tmp_path / "outbox" / "b.json", (3000, 3000))
    (tmp_path / "outbox" / "rejected").write_text("a file where the folder should be", encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="srhelper"):
        assert ob.pending() == [("a", {"n": 1}), ("b", {"n": 2})]
    assert "bad.json" in caplog.text
    assert (tmp_path / "outbox" / "bad.json").exists()          # left in place, not lost
