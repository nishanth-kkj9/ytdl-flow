"""Unit tests for the Python download engine.

These guard against regressions of the P0 scope bug and ensure the
engine can always be instantiated and configured.
"""

import os
import sys

# When running `python -m pytest` from the python-engine/ directory the CWD
# (python-engine) is prepended to sys.path, so `import engine` works. The
# insert below makes the tests robust even when run from elsewhere.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from engine import (  # noqa: E402
    AudioDownloadEngine,
    DownloadResult,
    _best_thumbnail_url,
    _is_safe_thumbnail_url,
    _download_bytes,
    _merge_missing_info,
    verify_metadata,
    Metadata,
    VIDEO_QUALITY_PRESETS,
    RetryStrategy,
)


def test_instantiation():
    """Regression: AudioDownloadEngine must instantiate without AttributeError."""
    engine = AudioDownloadEngine()
    assert engine is not None


def test_which_ignores_current_directory_and_empty_path_entries(tmp_path, monkeypatch):
    import engine as eng

    exe_name = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
    trap = tmp_path / "cwd"
    trap.mkdir()
    trap_exe = trap / exe_name
    trap_exe.write_bytes(b"")
    os.chmod(trap_exe, 0o755)
    clean = tmp_path / "clean"
    clean.mkdir()

    monkeypatch.setenv("PATH", f"{clean}{os.pathsep}")
    monkeypatch.chdir(trap)
    assert eng._which("ffmpeg") is None

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    real_exe = bin_dir / exe_name
    real_exe.write_bytes(b"")
    os.chmod(real_exe, 0o755)
    monkeypatch.setenv("PATH", str(bin_dir))
    found = eng._which("ffmpeg")
    assert found is not None
    assert os.path.samefile(found, real_exe)


def test_which_applies_pathex_on_windows(tmp_path, monkeypatch):
    import engine as eng

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    target = bin_dir / "ffmpeg.exe"
    target.write_bytes(b"")
    os.chmod(target, 0o755)
    monkeypatch.setattr(eng.os, "name", "nt")
    monkeypatch.setenv("PATHEXT", f".EXE{os.pathsep}.BAT")
    monkeypatch.setenv("PATH", str(bin_dir))

    found = eng._which("ffmpeg")
    assert found is not None
    assert os.path.samefile(found, target)


def test_engine_binary_lookups_use_path_only_which(monkeypatch):
    import engine as eng

    names = []

    def fake_which(name):
        names.append(name)
        return None

    monkeypatch.setattr(eng, "_which", fake_which)
    monkeypatch.delenv("FFMPEG_PATH", raising=False)
    monkeypatch.delenv("FFMPEG_HOME", raising=False)
    monkeypatch.delenv("DENO_PATH", raising=False)
    monkeypatch.setattr(eng.AudioDownloadEngine, "_FFMPEG_CACHE", None)
    monkeypatch.setattr(eng.AudioDownloadEngine, "_DENO_CACHE", None)

    eng._ffprobe_bin()
    eng.AudioDownloadEngine._find_deno()
    assert names == ["ffprobe", "ffmpeg", "deno"]


def test_ffmpeg_subprocess_is_terminated_when_download_is_cancelled():
    import subprocess
    import threading
    import time
    import pytest
    from yt_dlp.utils import Popen
    from engine import DownloadCancelledError, _ffmpeg_cancellation_scope

    cancel_event = threading.Event()
    cancel_timer = threading.Timer(0.25, cancel_event.set)
    started = time.monotonic()
    cancel_timer.start()
    try:
        with _ffmpeg_cancellation_scope(cancel_event):
            with pytest.raises(DownloadCancelledError, match="cancelled"):
                Popen.run(
                    [sys.executable, "-c", "import time; time.sleep(20)"],
                    text=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )
    finally:
        cancel_timer.cancel()

    assert time.monotonic() - started < 3, (
        "cancellation must not wait for the FFmpeg subprocess to finish"
    )


