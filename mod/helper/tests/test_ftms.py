import pytest

from srhelper.ftms import TreadmillReading, parse_treadmill_data


def b(s):
    return bytes.fromhex(s)


def test_full_capture():
    r = parse_treadmill_data(1.5, b("ee 04 50 00 64 00 0a 00 00 00 00 00 00 78 00 01 00 3c 00 01 41 00"))
    assert r == TreadmillReading(t=1.5, speed_kmh=0.8, incline_pct=0.0, distance_m=10,
                                 elapsed_s=65, kcal=1)


def test_no_distance_capture():
    r = parse_treadmill_data(2.0, b("48 04 50 00 00 00 01 00 01 42 00"))
    assert (r.speed_kmh, r.incline_pct, r.distance_m, r.elapsed_s) == (0.8, 0.0, None, 66)


def test_minimal_capture():
    r = parse_treadmill_data(2.0, b("48 00 50 00 00 00 00 00 00"))
    assert r.speed_kmh == 0.8 and r.elapsed_s is None


def test_more_data_has_no_speed():
    r = parse_treadmill_data(0.0, b("49 00 00 00 00 00 00"))
    assert r.speed_kmh is None and r.incline_pct == 0.0


def test_truncated_raises():
    with pytest.raises(ValueError):
        parse_treadmill_data(0.0, b("ee 04 50 00 64 00 0a 00 00 00 00"))
    with pytest.raises(ValueError):
        parse_treadmill_data(0.0, b("48"))


def test_negative_incline():
    r = parse_treadmill_data(0.0, b("08 00 50 00 9c ff 00 00"))
    assert r.incline_pct == -10.0


def test_incline_not_available():
    r = parse_treadmill_data(0.0, b("08 00 50 00 ff 7f 00 00"))
    assert r.incline_pct is None


def test_heart_rate_bytes_are_stepped_over_and_not_kept():
    # flags 0x0500: speed, heart rate (140 bpm), then elapsed time (65 s).
    r = parse_treadmill_data(0.0, b("00 05 50 00 8c 41 00"))
    assert (r.speed_kmh, r.elapsed_s) == (0.8, 65)
    assert not hasattr(r, "hr")


def test_energy_not_available():
    r = parse_treadmill_data(0.0, b("80 00 50 00 ff ff 00 00 00"))
    assert r.kcal is None
