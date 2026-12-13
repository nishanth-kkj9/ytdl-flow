"""Regression tests for the second audit pass: filename bytes, queued cancel,
stale staging sweep, honest trim failure."""

import os
import sys
import time
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import engine as eng  # noqa: E402
import ipc_main  # noqa: E402
import yt_dlp  # noqa: E402


def test_long_non_ascii_title_fits_the_255_byte_filename_limit(tmp_path):
    opts = eng.AudioDownloadEngine(output_dir=str(tmp_path))._build_opts()
    info = {"id": "x", "title": "नमस्ते दुनिया " * 20, "ext": "mp3", "extractor": "youtube", "epoch": 0}
    name = os.path.basename(yt_dlp.YoutubeDL({"quiet": True, "outtmpl": opts["outtmpl"]}).prepare_filename(info))
    assert len(name.encode("utf-8")) <= 200
    (tmp_path / name).write_bytes(b"x")  # must be creatable on this filesystem


def test_job_cancelled_while_queued_never_starts_an_engine():
    import threading

    cancel = threading.Event()
    cancel.set()
    ipc_main._DOWNLOAD_JOBS["q1"] = {"cancel_event": cancel, "status": "queued"}
    # (a raising side_effect would be swallowed by _run_download's except, so
    # assert on the mock instead)
    with patch.object(ipc_main, "AudioDownloadEngine") as engine_cls:
        ipc_main._run_download("q1", "https://youtu.be/abc", "mp3", "best", "/tmp", "audio", cancel)
    assert engine_cls.called is False
    assert "q1" not in ipc_main._DOWNLOAD_JOBS


def test_sweep_removes_only_old_job_staging_dirs(tmp_path):
    old, fresh, other = tmp_path / ".job-old", tmp_path / ".job-fresh", tmp_path / "Album"
    for d in (old, fresh, other):
        d.mkdir()
        (d / "f.part").write_bytes(b"x")
    long_ago = time.time() - 3 * 24 * 3600
    os.utime(old, (long_ago, long_ago))
    os.utime(other, (long_ago, long_ago))
    assert ipc_main._sweep_stale_staging(str(tmp_path)) == 1
    assert not old.exists() and fresh.exists() and other.exists()


def test_sweep_survives_a_missing_downloads_dir(tmp_path):
    assert ipc_main._sweep_stale_staging(str(tmp_path / "nope")) == 0


def test_trim_reports_failure_instead_of_pretending(tmp_path):
    f = tmp_path / "a.mp3"
    f.write_bytes(b"not audio")
    e = eng.AudioDownloadEngine(output_dir=str(tmp_path), trim_start=1.0, trim_end=2.0)
    e._ffmpeg_bin = str(tmp_path / "no-such-ffmpeg")
    assert e._trim(str(f)) is False
    assert f.read_bytes() == b"not audio"