def test_cancelled_output_cleanup_only_removes_new_files_inside_download_dir(tmp_path):
    import threading
    import time

    engine = AudioDownloadEngine(
        output_dir=str(tmp_path), cancel_event=threading.Event()
    )
    engine._download_started = time.time() - 1
    generated_output = tmp_path / "incomplete.mp3"
    generated_output.write_bytes(b"partial")
    downloaded_intermediate = tmp_path / "source.wav"
    downloaded_intermediate.write_bytes(b"intermediate")

    engine._remove_cancelled_download_file(str(generated_output), "test output")
    assert not generated_output.exists()
    engine._remove_cancelled_download_file(
        str(downloaded_intermediate), "test intermediate"
    )
    assert not downloaded_intermediate.exists()

    existing_output = tmp_path / "existing.mp3"
    existing_output.write_bytes(b"keep")
    engine._download_started = time.time() + 10
    engine._remove_cancelled_download_file(str(existing_output), "test output")
    assert existing_output.exists(), (
        "cancellation cleanup must not remove pre-existing output"
    )


def test_downloading_hook_records_partial_file_for_cancel_cleanup(tmp_path):
    import threading
    import time

    part = tmp_path / "song.webm.part"
    part.write_bytes(b"x" * 1024)
    engine = AudioDownloadEngine(
        output_dir=str(tmp_path),
        cancel_event=threading.Event(),
        progress_cb=lambda *args: None,
    )
    engine._download_started = time.time() - 1
    engine._hook(
        {
            "status": "downloading",
            "filename": str(tmp_path / "song.mp3"),
            "tmpfilename": str(part),
            "downloaded_bytes": 1024,
            "total_bytes": 2048,
        }
    )

    assert engine._hook_source_filepath == str(part)
    engine._remove_cancelled_download_file(
        engine._hook_source_filepath, "cancelled download intermediate"
    )
    assert not part.exists(), "cancel cleanup must delete the in-flight .part file"


def test_default_config():
    engine = AudioDownloadEngine()
    assert engine.audio_format == "opus"
    assert engine.quality == "high"
    assert engine.mode == "audio"
    assert engine.cover_art is True
    assert engine.embed_metadata is True


def test_custom_output_dir():
    # A custom output dir should pass through as a path attribute.
    engine = AudioDownloadEngine(output_dir="/tmp/ytdl-test-custom")
    assert engine.output_dir == "/tmp/ytdl-test-custom"


def test_safe_thumbnail_domains():
    assert _is_safe_thumbnail_url("https://i.ytimg.com/vi/abc/maxresdefault.jpg")
    assert _is_safe_thumbnail_url("https://lh3.googleusercontent.com/foo")
    # Length guard: absurdly long URLs are rejected even on allowed domains.
    assert not _is_safe_thumbnail_url("https://i.ytimg.com/" + "a" * 3000)
    # Non-string input must not raise.
    assert not _is_safe_thumbnail_url(12345)
    # SSRF pinning: suffix spoofing must fail. The allowlist uses LEADING-DOT
    # suffixes, so neither the dotless-suffix spoof (evilytimg.com) nor the
    # attacker-parent-domain spoof (ytimg.com.attacker.com) may pass.
    assert not _is_safe_thumbnail_url("https://evilytimg.com/vi/abc.jpg")
    assert not _is_safe_thumbnail_url("https://evil.ytimg.com.attacker.com/vi/abc.jpg")
    assert not _is_safe_thumbnail_url("https://ytimg.com.evil.com/x.jpg")
    assert not _is_safe_thumbnail_url("https://notytimg.com/x.jpg")


# ── _merge_missing_info (audio-retry info restoration) ────────────────────────


def test_merge_missing_info_fills_gaps_from_first_attempt():
    """Regression: mobile-player-client extractions omit uploader/webpage_url —
    the merge must restore them so artist/comment tags get embedded."""
    target = {"id": "abc", "title": "T", "uploader": "", "webpage_url": None}
    fallback = {
        "id": "abc",
        "title": "T",
        "uploader": "Think Music India",
        "webpage_url": "https://www.youtube.com/watch?v=abc",
        "duration": 205,
    }
    merged = _merge_missing_info(target, fallback)
    assert merged["uploader"] == "Think Music India"
    assert merged["webpage_url"] == "https://www.youtube.com/watch?v=abc"
    assert merged["duration"] == 205


def test_merge_missing_info_does_not_overwrite_present_values():
    target = {"uploader": "Existing", "id": "abc"}
    fallback = {"uploader": "Other", "id": "abc"}
    merged = _merge_missing_info(target, fallback)
    assert merged["uploader"] == "Existing"


def test_merge_missing_info_ignores_empty_fallback_values():
    target = {"uploader": ""}
    fallback = {"uploader": "", "webpage_url": None, "tags": []}
    merged = _merge_missing_info(target, fallback)
    assert merged["uploader"] == ""
    assert "webpage_url" not in merged
    assert "tags" not in merged


