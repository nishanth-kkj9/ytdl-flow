# AGENTS.md — Instructions for Coding Agents (YTDL Flow)

This file is binding for any coding agent (human or AI) working in this repository.

---

## PRODUCT IDENTITY

- **Product:** YTDL Flow
- **Repository:** `ytdl-flow`
- **GitHub:** `nishanth-kkj9/ytdl-flow`
- **Meaning:** *YTDL* = YouTube Downloader. *Flow* = the controlled flow from media
  discovery through downloading, processing, verification, and status/history.

Historical note: this codebase was previously published as "YTDL Modern"
(`ytdl_modern`). Internal identifiers still using `ytdl_modern` are technical
names, not branding. Do not rename them unless a migration is explicitly requested.

---

## CORE RULE

Before making changes:

1. **Inspect** — read the actual code; never assume structure or behavior.
2. **Understand** the relevant architecture (see `docs/architecture.md` and
   `docs/codebase/`).
3. **Make the smallest correct change.**
4. **Verify** the result (build, lint, tests, type checks as applicable).
5. **Do not modify unrelated functionality.**

---

## WORKSPACE LAYOUT

Independent units with **no monorepo tooling or workspace scripts**
(deliberate). Each has its own dependency tree and test runner:

| Unit | Path | Stack | Install | Test |
|------|------|-------|---------|------|
| Frontend | `src/` | React 19 + TS + Vite 6 + Zustand + Tailwind v4 | `npm install` (root) | `npm test` |
| Backend | `web/` | Plain ESM `.mjs`, Express 5, `ws` | `cd web && npm install` | `cd web && npm test` |
| Engine | `python-engine/` | Python 3.9+, yt-dlp, mutagen, FFmpeg | `pip install -r python-engine/requirements.lock` (+ `requirements-dev.txt`) | `cd python-engine && python -m pytest tests -v` |
| Desktop | `desktop/windows/` | C# / WinUI 3 / .NET 10 | .NET 10 SDK | `dotnet test ...` |

- `npm install` at the root does **not** install `web/` or Python deps.
- CI and the desktop build use **Node 24** and **.NET 10**; `engines` allows
  Node 18+, but verify against 24 for parity.
- `src/api/transport.ts` is the only frontend fetch/WebSocket client.
  `src/lib/urlRegex.ts` must stay in parity with the server allowlist.
- Runtime data is user state, not source: `web/data/history.json`,
  `downloads/`, `logs/`. Never commit or delete these; release archives
  exclude `web/data` and `web/node_modules`.

---

## BRANDING RULE

The authoritative YTDL Flow logo is the supplied vector source:

```
references/branding/ytdl-flow-logo.svg
```

It is an **animated SVG** (violet app tile with a chrome play button, a
rose-gold music note, and the silver "YTDL FLOW" wordmark; honors
`prefers-reduced-motion`). The supplied original is the source of truth.

NEVER:

- redesign the logo
- recreate the logo as inline code or a hand-drawn lookalike
- replace it with a generic icon
- invent another logo
- change the logo geometry, proportions, or colors
- substitute an icon-library logo
- generate a replacement logo unless explicitly instructed

If a production asset is needed (e.g. the tile-only emblem for the favicon or
small UI slots), it must be a **separate derivative** placed under
`public/branding/` (currently `ytdl-flow-icon.svg`) — never a modification of
the original reference file. Derivatives must reuse the original's geometry,
gradients, and animations exactly. Create derivatives only when technically
necessary. See `docs/branding.md` for the full usage policy.

---

## REFERENCE RULE

When implementing UI or branding changes, inspect the relevant files under
`references/` and `docs/` **before** making design decisions.

Reference images are design/source-of-truth material. Do not treat them as
optional inspiration when the task explicitly refers to them.

---

## REFERENCE HIERARCHY

When sources conflict, follow the highest-priority source. **Do not silently
guess** — if the conflict is not resolvable, ask the user.

1. Explicit user instruction
2. This repository `AGENTS.md`
3. Approved project documentation (`docs/`, `plans/`)
4. Authoritative reference assets (`references/`)
5. Existing implementation (the code as it stands)
6. General conventions

---

## DOCUMENTATION RULE

- Keep documentation synchronized with **significant** architectural or product
  changes.
- Do not create unnecessary documentation for trivial changes.
- `docs/architecture.md`, `docs/product.md`, and `docs/decisions.md` must reflect
  reality; update them when the architecture or a decision changes.

---

## ENGINEERING RULES

Preserve:

- existing architecture (three-tier: React SPA → Node/Express → Python engine)
- API contracts (REST routes, WebSocket events, NDJSON engine protocol)
- backend behavior (Node server, security middleware, rate limits)
- Python engine behavior (yt-dlp/FFmpeg pipeline, verification, IPC)
- frontend behavior
- tests
- security controls (localhost binding, origin checks, URL allowlisting, CSP)

