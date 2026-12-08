import json
import logging
import socket
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from srhelper.outbox import Outbox
from srhelper.upload import send

KEY = "sekrit-key-123"


@pytest.fixture
def server():
    state = {"status": 200, "body": b"{}", "seen": []}

    class H(BaseHTTPRequestHandler):
        def do_PUT(self):
            n = int(self.headers.get("Content-Length", 0))
            state["seen"].append({
                "path": self.path, "method": "PUT",
                "auth": self.headers.get("Authorization"),
                "ctype": self.headers.get("Content-Type"),
                "body": self.rfile.read(n),
            })
            self.send_response(state["status"])
            self.send_header("Content-Length", str(len(state["body"])))
            self.end_headers()
            self.wfile.write(state["body"])

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    state["url"] = f"http://127.0.0.1:{srv.server_address[1]}"
    yield state
    srv.shutdown()
    srv.server_close()


def run(server, outbox, id="abc"):
    """What the recorder will do: send, then settle the outbox by result."""
    payload = {"v": 1, "s": "é"}
    outbox.add(id, payload)
    r = send(server["url"], KEY, id, payload)
    if r == "ok":
        outbox.sent(id)
    elif r == "rejected":
        outbox.rejected(id, "rejected")
    return r


def test_bearer_header_and_request_shape(server):
    assert send(server["url"], KEY, "abc", {"v": 1, "s": "é"}) == "ok"
    seen = server["seen"][0]
    assert seen["method"] == "PUT"
    assert seen["path"] == "/api/tracked-runs/abc"
    assert seen["auth"] == f"Bearer {KEY}"
    assert seen["ctype"] == "application/json"
    assert json.loads(seen["body"].decode("utf-8")) == {"v": 1, "s": "é"}


def test_ok_removes_from_outbox(server, tmp_path):
    ob = Outbox(tmp_path)
    assert run(server, ob) == "ok"
    assert ob.pending() == []


@pytest.mark.parametrize("code", [404, 405, 500, 503, 429])
def test_other_statuses_keep_it_pending(server, tmp_path, code):
    server["status"] = code
    ob = Outbox(tmp_path)
    assert run(server, ob) == "retry"
    assert ob.pending() == [("abc", {"v": 1, "s": "é"})]


@pytest.mark.parametrize("code", [400, 413])
def test_rejected_statuses_move_to_rejected(server, tmp_path, code):
    server["status"] = code
    ob = Outbox(tmp_path)
    assert run(server, ob) == "rejected"
    assert ob.pending() == []
    assert (tmp_path / "outbox" / "rejected" / "abc.json").exists()


def test_401_is_unauthorized_and_stays_pending(server, tmp_path):
    server["status"] = 401
    server["body"] = b'{"error":"Bad upload key"}'
    ob = Outbox(tmp_path)
    assert run(server, ob) == "unauthorized"       # formats 4: don't retry until the key changes
    assert ob.pending() == [("abc", {"v": 1, "s": "é"})]
    assert not (tmp_path / "outbox" / "rejected").exists()


def test_network_error_keeps_it_pending(tmp_path):
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()  # closed port
    ob = Outbox(tmp_path)
    ob.add("abc", {"v": 1})
    assert send(f"http://127.0.0.1:{port}", KEY, "abc", {"v": 1}) == "retry"
    assert ob.pending() == [("abc", {"v": 1})]


def test_logs_status_and_body_but_never_key(server, caplog):
    server["status"] = 400
    server["body"] = b"x" * 700
    with caplog.at_level(logging.DEBUG, logger="srhelper"):
        send(server["url"], KEY, "abc", {"v": 1})
    assert "400" in caplog.text
    assert "x" * 500 in caplog.text and "x" * 501 not in caplog.text
    assert KEY not in caplog.text
    assert "Authorization" not in caplog.text and "Bearer" not in caplog.text


def test_key_not_logged_on_network_error(caplog):
    with caplog.at_level(logging.DEBUG, logger="srhelper"):
        send("http://127.0.0.1:1", KEY, "abc", {"v": 1})
    assert KEY not in caplog.text


def test_schemeless_url_is_retry_not_raise(caplog):
    with caplog.at_level(logging.DEBUG, logger="srhelper"):
        assert send("skyrim-runner.vercel.app", KEY, "abc", {"v": 1}) == "retry"
    assert KEY not in caplog.text
    assert "config.ini" in caplog.text


@pytest.mark.parametrize("key", ["bad\nkey", "k\u00e9y\u4e2d"])
def test_bad_key_is_retry_not_raise(server, caplog, key):
    with caplog.at_level(logging.DEBUG, logger="srhelper"):
        assert send(server["url"], key, "abc", {"v": 1}) == "retry"
    assert key not in caplog.text
    assert server["seen"] == []


def test_malformed_status_line_is_retry():
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    port = srv.getsockname()[1]

    def serve():
        c, _ = srv.accept()
        c.recv(65536)
        c.sendall(b"GARBAGE\r\n\r\n")
        c.close()

    t = threading.Thread(target=serve, daemon=True)
    t.start()
    try:
        assert send(f"http://127.0.0.1:{port}", KEY, "abc", {"v": 1}) == "retry"
    finally:
        srv.close()
