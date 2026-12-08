"""Upload one run to the site. Never logs the key or Authorization header."""

import http.client
import json
import logging
import urllib.error
import urllib.request

log = logging.getLogger("srhelper")

TIMEOUT = 20
REJECT_CODES = (400, 413)
UNAUTHORIZED = 401


def send(url, key, id, payload) -> str:
    """Returns "ok", "retry", "rejected" (400/413: never retry) or "unauthorized" (401:
    retry only once the upload key changes)."""
    try:
        req = urllib.request.Request(
            f"{url}/api/tracked-runs/{id}",
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            method="PUT",
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            code = resp.status
            body = resp.read(500)
    except urllib.error.HTTPError as e:
        code = e.code
        try:
            body = e.read(500)
        except (OSError, http.client.HTTPException):
            body = b""
    except (urllib.error.URLError, OSError, http.client.HTTPException, ValueError) as e:
        # Never log e itself for ValueError: it can contain the url or header text.
        if isinstance(e, ValueError):
            log.warning("upload of %s failed (%s), check url and upload_key in config.ini",
                        id, type(e).__name__)
        else:
            log.warning("upload of %s failed, will retry: %s", id, type(e).__name__)
        return "retry"
    text = body.decode("utf-8", errors="replace")[:500]
    log.info("upload of %s: HTTP %s %s", id, code, text)
    if code == 200:
        return "ok"
    if code in REJECT_CODES:
        return "rejected"
    if code == UNAUTHORIZED:
        return "unauthorized"
    return "retry"