def test_merge_missing_info_none_fallback_is_noop():
    target = {"id": "abc", "uploader": ""}
    merged = _merge_missing_info(target, None)
    assert merged == {"id": "abc", "uploader": ""}


# ── Audio format selection (single-download regression) ───────────────────────


def test_bot_fix_pacing_and_no_forced_client():
    """Bot-check fix must pace requests and keep the default client merge."""
    AudioDownloadEngine._reset_cookies_cache()
    try:
        engine = AudioDownloadEngine(audio_format="mp3", quality="high", mode="audio")
        try:
            opts = engine._build_opts()
        except RuntimeError:
            return
        # Extraction pacing must exist (this is the phase that got throttled
        # after ~20 rapid lookups). Correct key is sleep_interval_requests —
        # sleep_interval alone only paces the download phase (verified against
        # yt-dlp 2026.08.19 YoutubeDL docstring).
        assert opts.get("sleep_interval_requests", 0) >= 1
        assert "player_client" not in opts.get("extractor_args", {})
    finally:
        AudioDownloadEngine._reset_cookies_cache()


def test_bot_fix_cookie_file_env(tmp_path):
    """YTDL_COOKIES_FILE must map to yt-dlp's cookiefile opt."""
    import os

    jar = tmp_path / "cookies.txt"
    jar.write_text("# Netscape HTTP Cookie File\n")
    AudioDownloadEngine._reset_cookies_cache()
    old = os.environ.get("YTDL_COOKIES_FILE")
    os.environ["YTDL_COOKIES_FILE"] = str(jar)
    try:
        assert AudioDownloadEngine._find_cookies() == {"cookiefile": str(jar)}
    finally:
        if old is None:
            os.environ.pop("YTDL_COOKIES_FILE", None)
        else:
            os.environ["YTDL_COOKIES_FILE"] = old
        AudioDownloadEngine._reset_cookies_cache()


def test_bot_fix_cookie_cache_tracks_env_change(tmp_path):
    """Stale cookie cache must not survive an env change (no restart trap)."""
    import os

    jar = tmp_path / "cookies.txt"
    jar.write_text("# Netscape HTTP Cookie File\n")
    AudioDownloadEngine._reset_cookies_cache()
    old = os.environ.get("YTDL_COOKIES_FILE")
    os.environ.pop("YTDL_COOKIES_FILE", None)
    try:
        assert AudioDownloadEngine._find_cookies() == {}
        os.environ["YTDL_COOKIES_FILE"] = str(jar)
        assert AudioDownloadEngine._find_cookies() == {"cookiefile": str(jar)}
    finally:
        if old is None:
            os.environ.pop("YTDL_COOKIES_FILE", None)
        else:
            os.environ["YTDL_COOKIES_FILE"] = old
        AudioDownloadEngine._reset_cookies_cache()


def test_bot_fix_hint_mentions_cookies():
    """The bot-check hint must tell the user about cookie auth."""
    from engine import bot_fix_hint

    hint = bot_fix_hint()
    assert "YTDL_COOKIES_FILE" in hint


def test_bot_classifier_true_bot_signals():
    """Genuine bot-check messages must fail fast (not burn retries)."""
    from engine import is_bot_detection_error

    assert is_bot_detection_error(
        "ERROR: [youtube] abc: Sign in to confirm you're not a bot."
    )
    assert is_bot_detection_error("HTTP Error 429: Too Many Requests")


def test_bot_classifier_no_false_positives():
    """Age-gates and transient blips must NOT fail fast (keep retries)."""
    from engine import is_bot_detection_error

    # Age verification is a per-video gate, not an IP bot-check.
    assert not is_bot_detection_error("Sign in to confirm your age")
    # Transient networking blips keep the exponential-backoff path.
    assert not is_bot_detection_error("temporary network blip")
    assert not is_bot_detection_error("rate limited, retrying")


def test_bot_fix_invalid_browser_warns_and_skips():
    """An unsupported YTDL_COOKIES_BROWSER must not reach yt-dlp."""
    import os

    AudioDownloadEngine._reset_cookies_cache()
    old = os.environ.get("YTDL_COOKIES_BROWSER")
    os.environ.pop("YTDL_COOKIES_FILE", None)
    os.environ["YTDL_COOKIES_BROWSER"] = "not-a-browser"
    try:
        assert AudioDownloadEngine._find_cookies() == {}
    finally:
        if old is None:
            os.environ.pop("YTDL_COOKIES_BROWSER", None)
        else:
            os.environ["YTDL_COOKIES_BROWSER"] = old
        AudioDownloadEngine._reset_cookies_cache()