Do not perform unrelated cleanup. Do not introduce new frameworks or
configuration without an approved decision (record it in `docs/decisions.md`).

### Non-obvious gotchas

- **Python stdout is the NDJSON wire protocol.** Never `print()` to stdout in
  engine/IPC code; use `logger.py` (file) or stderr. A stray print corrupts IPC.
- **Backend has no linter.** ESLint covers `src/**` only. `web/**` is checked
  with `node --check` in CI and plain ESM conventions (2-space, explicit
  `.mjs` extensions, relative imports, no path aliases).
- **`npm run build` runs `tsc && vite build`.** Type errors fail the build;
  `npx tsc --noEmit` is the standalone check.
- **`npm run dev` starts only Vite on :5173.** Use `npm run dev:all` or start
  `web/server.mjs` separately; the Vite proxy honors `PORT` and forwards
  `/api`, `/downloads`, `/ws`.
- **Desktop scripts are Electron.** `desktop:dev` / `desktop:pack` /
  `desktop:dist` build the retained Electron path. The current shell is WinUI
  (run/build with `dotnet`); release CI still ships the Electron NSIS
  installer. Do not "fix" one path by deleting the other.
- **New environment variables go in `.env.example`.** Config is read when the
  server starts; engine-related settings (for example `PYTHON`,
  `FFMPEG_PATH`) require an engine restart to take effect.

### Windows desktop workflow

- Keep the WinUI shell native XAML and use the shared Node REST/WebSocket
  contracts; do not embed the React SPA or duplicate backend history storage.
- WinUI starts the shared backend through `desktop/backend-runner-stdio.mjs`
  on a **dynamic loopback port**. Never hardcode port 3000 in desktop code,
  and run `npm run build` first so the backend has a `dist/` to serve.
- Preserve `MainViewModel` as the owner of the supervised backend, single
  status monitor, and event-client lifecycle. Do not add a second polling loop.
- Queue transitions must remain terminal-safe. Treat cancel HTTP responses as
  acknowledgments only; wait for the backend event before showing Cancelled.
  Reconcile active-job snapshots conservatively and leave local state unchanged
  when a status request fails.
- Native file actions must canonicalize paths, keep them within the configured
  download directory, reject symlink/junction traversal, and use safe process
  APIs rather than shell command strings.
- Run the focused WinUI service suite with the `dotnet test` command in
  VERIFICATION; do not start the full app to test services.

---

## VERIFICATION

After meaningful changes, run the appropriate project gates. CI order is
**test → lint → type-check → build** (frontend), so don't invert it.

```bash
# Frontend (root)
npm test                      # Vitest, src/**/*.test.{ts,tsx}
npm run lint                  # ESLint, src/** only
npx tsc --noEmit              # no `typecheck` script exists
npm run build                 # tsc && vite build

# Backend (web/)
cd web && npm test            # node --test tests/*.test.mjs (all suites)

# Python engine
cd python-engine && python -m pytest tests -v   # needs requirements-dev.txt

# Windows desktop (Release)
dotnet test desktop/windows/YtdlFlow.Desktop.Tests/YtdlFlow.Desktop.Tests.csproj --configuration Release
```

- Single backend suite: `cd web && node --test tests/validate.test.mjs`.
- Single Python test: `cd python-engine && python -m pytest tests/test_engine.py -k <name> -v`.
- Smoke test (`npm run test:smoke`) needs a **running server plus a built
  `dist/`**. It skips destructive history clear unless `YTDL_SMOKE_ALLOW_CLEAR=1`
  or `YTDL_DATA_DIR` points at a scratch dir. Live YouTube probe/download is
  opt-in with `YTDL_INTEGRATION=1`.
- CI runs the WinUI suite with `-p:WindowsAppSdkAutoInitialize=false` (the
  Windows App Runtime initializer blocks on headless runners). Locally only add
  it if `dotnet test` hangs at bootstrap.

Fix problems **caused by your changes**. Pre-existing failures unrelated to your
change should be reported, not silently ignored.

---

## FUTURE TASK WORKFLOW

Match the workflow to the task size:

| Size | Workflow |
|------|----------|
| **TRIVIAL** | inspect → edit → verify |
| **NORMAL** | explore → diagnose → edit → verify |
| **COMPLEX** | explore → understand architecture → identify affected systems → plan → implement → test → review → verify |
| **LARGE** | analyze → create/update documentation → plan → implement incrementally → test each stage → final review → verify |

---

## GIT

- Do not create commits unless explicitly requested.
- Never change Git identity automatically.
- Follow the user's existing global Git identity policy.
