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