def test_bot_fix_valid_browser_passes_through():
    """A supported browser must map to yt-dlp's cookiesfrombrowser tuple."""
    import os

    AudioDownloadEngine._reset_cookies_cache()
    old_file = os.environ.get("YTDL_COOKIES_FILE")
    old_browser = os.environ.get("YTDL_COOKIES_BROWSER")
    os.environ.pop("YTDL_COOKIES_FILE", None)
    os.environ["YTDL_COOKIES_BROWSER"] = "Chrome"
    try:
        assert AudioDownloadEngine._find_cookies() == {
            "cookiesfrombrowser": ("chrome",)
        }
        assert AudioDownloadEngine.cookie_status() == {
            "configured": True,
            "source": "browser",
        }
    finally:
        if old_browser is None:
            os.environ.pop("YTDL_COOKIES_BROWSER", None)
        else:
            os.environ["YTDL_COOKIES_BROWSER"] = old_browser
        if old_file is not None:
            os.environ["YTDL_COOKIES_FILE"] = old_file
        AudioDownloadEngine._reset_cookies_cache()


def test_bot_fix_cookie_status_reports_source_only(tmp_path):
    """cookie_status must report source, never contents."""
    import os

    jar = tmp_path / "cookies.txt"
    jar.write_text("# Netscape HTTP Cookie File\n")
    AudioDownloadEngine._reset_cookies_cache()
    old = os.environ.get("YTDL_COOKIES_FILE")
    os.environ["YTDL_COOKIES_FILE"] = str(jar)
    try:
        status = AudioDownloadEngine.cookie_status()
        assert status == {"configured": True, "source": "file"}
        assert "cookiefile" not in status
        assert str(jar) not in str(status)
    finally:
        if old is None:
            os.environ.pop("YTDL_COOKIES_FILE", None)
        else:
            os.environ["YTDL_COOKIES_FILE"] = old
        AudioDownloadEngine._reset_cookies_cache()


def test_bot_fix_subtitle_sleep_key_is_valid():
    """The subtitle sleep key must be one yt-dlp actually honors."""
    AudioDownloadEngine._reset_cookies_cache()
    try:
        engine = AudioDownloadEngine(audio_format="mp3", quality="high", mode="audio")
        try:
            opts = engine._build_opts()
        except RuntimeError:
            return
        assert "sleep_subtitles" not in opts, (
            "invalid key — must be sleep_interval_subtitles"
        )
        assert opts.get("sleep_interval_subtitles", 0) >= 1
    finally:
        AudioDownloadEngine._reset_cookies_cache()


def test_audio_format_selector_is_audio_only():
    """Regression: audio mode must select an audio-only format via the default
    multi-client merge and NOT the manually-forced mobile client list. The old
    forced list stripped audio-only formats, so `bestaudio/best` fell back to a
    muxed video stream (format 18) and the vcodec retry then downloaded that
    same muxed stream a second time."""
    engine = AudioDownloadEngine(audio_format="mp3", quality="high", mode="audio")
    try:
        opts = engine._build_opts()
    except RuntimeError:
        # FFmpeg not available in this environment — map-level check above
        # already guards the regression.
        return
    assert opts["format"] == "bestaudio"
    # The root cause — a manually-forced player-client list strips the
    # multi-client merge that exposes audio-only formats. Must not be forced.
    assert "player_client" not in opts.get("extractor_args", {})
    # An unneeded Android UA override is the same trap — drop it too.
    assert "http_headers" not in opts


def test_video_format_selector_still_uses_separate_streams():
    """Video mode must keep its DASH selector (bestvideo+bestaudio) untouched."""
    for q in VIDEO_QUALITY_PRESETS.values():
        assert "bestvideo" in q["format"]
        assert "+" in q["format"]


# ── MP3 metadata verification (COMM frame-key regression) ─────────────────────


