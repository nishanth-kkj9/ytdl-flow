"""Regression tests for the IPC-side audit fixes (IMPROVEMENTS.md A4-A6).

Each test drives the real IPC functions with stdout captured, mirroring the
capture helpers in test_ipc.py. Covered here:
  • a cancelled download emits `download_started` + `cancelled` only
  • "Video unavailable" failures never latch the bot-check breaker
  • the probe payload is whitelisted (no cookies/http_headers, `channels` kept)
"""

import io
import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import ipc_main  # noqa: E402
import engine as eng  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_bot_breaker(monkeypatch, tmp_path):
    """Keep breaker state order-independent (real timestamps outrank fakes).

    Also points the downloads root at the test dir so `_resolve_output_dir`
    accepts the command's output_dir.
    """
    monkeypatch.setattr(ipc_main, "_BOT_BREAKER_FAILURES", 0)
    monkeypatch.setattr(ipc_main, "_BOT_BREAKER_OPEN_UNTIL", 0.0)
    monkeypatch.setattr(ipc_main, "_BOT_BREAKER_LAST_ERROR", "")
    monkeypatch.setenv("YTDL_DOWNLOADS_DIR", str(tmp_path))
    yield
    with ipc_main._LOCK:
        ipc_main._DOWNLOAD_JOBS.clear()


def _capture(messages: io.StringIO) -> list[dict]:
    return [
        json.loads(line) for line in messages.getvalue().splitlines() if line.strip()
    ]


def test_cancelled_download_emits_only_started_and_cancelled(tmp_path, monkeypatch):
    """A4: after `cancelled`, no extra `error` event may follow — the UI would
    flip the row from Cancelled to Failed.

    The cancel command is dispatched first (the worker is still blocked in
    `download()`), mirroring production where Node sends `cancel` while the
    download thread runs.
    """
    buf = io.StringIO()
    monkeypatch.setattr(ipc_main, "_ORIGINAL_STDOUT", buf)

    class CapturingExecutor:
        """Record the worker so the test can run it after the cancel lands."""

        def submit(self, fn, *args, **kwargs):
            self.worker = (fn, args, kwargs)

    executor = CapturingExecutor()
    monkeypatch.setattr(ipc_main, "_EXECUTOR", executor)

    class CancellingEngine:
        def __init__(self, **kwargs):
            self.cancel_event = kwargs["cancel_event"]

        def download(self, _url, retry_cb=None):
            # A real cancelled download returns failure once the event is set.
            assert self.cancel_event.is_set(), "cancel must reach the worker"
            return eng.DownloadResult(
                success=False,
                error="Download cancelled by user.",
                error_type="AudioDownloaderError",
            )

    monkeypatch.setattr(ipc_main, "AudioDownloadEngine", CancellingEngine)

    ipc_main._handle_command(
        {
            "cmd": "download",
            "id": "cancel-1",
            "url": "https://youtu.be/dQw4w9WgXcQ",
            "output_dir": str(tmp_path),
        }
    )
    ipc_main._handle_command({"cmd": "cancel", "id": "cancel-1"})
    fn, args, kwargs = executor.worker
    fn(*args, **kwargs)

    types = [m["type"] for m in _capture(buf)]
    assert types == ["download_started", "cancelled"], types


def test_unavailable_video_failures_do_not_latch_bot_breaker(tmp_path, monkeypatch):
    """A5: three dead-video failures are per-video, not an IP bot-check, so the
    breaker (threshold 3) must stay closed."""
    buf = io.StringIO()
    monkeypatch.setattr(ipc_main, "_ORIGINAL_STDOUT", buf)
    monkeypatch.setattr(ipc_main, "_EXECUTOR", _InlineExecutor())

    class UnavailableEngine:
        def __init__(self, **_kwargs):
            pass

        def download(self, _url, retry_cb=None):
            message = "ERROR: [youtube] x: Video unavailable"
            return eng.DownloadResult(
                success=False,
                error=message,
                error_type=eng.classify_error_type(message),
            )

    monkeypatch.setattr(ipc_main, "AudioDownloadEngine", UnavailableEngine)

    for i in range(3):
        ipc_main._handle_command(
            {
                "cmd": "download",
                "id": f"dead-{i}",
                "url": "https://youtu.be/dQw4w9WgXcQ",
                "output_dir": str(tmp_path),
            }
        )

    errors = [m for m in _capture(buf) if m["type"] == "error"]
    assert len(errors) == 3, errors
    assert all(m["error_type"] == "AudioDownloaderError" for m in errors), errors
    assert ipc_main._BOT_BREAKER_FAILURES == 0
    assert ipc_main._bot_breaker_status()["open"] is False


def test_probe_payload_is_whitelisted(monkeypatch):
    """A6: the probe reply must drop secrets (cookies/http_headers) and expose
    the renamed audio fields the UI reads."""
    raw_info = {
        "title": "T",
        "uploader": "U",
        "duration": 3,
        "thumbnail": "https://i.ytimg.com/vi/x/hqdefault.jpg",
        "webpage_url": "https://youtu.be/x",
        "description": "d",
        "cookies": "SID=secret; __Secure-x=y",
        "http_headers": {"Cookie": "SID=secret"},
        "formats": [
            {
                "format_id": "251",
                "ext": "webm",
                "acodec": "opus",
                "audio_channels": 2,
                "asr": 48000,
                "cookies": "leak",
            }
        ],
    }

    class InfoEngine:
        def probe(self, _url, deadline=None):
            return dict(raw_info), ""

    buf = io.StringIO()
    monkeypatch.setattr(ipc_main, "_ORIGINAL_STDOUT", buf)
    monkeypatch.setattr(ipc_main, "AudioDownloadEngine", InfoEngine)
    ipc_main._probe("https://youtu.be/x", "probe-1")

    msg = _capture(buf)[0]
    assert msg["type"] == "probe_result"
    info = msg["info"]
    assert "cookies" not in info
    assert "http_headers" not in info
    fmt = info["formats"][0]
    assert "cookies" not in fmt
    assert fmt["channels"] == 2
    assert fmt["audio_sample_rate"] == 48000
    assert "audio_channels" not in fmt
    assert "asr" not in fmt


class _InlineExecutor:
    """Run submitted work synchronously so assertions see the emitted events."""

    def submit(self, fn, *args, **kwargs):
        fn(*args, **kwargs)


def test_cancel_without_active_job_errors_once(monkeypatch):
    """Guard for the cancel path the A4 fix shadows: an unknown id still errors."""
    buf = io.StringIO()
    monkeypatch.setattr(ipc_main, "_ORIGINAL_STDOUT", buf)
    ipc_main._handle_command({"cmd": "cancel", "id": "missing"})

    messages = _capture(buf)
    assert [m["type"] for m in messages] == ["error"]
    assert messages[0]["error_type"] == "NotFound"
