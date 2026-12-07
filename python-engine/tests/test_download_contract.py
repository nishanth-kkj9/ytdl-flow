"""Golden download contract, Python side.

references/contracts/download-contract.v1.json is pinned by every layer. Here
the IPC writer functions must serialize to exactly the fixture's events — the
same messages the Node server relays and both clients consume. A field that is
dropped from a payload (the N-01 class of bug) fails this test.
"""

import io
import json
import os
import sys
import threading

# Make `import ipc_main` resolve the sibling engine module directory.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from engine import DownloadResult  # noqa: E402


def _fixture() -> dict:
    path = os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
        "references",
        "contracts",
        "download-contract.v1.json",
    )
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def _capture(write) -> dict:
    """Run a writer against a buffer and return the single NDJSON message."""
    import ipc_main

    buffer = io.StringIO()
    original = ipc_main._ORIGINAL_STDOUT
    ipc_main._ORIGINAL_STDOUT = buffer
    try:
        write()
    finally:
        ipc_main._ORIGINAL_STDOUT = original
    lines = [line for line in buffer.getvalue().splitlines() if line.strip()]
    assert len(lines) == 1, f"expected exactly one NDJSON message, got {len(lines)}"
    return json.loads(lines[0])


def test_result_event_matches_the_golden_contract():
    import ipc_main

    expected = _fixture()["events"]["result"]
    fields = {k: v for k, v in expected.items() if k not in ("type", "id")}
    result = DownloadResult(**fields)

    payload = _capture(lambda: ipc_main._write_result(expected["id"], result))
    assert payload == expected


def test_progress_and_error_events_match_the_golden_contract():
    import ipc_main

    events = _fixture()["events"]

    progress = events["progress"]
    payload = _capture(
        lambda: ipc_main._write_progress(
            progress["id"],
            progress["status"],
            progress["downloaded"],
            progress["total"],
            progress["speed"],
            progress["filename"],
        )
    )
    assert payload == progress

    error = events["error"]
    payload = _capture(
        lambda: ipc_main._write_error(error["id"], error["error_type"], error["error"])
    )
    assert payload == error


def test_cancelled_event_matches_the_golden_contract():
    import ipc_main

    expected = _fixture()["events"]["cancelled"]
    ipc_main._DOWNLOAD_JOBS[expected["id"]] = {"cancel_event": threading.Event()}
    try:
        payload = _capture(
            lambda: ipc_main._cancel({"cmd": "cancel", "id": expected["id"]})
        )
    finally:
        ipc_main._DOWNLOAD_JOBS.pop(expected["id"], None)
    assert payload == expected


def test_golden_history_record_is_derived_from_result_event():
    """The fixture's event and history halves must stay mutually consistent."""
    fixture = _fixture()
    event = fixture["events"]["result"]
    record = fixture["history_record"]

    assert record["id"] == event["id"]
    assert record["url"] == event["url"]
    assert record["title"] == event["title"]
    assert record["fmt"] == event["fmt"]
    assert record["filepath"] == event["filepath"]
    assert record["size"] == str(event["file_size"])
    assert record["duration"] == str(event["duration"])
    assert record["type"] == (
        "video" if event["fmt"] in ("mp4", "webm", "mkv") else "audio"
    )
    assert record["status"] == "completed"