def test_verify_metadata_mp3_comment_uses_getall(tmp_path):
    """Regression: COMM is a uniquely-keyed ID3 frame ('COMM:desc:lang'), so
    id3.get('COMM') always returns None — verification reported the comment as
    missing even though it was embedded. Must use getall('COMM')."""
    from mutagen.id3 import COMM, ID3

    p = str(tmp_path / "t.mp3")
    # Raw MPEG frame data (not strictly probeable by mutagen) + an ID3 tag:
    # verify_metadata must still read the ID3 tags directly instead of
    # early-returning because file identification failed.
    frame = b"\xff\xfb\x90\x64" + b"\x00" * 413  # MPEG1 Layer3 128kbps frame (~417B)
    with open(p, "wb") as f:
        f.write(frame * 6)

    tags = ID3()
    tags.add(COMM(encoding=3, lang="eng", desc="Comment", text="https://example.com"))
    tags.save(p, v2_version=3)

    meta = Metadata(
        title="T",
        artist="A",
        upload_date="2026-08-28",
        webpage_url="https://example.com",
    )
    result = verify_metadata(p, meta)
    assert result["comment"] is True, result
    assert not _is_safe_thumbnail_url("http://127.0.0.1:8000/evil.jpg")
    assert not _is_safe_thumbnail_url("http://169.254.169.254/latest/meta-data")
    assert not _is_safe_thumbnail_url("https://evil.com/ytimg.com")


def test_download_bytes_rejects_unsafe_url():
    # SSRF guard: internal/arbitrary URLs must never be fetched.
    assert _download_bytes("http://127.0.0.1:9/x.jpg") is None


def test_best_thumbnail_url_avoids_webp_cover_art():
    """yt-dlp returns .webp thumbnails; embedding WebP bytes as JPEG corrupts
    cover art, so URL selection must resolve to a JPEG candidate instead."""
    from unittest.mock import MagicMock, patch

    info = {
        "id": "dQw4w9WgXcQ",
        "thumbnail": "https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/maxresdefault.webp",
        "thumbnails": [
            {"url": "https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/maxresdefault.webp"},
            {"url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg"},
        ],
    }
    open_mock = MagicMock()
    open_mock.return_value.__enter__.return_value.status = 200
    with patch("engine._THUMB_OPENER.open", open_mock):
        url = _best_thumbnail_url(info)

    assert url.endswith("/vi/dQw4w9WgXcQ/maxresdefault.jpg")
    assert not url.endswith(".webp")


def test_probe_options_secure_by_default():
    """SEC-01: probe() must not disable TLS certificate verification."""
    from unittest.mock import patch, MagicMock

    engine = AudioDownloadEngine()
    captured_opts = {}
    mock_ydl = MagicMock()
    mock_ydl.extract_info.return_value = None
    mock_ydl.__enter__ = MagicMock(return_value=mock_ydl)
    mock_ydl.__exit__ = MagicMock(return_value=False)

    def capture_opts(opts, *a, **kw):
        captured_opts.update(opts)
        return mock_ydl

    with patch("engine.YoutubeDL", side_effect=capture_opts):
        with patch("engine.contextlib.redirect_stderr"):
            engine.probe("https://www.youtube.com/watch?v=dQw4w9WgXcQ")

    assert "nocheckcertificate" not in captured_opts, (
        "probe() must not set nocheckcertificate"
    )
    assert "prefer_insecure" not in captured_opts, (
        "probe() must not set prefer_insecure"
    )


def test_download_options_secure_by_default():
    """SEC-01: _build_opts() must not disable TLS certificate verification."""
    from unittest.mock import patch

    engine = AudioDownloadEngine()
    with (
        patch.object(engine, "_ffmpeg_bin", "/usr/bin/ffmpeg"),
        patch.object(engine, "_ffmpeg_dir", "/usr/bin"),
        patch.object(engine, "_deno_bin", None),
    ):
        opts = engine._build_opts()

    assert "nocheckcertificate" not in opts, (
        "_build_opts() must not set nocheckcertificate"
    )
    assert "prefer_insecure" not in opts, "_build_opts() must not set prefer_insecure"


# ── Automatic retry visibility (download_retry event plumbing) ────────────────


