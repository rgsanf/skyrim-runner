import json

from srhelper.gamelog import (
    COMBAT, DEAD, LOADING, MOUNTED, ON_MAP_WS, PAUSED, SITTING,
    GameSession, Kill, Sample, SessionFollower, read_session, read_window,
)


def line(k, t, **kw):
    return json.dumps({"k": k, "t": t, **kw}) + "\n"


def s(t, x=0, y=0, f=0, ws=60, z=0):
    return line("s", t, ws=ws, x=x, y=y, z=z, f=f)


def test_constants():
    assert (PAUSED, LOADING, MOUNTED, SITTING, DEAD, COMBAT) == (1, 2, 4, 8, 16, 32)
    assert ON_MAP_WS == frozenset({60, 92445, 93108, 93553, 107119, 229087})


def test_reads_all_line_kinds(tmp_path):
    p = tmp_path / "20261207T000000Z.jsonl"
    p.write_text(
        line("start", 1000, v=1, plugin="0.1.0")
        + s(2000, x=5, y=-6, z=7, f=32)
        + line("hit", 2500)
        + line("kill", 3000)
        + line("load", 4000)
        + line("weird", 4500)
        + "not json\n"
        + '{"k":"s","t":5000}\n'
        + line("end", 6000),
        encoding="utf-8",
    )
    g = read_session(p)
    assert g.samples == [Sample(2.0, 60, 5, -6, 7, 32)]
    assert g.hits == [2.5] and g.kills == [Kill(3.0, None)] and g.loads == [4.0]
    assert g.ended is True


def test_kill_names(tmp_path):
    p = tmp_path / "20261207T000000Z.jsonl"
    odd = 'Bob "the\\Wolf"\nKing \U0001F43A'   # quotes, a backslash, a newline, an emoji
    p.write_text(
        line("kill", 1000, n="Wolf")
        + line("kill", 2000)                     # no name
        + line("kill", 3000, n=7)                # not a string
        + line("kill", 4000, n="")
        + line("kill", 5000, n="   ")
        + line("kill", 6000, n="x" * 65)          # too long for the site
        + line("kill", 7000, n="x" * 64)
        + line("kill", 8000, n=odd)
        + '{"k":"kill","t":9000,"n":"\\ud800"}\n',   # a lone surrogate can't be uploaded
        encoding="utf-8",
    )
    g = read_session(p)
    assert g.kills == [
        Kill(1.0, "Wolf"), Kill(2.0, None), Kill(3.0, None), Kill(4.0, None), Kill(5.0, None),
        Kill(6.0, None), Kill(7.0, "x" * 64), Kill(8.0, odd), Kill(9.0, None),
    ]


def test_skips_cut_off_last_line(tmp_path):
    p = tmp_path / "a.jsonl"
    p.write_bytes((s(1000) + s(2000)).encode() + b'{"k":"s","t":3000,"ws":6')
    g = read_session(p)
    assert [x.t for x in g.samples] == [1.0, 2.0]
    assert g.ended is False


def test_follower_newest_file_incremental(tmp_path):
    d = tmp_path
    assert SessionFollower(d).poll() == GameSession([], [], [], [], False)
    (d / "20261207T000000Z.jsonl").write_text(s(1000))
    (d / "notes.txt").write_text("zzz")
    f = SessionFollower(d)
    assert [x.t for x in f.poll().samples] == [1.0]
    new = d / "20261207T000000Z.jsonl"
    with open(new, "ab") as fh:
        fh.write(s(2000).encode() + s(3000).encode()[:20])
    assert [x.t for x in f.poll().samples] == [1.0, 2.0]
    with open(new, "ab") as fh:
        fh.write(s(3000).encode()[20:])
    assert [x.t for x in f.poll().samples] == [1.0, 2.0, 3.0]
    (d / "20261208T000000Z.jsonl").write_text(s(9000))
    assert [x.t for x in f.poll().samples] == [9.0]


def test_in_combat(tmp_path):
    (tmp_path / "20261207T000000Z.jsonl").write_text(
        s(1000) + s(2000, f=COMBAT) + s(3000, f=COMBAT) + s(4000)
    )
    f = SessionFollower(tmp_path)
    f.poll()
    assert not f.in_combat(1.5)
    assert f.in_combat(2.5)
    assert f.in_combat(3.9)
    assert not f.in_combat(4.5)
    assert not f.in_combat(0.5)
    (tmp_path / "20261207T000001Z.jsonl").write_text(s(10000, f=COMBAT))
    f.poll()
    assert f.in_combat(12.0)
    assert not f.in_combat(16.0)


def test_on_foot_moving_ignores_paused_and_mounted(tmp_path):
    (tmp_path / "20261207T000000Z.jsonl").write_text(
        s(1000, x=0)
        + s(2000, x=10)  # moving 1
        + s(3000, x=20, f=PAUSED)  # ignored
        + s(4000, x=30, f=MOUNTED)  # ignored
        + s(5000, x=30)  # same pos
        + s(9000, x=40, ws=0)  # moving, dt capped 2, interior ok
        + s(10000, x=50, f=SITTING)
        + s(11000, x=60, f=DEAD)
        + s(12000, x=70, f=LOADING)
    )
    f = SessionFollower(tmp_path)
    f.poll()
    assert f.on_foot_moving_s(0) == 3.0
    assert f.on_foot_moving_s(8.0) == 2.0


