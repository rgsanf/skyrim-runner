import asyncio
import io

from srhelper.recorder import record_session


class FakeLink:
    def __init__(self, finds, sessions):
        self.finds = list(finds)
        self.sessions = list(sessions)

    async def find(self, prefix, timeout):
        await asyncio.sleep(0.01)
        return self.finds.pop(0) if self.finds else None

    async def run_raw(self, device, on_data, on_connected, on_disconnect):
        script = self.sessions.pop(0)
        try:
            if script == "error":
                raise OSError("boom")
            on_connected()
            for d in script:
                on_data(d)
                await asyncio.sleep(0.01)
            if script == "hang":
                await asyncio.sleep(10)
        finally:
            on_disconnect()


def run(link, seconds):
    out = []
    err = io.StringIO()
    found = asyncio.run(record_session(link, seconds, out.append, retry_delay=0.01, err=err))
    return found, out, err.getvalue()


def test_never_found():
    found, out, _ = run(FakeLink([], []), 0.15)
    assert found is False and out == []


def test_reconnects_after_drop_and_error():
    link = FakeLink(["d", "d", "d"], [[b"\x01"], "error", [b"\x02", b"\x03"]])
    found, out, err = run(link, 0.5)
    assert found is True
    kinds = [o.get("event") or o["hex"] for o in out]
    assert kinds == ["connected", "01", "disconnected",
                     "connected", "02", "03", "disconnected"]
    assert "link error" in err


def test_stops_at_deadline_mid_connection():
    found, out, _ = run(FakeLink(["d"], ["hang"]), 0.2)
    assert found is True and out[0]["event"] == "connected"