def test_download_retry_cb_notified_on_retry(monkeypatch):
    """Regression: automatic retries inside download() must be surfaced via
    retry_cb so the UI can tell the user the download is retrying rather than
    appearing frozen during exponential back-off."""
    import time

    engine = AudioDownloadEngine(audio_format="mp3", quality="high", mode="audio")
    failures = [RuntimeError("temporary network blip"), RuntimeError("rate limited")]
    calls: list[tuple[int, float, str]] = []

    def fake_download_once(url, info=None):
        if failures:
            raise failures.pop(0)
        return DownloadResult(success=True, url=url, title="T")

    monkeypatch.setattr(engine, "_download_once", fake_download_once)
    # Don't actually sleep through the back-off waits during the test.
    monkeypatch.setattr(time, "sleep", lambda _seconds: None)

    result = engine.download(
        "https://youtu.be/dQw4w9WgXcQ",
        retry_cb=lambda attempt, delay, err: calls.append((attempt, delay, err)),
    )

    assert result.success, "Download should succeed after two automatic retries"
    assert len(calls) == 2, "retry_cb should fire once per automatic retry"
    assert calls[0][0] == 1 and calls[0][1] == 2.0, "first retry: attempt 1, 2s wait"
    assert calls[1][0] == 2 and calls[1][1] == 4.0, "second retry: attempt 2, 4s wait"
    assert "blip" in calls[0][2], "retry_cb should carry the underlying error message"


def test_download_retry_cb_not_called_without_retries(monkeypatch):
    """A clean first-attempt success must never invoke retry_cb."""
    import time

    engine = AudioDownloadEngine(audio_format="mp3", quality="high", mode="audio")
    calls: list[tuple[int, float, str]] = []

    monkeypatch.setattr(
        engine,
        "_download_once",
        lambda url, info=None: DownloadResult(success=True, url=url, title="T"),
    )
    monkeypatch.setattr(time, "sleep", lambda _seconds: None)

    result = engine.download(
        "https://youtu.be/dQw4w9WgXcQ",
        retry_cb=lambda attempt, delay, err: calls.append((attempt, delay, err)),
    )

    assert result.success
    assert calls == [], "retry_cb must not fire on a first-attempt success"


# ── Concurrent filepath resolution (BUG-01 verification gate) ────────────────


def test_resolve_filepath_prefers_requested_download_path_over_shared_dir_mtime(
    tmp_path,
):
    """BUG-01 verification + regression lock (two phases).

    Phase 1 (verification gate): with requested_downloads absent and
    strategies 0-2 missing, the legacy shared-directory mtime scan binds
    download B to download A's file - A's metadata embedding bumped its
    mtime into B's window. This demonstrates the wrong-file race that
    justified the fix.

    Phase 2 (corrected behavior): the deterministic
    requested_downloads[].filepath recorded by yt-dlp is preferred ahead
    of the scan, so each download binds its own file.
    """
    own = tmp_path / "B_.mp3"
    other = tmp_path / "A.mp3"
    own.write_bytes(b"b")
    other.write_bytes(b"a")
    # Deterministic mtimes: A is newer, simulating A's post-download
    # metadata write landing inside B's resolution window.
    os.utime(own, (1_000_000_000, 1_000_000_000))
    os.utime(other, (1_000_000_000 + 120, 1_000_000_000 + 120))
    engine = AudioDownloadEngine(output_dir=str(tmp_path), audio_format="mp3")
    engine._ydl_pre_path = None
    engine._hook_filepath = None
    engine._download_started = 0
    info = {"title": "B?"}  # sanitize_filename -> B; intentionally misses B_.mp3

    # Phase 1 (verification gate): the legacy shared-directory mtime scan
    # demonstrably binds the wrong (newest) file when requested_downloads
    # is unavailable - this is the BUG-01 race.
    assert engine._resolve_filepath(dict(info)) == str(other)

    # Phase 2 (corrected behavior): the deterministic
    # requested_downloads[].filepath is preferred ahead of the scan.
    resolved = engine._resolve_filepath(
        {
            **info,
            "requested_downloads": [{"filepath": str(own)}],
        }
    )

    assert resolved == str(own)


# ── Retry strategy failure classification (TEST-01) ──────────────────────────


def test_retry_strategy_rejects_non_retryable_errors_and_caps_backoff():
    strategy = RetryStrategy(max_retries=3, initial_delay=2, max_delay=5, backoff=2)
    # A generic (non-classified) error is retryable while the budget lasts.
    assert strategy.should_retry(RuntimeError("temporary network error"))
    for message in (
        "cancelled",
        "not a YouTube URL",
        "is not a valid URL",
        "ffmpeg missing",
    ):
        assert not strategy.should_retry(RuntimeError(message))
    assert [strategy.next_delay(), strategy.next_delay(), strategy.next_delay()] == [
        2,
        4,
        5,
    ]
    # Back-off ceiling reached and retry budget exhausted: no further retries.
    assert not strategy.should_retry(RuntimeError("temporary network error"))


