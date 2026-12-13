"""Regression tests for the data-loss / honesty audit patch (IMPROVEMENTS.md A1-A3).

Each test drives the real `AudioDownloadEngine.download()` with `_download_once`
faked, so the staging + no-clobber move runs for real. Where yt-dlp would write
its output is simulated through the mocked `AudioDownloadEngine` class that
`_download_with_retry` constructs. Mirrors the fixture style in
test_round3_pins.py (faked ffmpeg, patched embed/verify).
"""

import os
import sys
import time
from pathlib import Path
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import engine as eng  # noqa: E402
from engine import AudioDownloadEngine  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_download_class(monkeypatch):
    """Undo the real-class patch in _fake_ytdlp after each test.

    Held by the fixture (not the `monkeypatch`/`tmp_path` argument tuple) so
    teardown order undoes the patch BEFORE pytest removes the output dir — the
    class-level references below point at those files.
    """
    yield
    AudioDownloadEngine._download_once = _REAL_DOWNLOAD_ONCE
    AudioDownloadEngine._ffmpeg_dir = None
    AudioDownloadEngine._ffmpeg_bin = None
    AudioDownloadEngine._ffprobe_bin = None


_REAL_DOWNLOAD_ONCE = AudioDownloadEngine._download_once


def _fresh(path):
    """Create a file with an mtime AFTER any download start (no collision)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"fresh content")
    future = time.time() + 10
    os.utime(path, (future, future))
    return path


def _fake_engine(tmp_path, monkeypatch, *, mode="audio", audio_format="mp3"):
    engine = AudioDownloadEngine(
        output_dir=str(tmp_path),
        mode=mode,
        audio_format=audio_format,
        quality="best" if mode == "video" else "high",
    )
    # CI has no FFmpeg: fake a resolved binary so _build_opts() does not raise.
    # Everything that would run ffmpeg/mutagen is patched out of the way.
    monkeypatch.setattr(engine, "_ffmpeg_bin", "/fake/ffmpeg")
    monkeypatch.setattr(engine, "_ffmpeg_dir", "/fake")
    monkeypatch.setattr(eng, "embed_metadata", lambda *a, **k: (True, False))
    monkeypatch.setattr(eng, "verify_metadata", lambda *a, **k: {})
    monkeypatch.setattr(eng, "verify_format", lambda *a, **k: (True, audio_format, 320))
    return engine


def _fake_ytdlp(monkeypatch, write_output):
    """Make every attempt "download" whatever `write_output` creates.

    `_download_with_retry` calls `self._download_once` on the SAME instance, so
    that is the seam to fake. The attempt's `output_dir` is the private staging
    dir `download()` created — where a real yt-dlp would write. The real
    ffmpeg-required `_download_once` is restored by _reset_download_class.
    """
    monkeypatch.setattr(
        AudioDownloadEngine,
        "_download_once",
        lambda self, url, info=None: write_output(self, url),
    )


def _staged_result(attempt, url, name, title):
    staged = _fresh(Path(attempt.output_dir) / name)
    return eng.DownloadResult(
        success=True,
        url=url,
        title=title,
        filepath=str(staged),
        filename=name,
        fmt=eng.os.path.splitext(name)[1].lstrip("."),
    )


def test_two_videos_with_same_title_keep_both_files(tmp_path, monkeypatch):
    """A1/A2: a second, different video with the same title must not overwrite
    the first — it lands as "Title (2).mp3" next to the original."""
    engine = _fake_engine(tmp_path, monkeypatch)
    _fake_ytdlp(
        monkeypatch,
        lambda attempt, url: _staged_result(
            attempt, url, "Same Title.mp3", "Same Title"
        ),
    )

    first = engine.download("https://youtu.be/aaaaaaaaaaa")
    second = engine.download("https://youtu.be/bbbbbbbbbbb")

    assert first.success and second.success, (first.error, second.error)
    assert (tmp_path / "Same Title.mp3").exists(), "first file must survive"
    assert (tmp_path / "Same Title (2).mp3").exists(), "second file must not clobber"
    assert first.filename == "Same Title.mp3"
    assert second.filename == "Same Title (2).mp3"
    assert second.filepath == str(tmp_path / "Same Title (2).mp3")


def test_webm_then_mp3_of_same_video_keeps_both(tmp_path, monkeypatch):
    """A1: downloading the same video as webm then mp3 must leave BOTH files.
    The old engine reused the webm as the audio source and deleted it."""
    engine = _fake_engine(tmp_path, monkeypatch)
    produced = {"webm": "Clip.webm", "mp3": "Clip.mp3"}
    _fake_ytdlp(
        monkeypatch,
        lambda attempt, url: _staged_result(
            attempt, url, produced[attempt.audio_format], "Clip"
        ),
    )

    engine.audio_format = "webm"
    assert engine.download("https://youtu.be/ccccccccccc").success
    engine.audio_format = "mp3"
    assert engine.download("https://youtu.be/ccccccccccc").success

    assert (tmp_path / "Clip.webm").exists(), "the webm must not be consumed"
    assert (tmp_path / "Clip.mp3").exists()


def test_video_capped_below_requested_preset_does_not_claim_already_existed(
    tmp_path, monkeypatch
):
    """A3: a 360p-only video requested as "best" (1080p target) retries once.
    Because nothing was pre-existing, the result must NOT warn that the file
    "already existed" — that warning is reserved for a real yt-dlp skip."""
    from unittest.mock import patch

    engine = _fake_engine(tmp_path, monkeypatch, mode="video", audio_format="mp4")
    fresh = _fresh(tmp_path / "Capped.mp4")
    monkeypatch.setattr(engine, "_resolve_filepath", lambda info: str(fresh))

    capped = {
        "title": "Capped",
        "id": "cappedid123",
        "ext": "mp4",
        "height": 360,
        "duration": 1,
    }
    ydl = MagicMock()
    ydl.extract_info.return_value = dict(capped)
    ydl.__enter__ = MagicMock(return_value=ydl)
    ydl.__exit__ = MagicMock(return_value=False)

    with patch("engine.YoutubeDL", return_value=ydl):
        result = engine.download("https://youtu.be/cappedid123")

    assert result.success is True
    assert "already existed" not in (
        result.warnings or ""
    ), "a resolution-capped re-download is not a pre-existing-file skip"


@pytest.mark.parametrize(
    "message",
    [
        "ERROR: [youtube] x: Video unavailable",
        "ERROR: [youtube] x: Private video. Sign in if you've been granted access",
        "ERROR: [youtube] x: This video is members-only",
        "ERROR: [youtube] x: This video is age-restricted",
        "Sign in to confirm your age",
    ],
)
def test_dead_video_errors_are_not_bot_detection(message):
    """A5: unavailable/private/members-only/age-gated videos are per-video
    failures — they must never be classified as an IP bot-check."""
    assert eng.is_bot_detection_error(message) is False


@pytest.mark.parametrize(
    "message",
    [
        "Video unavailable",
        "Private video",
        "members-only",
        "age-restricted",
        "Sign in to confirm your age",
    ],
)
def test_dead_video_errors_are_non_retryable(message):
    """A5: those same failures are permanent — retrying wastes 2/4/8s."""
    strategy = eng.RetryStrategy(max_retries=3, initial_delay=2, max_delay=5, backoff=2)
    assert strategy.should_retry(RuntimeError(message)) is False
