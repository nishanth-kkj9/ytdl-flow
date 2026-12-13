# YTDL Flow — Project Structure

Three tiers: **React SPA** (`src/`) → **Node/Express + ws server** (`web/`, 127.0.0.1) → **Python yt-dlp engine** (`python-engine/`, NDJSON over stdio).
Desktop (public) embeds the server on loopback. The web app is owner-only (`WEB_OWNER_TOKEN`).

## Quick start
```bash
bash scripts/setup.sh                                          # Linux / macOS / WSL2
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1     # Windows 11
npm run dev:all
```
Tests: `npm test` · `cd web && npm test` · `cd python-engine && python -m pytest tests -v` · `dotnet test desktop/windows/YtdlFlow.Desktop.Tests` (Windows)

## Tree
```
ytdl-flow/
├── .github/  # CI, release (installer only), dependabot
│   ├── workflows/
│   │   ├── ci.yml
│   │   └── release.yml
│   └── dependabot.yml
├── desktop/  # Electron shell + backend runners
│   ├── windows/  # WinUI 3 / .NET 10 shell + tests
│   │   ├── YtdlFlow.Desktop/
│   │   │   ├── Models/
│   │   │   │   ├── BackendHealth.cs
│   │   │   │   ├── DownloadItem.cs
│   │   │   │   ├── DownloadQueue.cs
│   │   │   │   └── DownloadRequests.cs
│   │   │   ├── Properties/
│   │   │   │   └── AssemblyInfo.cs
│   │   │   ├── Services/
│   │   │   │   ├── BackendService.cs
│   │   │   │   ├── BackendSupervisor.cs
│   │   │   │   ├── DownloadFileService.cs
│   │   │   │   ├── EngineEventClient.cs
│   │   │   │   └── SettingsService.cs
│   │   │   ├── ViewModels/
│   │   │   │   └── MainViewModel.cs
│   │   │   ├── App.xaml
│   │   │   ├── App.xaml.cs
│   │   │   ├── MainWindow.xaml
│   │   │   ├── MainWindow.xaml.cs
│   │   │   ├── YtdlFlow.Desktop.csproj
│   │   │   └── app.manifest
│   │   └── YtdlFlow.Desktop.Tests/
│   │       ├── BackendSupervisorTests.cs
│   │       ├── ContractTests.cs
│   │       ├── DownloadWorkflowTests.cs
│   │       ├── EngineEventClientTests.cs
│   │       ├── SettingsServiceTests.cs
│   │       └── YtdlFlow.Desktop.Tests.csproj
│   ├── backend-runner-stdio.mjs
│   ├── backend-runner.mjs
│   ├── main.mjs
│   └── preload.cjs
├── docs/  # architecture, ADRs, roadmap
│   ├── codebase/
│   │   ├── ARCHITECTURE.md
│   │   ├── CONCERNS.md
│   │   ├── CONVENTIONS.md
│   │   ├── INTEGRATIONS.md
│   │   ├── REVIEW.md
│   │   ├── STACK.md
│   │   ├── STRUCTURE.md
│   │   └── TESTING.md
│   ├── architecture.md
│   ├── branding.md
│   ├── decisions.md
│   ├── design-system.md
│   ├── product.md
│   └── roadmap.md
├── plans/  # archived plans
│   ├── 001-ci-run-frontend-tests.md
│   ├── 002-nondestructive-smoke-tests.md
│   ├── 003-frontend-url-regex-parity.md
│   ├── 004-release-archive-excludes-node-modules.md
│   ├── 005-add-eslint.md
│   ├── 006-ws-reconnect-reconciliation.md
│   ├── 007-modular-web-conversion.md
│   ├── 008-stability-bot-bypass-ratelimit.md
│   └── README.md
├── public/
│   └── branding/
│       ├── ytdl-flow-icon.ico
│       └── ytdl-flow-icon.svg
├── python-engine/  # yt-dlp + mutagen + FFmpeg engine (NDJSON over stdio)
│   ├── tests/
│   │   ├── test_download_contract.py
│   │   ├── test_engine.py
│   │   ├── test_ipc.py
│   │   ├── test_ipc_guard.py
│   │   ├── test_ipc_regressions.py
│   │   ├── test_logger_paths.py
│   │   ├── test_metadata.py
│   │   ├── test_round2_pins.py
│   │   ├── test_round3_pins.py
│   │   └── test_staging_regressions.py
│   ├── engine.py
│   ├── helpers.py
│   ├── ipc_main.py
│   ├── logger.py
│   ├── requirements-build.txt
│   ├── requirements-dev.txt
│   ├── requirements.lock
│   └── requirements.txt
├── references/  # branding + golden wire contract
│   ├── architecture/
│   │   └── README.md
│   ├── branding/
│   │   ├── README.md
│   │   └── ytdl-flow-logo.svg
│   ├── contracts/
│   │   └── download-contract.v1.json
│   ├── prompts/
│   │   └── README.md
│   └── ui/
│       └── README.md
├── scripts/  # dev-all, smoke, setup.sh, setup.ps1
│   ├── dev-all.mjs
│   ├── setup.ps1
│   ├── setup.sh
│   └── smoke.mjs
├── src/  # React 19 + TypeScript SPA
│   ├── api/
│   │   ├── transport.test.ts
│   │   └── transport.ts
│   ├── components/
│   │   ├── ConfirmDialog.tsx
│   │   ├── DrawerPanel.test.tsx
│   │   ├── DrawerPanel.tsx
│   │   ├── EmptyState.tsx
│   │   ├── ErrorBoundary.tsx
│   │   ├── FormatQualitySelects.tsx
│   │   ├── Layout.tsx
│   │   ├── LogPanel.test.tsx
│   │   ├── LogPanel.tsx
│   │   ├── MetadataPanel.tsx
│   │   ├── ModeToggle.tsx
│   │   ├── ProbeCard.tsx
│   │   ├── SidebarItem.tsx
│   │   ├── ToastContainer.test.tsx
│   │   ├── ToastContainer.tsx
│   │   ├── UrlInput.tsx
│   │   ├── WaveformProgress.tsx
│   │   ├── bugfix.test.tsx
│   │   └── coreComponents.test.tsx
│   ├── hooks/
│   │   ├── useEngineEvents.test.ts
│   │   └── useEngineEvents.ts
│   ├── lib/
│   │   ├── urlRegex.test.ts
│   │   ├── urlRegex.ts
│   │   ├── utils.test.ts
│   │   └── utils.ts
│   ├── stores/
│   │   ├── downloadStore.test.ts
│   │   └── downloadStore.ts
│   ├── test/
│   │   └── setup.ts
│   ├── App.test.tsx
│   ├── App.tsx
│   ├── desktop.d.ts
│   ├── downloadContract.test.ts
│   ├── main.tsx
│   ├── styles.css
│   └── types.ts
├── web/  # Node/Express 5 + ws server (127.0.0.1)
│   ├── lib/
│   │   ├── eventBus.mjs
│   │   ├── validate.d.mts
│   │   └── validate.mjs
│   ├── middleware/
│   │   ├── ownerGate.mjs  # owner-only token gate (HTTP + WS)
│   │   ├── requestLog.mjs
│   │   ├── security.mjs
│   │   └── static.mjs
│   ├── routes/
│   │   ├── download.mjs
│   │   ├── history.mjs
│   │   ├── probe.mjs
│   │   ├── restart.mjs
│   │   └── status.mjs
│   ├── services/
│   │   ├── engineManager.mjs
│   │   ├── historyPersistence.mjs
│   │   └── historyService.mjs
│   ├── tests/
│   │   ├── cancelRateLimit.test.mjs
│   │   ├── config.test.mjs
│   │   ├── contract.test.mjs
│   │   ├── engineManager.test.mjs
│   │   ├── historyRoutes.test.mjs
│   │   ├── historyService.test.mjs
│   │   ├── loopbackHost.test.mjs
│   │   ├── ownerGate.test.mjs
│   │   ├── p0Regressions.test.mjs
│   │   ├── rateLimit.test.mjs
│   │   ├── requestLog.test.mjs
│   │   ├── routes.test.mjs
│   │   ├── security.test.mjs
│   │   ├── serverHistory.test.mjs
│   │   ├── serverLifecycle.test.mjs
│   │   ├── static.test.mjs
│   │   ├── status.test.mjs
│   │   ├── validate.test.mjs
│   │   └── ws-origin.test.mjs
│   ├── config.mjs
│   ├── package-lock.json
│   ├── package.json
│   └── server.mjs
├── .env.example
├── .gitignore
├── AGENTS.md
├── CONTRIBUTING.md
├── LICENSE
├── README.md
├── eslint.config.js
├── index.html
├── package-lock.json
├── package.json
├── postcss.config.js
├── tsconfig.json
└── vite.config.ts
```