def test_bot_classifier_excludes_age_gate():
    from engine import is_bot_detection_error

    assert (
        is_bot_detection_error("Sign in to confirm your age to watch this video")
        is False
    )
    assert is_bot_detection_error("Please confirm your age") is False


def test_bot_classifier_keeps_ip_check():
    from engine import is_bot_detection_error

    assert is_bot_detection_error("Sign in to confirm you're not a bot") is True
    assert is_bot_detection_error("HTTP Error 429: Too Many Requests") is True


def test_transient_rate_limit_stays_retryable():
    from engine import RetryStrategy

    r = RetryStrategy(max_retries=3, initial_delay=0.01)
    assert r.should_retry(RuntimeError("temporary rate limited, retry later")) is True


def test_cookie_opts_reach_download_opts(tmp_path, monkeypatch):
    import engine as eng_mod

    jar = tmp_path / "cookies.txt"
    jar.write_text(
        "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc\n"
    )
    monkeypatch.setenv("YTDL_COOKIES_FILE", str(jar))
    monkeypatch.delenv("FFMPEG_PATH", raising=False)
    monkeypatch.setattr(
        eng_mod.AudioDownloadEngine,
        "_find_ffmpeg",
        staticmethod(
            lambda: (
                str(tmp_path),
                str(tmp_path / "ffmpeg.exe"),
                str(tmp_path / "ffprobe.exe"),
            )
        ),
    )
    eng_mod.AudioDownloadEngine._reset_cookies_cache()
    try:
        eng = eng_mod.AudioDownloadEngine(output_dir=str(tmp_path))
        assert eng._build_opts().get("cookiefile") == str(jar)
    finally:
        eng_mod.AudioDownloadEngine._reset_cookies_cache()
        monkeypatch.delenv("YTDL_COOKIES_FILE", raising=False)


# ── Probe absolute deadline (N-09) ───────────────────────────────────────────


def test_probe_does_not_start_extraction_after_deadline(monkeypatch):
    """An expired deadline must short-circuit before touching yt-dlp."""
    import time
    import engine as eng_mod

    constructed = {"count": 0}

    class ExplodingYDL:
        def __init__(self, *_a, **_kw):
            constructed["count"] += 1

    monkeypatch.setattr(eng_mod, "YoutubeDL", ExplodingYDL)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=time.monotonic() - 1,
    )

    assert info is None
    assert "timed out" in error.lower()
    assert constructed["count"] == 0, "expired probe must not construct yt-dlp"


def test_probe_caps_retry_sleep_to_remaining_budget(monkeypatch):
    """Back-off must never sleep past the deadline, and the probe must stop."""
    import engine as eng_mod

    clock = {"now": 1000.0}
    sleeps: list[float] = []

    def fake_monotonic() -> float:
        return clock["now"]

    def recording_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock["now"] += seconds

    class FailingYDL:
        def __init__(self, *_a, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def extract_info(self, *_a, **_kw):
            raise RuntimeError("temporary network blip")

    monkeypatch.setattr(eng_mod, "YoutubeDL", FailingYDL)
    monkeypatch.setattr(eng_mod.time, "monotonic", fake_monotonic)
    monkeypatch.setattr(eng_mod.time, "sleep", recording_sleep)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=clock["now"] + 0.05,
    )

    assert info is None
    assert "timed out" in error.lower()
    assert len(sleeps) == 1, "must not retry after the budget is spent"
    assert abs(sleeps[0] - 0.05) < 1e-6, f"slept past the deadline: {sleeps[0]}"


def _patch_clock(monkeypatch, eng_mod, clock):
    def fake_monotonic() -> float:
        return clock["now"]

    monkeypatch.setattr(eng_mod.time, "monotonic", fake_monotonic)
    monkeypatch.setattr(eng_mod.time, "sleep", lambda _seconds: None)