def test_read_window_merges_files(tmp_path):
    (tmp_path / "19700101T000000Z.jsonl").write_text(
        s(1000) + s(2000) + line("kill", 2500, n="Wolf") + s(3000)
    )
    (tmp_path / "19700101T000004Z.jsonl").write_text(
        s(4000) + line("hit", 4500) + line("load", 4600) + line("kill", 4700) + s(5000) + line("end", 6000)
    )
    (tmp_path / "x.txt").write_text("")
    g = read_window(tmp_path, 2.0, 4.8)
    assert [x.t for x in g.samples] == [2.0, 3.0, 4.0]
    assert g.kills == [Kill(2.5, "Wolf"), Kill(4.7, None)] and g.hits == [4.5] and g.loads == [4.6]
    assert g.ended is True
    g2 = read_window(tmp_path, 1.0, 3.0)
    assert [x.t for x in g2.samples] == [1.0, 2.0, 3.0]
    assert g2.ended is False


BAD_LINES = [
    '{"k":"s","t":1500,"ws":NaN,"x":1,"y":1,"z":1,"f":0}\n',
    '{"k":"s","t":1500,"ws":60,"x":Infinity,"y":1,"z":1,"f":0}\n',
    '{"k":"s","t":1500,"ws":60,"x":-Infinity,"y":1,"z":1,"f":0}\n',
    '{"k":"s","t":1500,"ws":60,"x":1e999,"y":1,"z":1,"f":0}\n',
    '{"k":"s","t":' + "9" * 400 + ',"ws":60,"x":1,"y":1,"z":1,"f":0}\n',
    '{"k":"kill","t":' + "9" * 400 + "}\n",
    '{"k":"s","t":"1500","ws":60,"x":1,"y":1,"z":1,"f":0}\n',
    '{"k":"s","t":1500,"x":1,"y":1,"z":1,"f":0}\n',
    "[" * 10000 + "]" * 10000 + "\n",
]


def _bad_file(path):
    path.write_text(s(1000) + "".join(BAD_LINES) + s(2000), encoding="utf-8")


def test_bad_lines_skipped_read_session(tmp_path):
    p = tmp_path / "20261207T000000Z.jsonl"
    _bad_file(p)
    g = read_session(p)
    assert [x.t for x in g.samples] == [1.0, 2.0]
    assert g.kills == []


def test_bad_lines_skipped_poll(tmp_path):
    _bad_file(tmp_path / "20261207T000000Z.jsonl")
    g = SessionFollower(tmp_path).poll()
    assert [x.t for x in g.samples] == [1.0, 2.0]


def test_bad_lines_skipped_read_window(tmp_path):
    _bad_file(tmp_path / "19700101T000000Z.jsonl")
    assert [x.t for x in read_window(tmp_path, 0, 10).samples] == [1.0, 2.0]


def test_read_window_skips_unreadable_file(tmp_path, monkeypatch):
    import srhelper.gamelog as gl

    (tmp_path / "19700101T000000Z.jsonl").write_text(s(1000))
    (tmp_path / "19700101T000001Z.jsonl").write_text(s(2000))
    real = gl.read_session

    def flaky(p):
        if p.name == "19700101T000000Z.jsonl":
            raise PermissionError("locked")
        return real(p)

    monkeypatch.setattr(gl, "read_session", flaky)
    assert [x.t for x in read_window(tmp_path, 0, 10).samples] == [2.0]


def test_missing_dir(tmp_path):
    d = tmp_path / "nope"
    assert SessionFollower(d).poll() == GameSession()
    assert read_window(d, 0, 10) == GameSession()


def test_read_window_does_not_parse_files_outside_the_window(tmp_path, monkeypatch):
    import os
    from datetime import datetime, timezone

    import srhelper.gamelog as gl

    def at(h, m=0):
        return datetime(2026, 12, 7, h, m, tzinfo=timezone.utc).timestamp()

    start, end = at(10), at(11)                                   # the run: 10:00 to 11:00 UTC
    files = {
        "20261207T080000Z.jsonl": (at(8, 1), at(9)),              # closed at 9:00, before start
        "20261207T093000Z.jsonl": (at(10, 30), at(10, 31)),       # crashed mid-run: overlaps
        "20261207T104000Z.jsonl": (at(10, 41), at(12)),           # relaunch: overlaps
        "20261207T113000Z.jsonl": (at(11, 31), at(12)),           # launched after the end
    }
    for name, (t, mtime) in files.items():
        p = tmp_path / name
        p.write_text(s(int(t * 1000)), encoding="utf-8")
        os.utime(p, (mtime, mtime))
    parsed = []
    real = gl.read_session

    def spy(p):
        parsed.append(p.name)
        return real(p)

    monkeypatch.setattr(gl, "read_session", spy)
    g = read_window(tmp_path, start, end)
    assert parsed == ["20261207T093000Z.jsonl", "20261207T104000Z.jsonl"]
    assert [x.t for x in g.samples] == [at(10, 30), at(10, 41)]


def test_the_end_line_time_is_kept(tmp_path):
    (tmp_path / "20261207T000000Z.jsonl").write_text(s(1000) + line("end", 6500), encoding="utf-8")
    assert read_session(tmp_path / "20261207T000000Z.jsonl").end_t == 6.5
    f = SessionFollower(tmp_path)
    g = f.poll()
    assert g.ended is True and g.end_t == 6.5
    (tmp_path / "20261207T010000Z.jsonl").write_text(s(9000), encoding="utf-8")   # relaunched
    g = f.poll()
    assert g.ended is False and g.end_t is None
