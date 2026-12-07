# CONCERNS

Evidence: file inventory + line counts, `docs/codebase/.codebase-scan.txt` (churn/TODO), git log (91fc51e…20a2b25), `docs/roadmap.md`, `plans/`, live test runs 2026-10-11.

## Tech debt (verified)

1. **`python-engine/engine.py` ~1943-line monolith** (was 1508 at last doc — grown). Tested (79 pytest) and working; split deferred by design. Revisit only when a feature touches it anyway.
2. **High-churn trio** (90-day): `web/server.mjs` (21), `python-engine/engine.py` (17), `src/stores/downloadStore.ts` (15), plus `src/components/UrlInput.tsx`, `src/hooks/useEngineEvents.ts`, `web/services/engineManager.mjs` (14 each). Future defects likely here.
3. **No Docker/APM/versioned API** — deliberate (localhost single-user), not gaps. See INTEGRATIONS.
4. **`downloads/` + `logs/` + `web/data/` gitignored runtime state** present locally (25 opus/mp3/wav files, 6 log files) — bloats scan metrics (109k LOC scan is ~media files, not code). No action; do not commit.

## TODOs / FIXMEs in prod

~0. Scan TODO hits are all `graphify-out/` cache artefacts referencing a deleted `web/TODO.md`, not live code. No `TODO/FIXME/HACK` in `src/`, `web/`, `python-engine/` production sources at scan time.

## Open gaps (roadmap Planned — all LOW/LOW-MED, assessed)

- **N-11** server-persisted history lacks `thumbnail` (engine `result` carries only `thumbnail_ok`; needs protocol change). Do not add arbitrary thumbnail URLs.
- Ideas (not committed): transient-DNS auto-retry, README CI badge, build-time raster favicon export, UX polish.

## Verified completed (previously listed as open)

- **N-09** probe correlation/timeout contract: client-generated request id is registered before the REST call and `/api/probe` must echo it exactly — empty, explicit `null`, non-string, malformed, or mismatched ids are protocol errors with no command sent (the browser never adopts a different id; the server still generates a UUID when a legacy caller omits the id entirely). `useEngineEvents` rejects malformed metadata, keeps only probe formats whose `format_id` and `ext` are genuine string tokens (no `String()` coercion of numbers/objects), and rejects stale `probe_result`/`error` events; the browser watchdog starts only after the ack (75 s). The engine applies a cooperative 60 s absolute deadline from command acceptance, including executor queue wait, and reports a timeout for late success, falsey result, exception, and bot-check outcomes; `ipc_main` relabels all of those as `ProbeTimeout`, but latches the breaker from the original bot-check error before relabelling. WinUI keeps its 90 s request-correlated timeout. Covered by `downloadStore.test.ts`, `useEngineEvents.test.ts`, `routes.test.mjs`, `test_ipc.py`, and `test_engine.py`.
- **N-04** `restoreActiveJobs()` re-runs on the first `engine_ready` after mount (`src/hooks/useEngineEvents.ts`), closing the mount-time `requestJobs` race.
- **N-06** `verify_format` discovers ffprobe through `FFMPEG_PATH`; covered by `test_ffprobe_bin_falls_back_to_ffmpeg_path`.
- **N-07** client result guards reject late results for `completed`/`failed`/`cancelled` rows (`src/hooks/useEngineEvents.ts`).
- **N-08** `trim_start` without `trim_end` returns 400 (`web/tests/routes.test.mjs`).
- **N-10** smoke tests assert the CSP header and connect-src sources in CI (`scripts/smoke.mjs`).
- Native cancellation recovery: `activeJobsSnapshotAvailable` distinguishes a failed snapshot from a confirmed empty one; reliable snapshots resolve missed cancellation events to `Unknown`, and still-active cancelling jobs return to an actionable state.

## Security posture

Strong for threat model: localhost bind, Host 421 + origin 403 + WS `verifyClient`, YouTube-only URL allowlist (client/server parity-tested, incl. `music.` + `/live/`), 1 MB JSON cap, per-endpoint rate limits (probe 10/10s, download 5/10s, cancel 21/10s), strict CSP (bracketed-IPv6 sources removed per N-14; `'self'` covers loopback WS), path containment (realpath), thumbnail SSRF guard, length caps, history sanitization, pinned+audited deps. Residual: localhost-only assumption — any LAN exposure reopens Host/origin/CSP surface ([ASK USER] before building it).

## Performance

Fine at single-user scale: bounded pools (5+5), capped backlog (100), probe timeouts tight (15 s socket / 60 s engine deadline / 75 s UI watchdog), atomic JSON writes (100-record cap). No N+1 (no DB), no shared in-memory cache across instances (single process). No perf test harness — none needed at this scale.

## Fragile surfaces for next work

`engineManager.mjs` restart/backlog logic, `useEngineEvents.ts` guards, `downloadStore.ts` optimistic state, `validate.mjs` ⇄ `urlRegex.ts` parity pair (change both + fixtures), CSP string in `server.mjs` (smoke-asserted — keep assertion green).