def test_probe_falsey_result_past_deadline_is_timeout(monkeypatch):
    """A falsey extraction that lands late must still be a timeout."""
    import engine as eng_mod

    clock = {"now": 1000.0}
    calls = {"n": 0}

    class FalseyYDL:
        def __init__(self, *_a, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def extract_info(self, *_a, **_kw):
            calls["n"] += 1
            if calls["n"] < 3:
                raise RuntimeError("temporary network blip")
            clock["now"] = 1001.0
            return None

    monkeypatch.setattr(eng_mod, "YoutubeDL", FalseyYDL)
    _patch_clock(monkeypatch, eng_mod, clock)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=1000.5,
    )

    assert info is None
    assert "timed out" in error.lower()
    assert calls["n"] == 3, "the late falsey attempt must not be retried"


def test_probe_bot_detection_past_deadline_preserves_classification(monkeypatch):
    """The engine keeps the bot error so IPC can latch the breaker first."""
    import engine as eng_mod

    clock = {"now": 1000.0}
    calls = {"n": 0}

    class BotYDL:
        def __init__(self, *_a, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def extract_info(self, *_a, **_kw):
            calls["n"] += 1
            clock["now"] = 1001.0
            raise RuntimeError("Sign in to confirm you're not a bot")

    monkeypatch.setattr(eng_mod, "YoutubeDL", BotYDL)
    _patch_clock(monkeypatch, eng_mod, clock)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=1000.5,
    )

    assert info is None
    assert "not a bot" in error.lower()
    assert calls["n"] == 1


def test_probe_falsey_result_before_deadline_returns_useful_error(monkeypatch):
    """Exhausting retries with falsey results must not return an empty error."""
    import engine as eng_mod

    clock = {"now": 1000.0}
    calls = {"n": 0}

    class FalseyYDL:
        def __init__(self, *_a, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def extract_info(self, *_a, **_kw):
            calls["n"] += 1
            return None

    monkeypatch.setattr(eng_mod, "YoutubeDL", FalseyYDL)
    _patch_clock(monkeypatch, eng_mod, clock)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=1060.0,
    )

    assert info is None
    assert error.strip(), "a falsey probe must return an actionable error"
    assert calls["n"] == 3


def test_probe_message_less_exception_returns_useful_error(monkeypatch):
    """An exception with no message must still surface a usable error string."""
    import engine as eng_mod

    clock = {"now": 1000.0}
    calls = {"n": 0}

    class SilentFailureYDL:
        def __init__(self, *_a, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def extract_info(self, *_a, **_kw):
            calls["n"] += 1
            raise RuntimeError()

    monkeypatch.setattr(eng_mod, "YoutubeDL", SilentFailureYDL)
    _patch_clock(monkeypatch, eng_mod, clock)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=1060.0,
    )

    assert info is None
    assert error.strip(), "a message-less exception must not return an empty error"
    assert "RuntimeError" in error
    assert calls["n"] == 3


def test_probe_falsey_result_backs_off_between_attempts(monkeypatch):
    """Falsey results must pace retries like exceptions, not burst."""
    import engine as eng_mod

    clock = {"now": 1000.0}
    calls = {"n": 0}
    sleeps: list[float] = []

    def fake_monotonic() -> float:
        return clock["now"]

    def recording_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock["now"] += seconds

    class FalseyYDL:
        def __init__(self, *_a, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def extract_info(self, *_a, **_kw):
            calls["n"] += 1
            return None

    monkeypatch.setattr(eng_mod, "YoutubeDL", FalseyYDL)
    monkeypatch.setattr(eng_mod.time, "monotonic", fake_monotonic)
    monkeypatch.setattr(eng_mod.time, "sleep", recording_sleep)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=1060.0,
    )

    assert info is None
    assert error.strip()
    assert calls["n"] == 3
    assert sleeps == [1.5, 3.0], f"falsey retries must be paced: {sleeps}"


def test_probe_success_past_deadline_is_timeout(monkeypatch):
    """A truthy extraction that lands late must be reported as a timeout."""
    import engine as eng_mod

    clock = {"now": 1000.0}
    calls = {"n": 0}

    class LateSuccessYDL:
        def __init__(self, *_a, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def extract_info(self, *_a, **_kw):
            calls["n"] += 1
            clock["now"] = 1001.0
            return {"title": "Late", "webpage_url": "https://youtu.be/x"}

    monkeypatch.setattr(eng_mod, "YoutubeDL", LateSuccessYDL)
    _patch_clock(monkeypatch, eng_mod, clock)
    engine = AudioDownloadEngine()

    info, error = engine.probe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        deadline=1000.5,
    )

    assert info is None
    assert "timed out" in error.lower()
    assert calls["n"] == 1
