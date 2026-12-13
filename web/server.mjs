import express from "express";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { config, allowedHostsFor } from "./config.mjs";
import { EventBus } from "./lib/eventBus.mjs";
import { EngineManager } from "./services/engineManager.mjs";
import { historyService } from "./services/historyService.mjs";
import { attachHistoryPersistence } from "./services/historyPersistence.mjs";
import { probeRouter } from "./routes/probe.mjs";
import { cancelRouter, downloadRouter } from "./routes/download.mjs";
import { historyRouter } from "./routes/history.mjs";
import { statusRouter } from "./routes/status.mjs";
import { restartRouter } from "./routes/restart.mjs";
import { staticMiddleware } from "./middleware/static.mjs";
import { rateLimit, originCheck, wsVerifyClient } from "./middleware/security.mjs";
import { requestLogger } from "./middleware/requestLog.mjs";
import { ownerGate, isOwner } from "./middleware/ownerGate.mjs";

export async function startServer({
  port = config.port,
  host = config.host,
  createEngine = (bus) => new EngineManager(bus),
  createRateLimiter = rateLimit,
  history = historyService,
  logStartup = true,
  ownerToken = process.env.WEB_OWNER_TOKEN || "",
} = {}) {
  // The API has no authentication and a Host header is trivial to forge, so
  // binding to anything but loopback would expose it to the whole network.
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
    throw new Error(`Refusing to listen on non-loopback HOST "${host}"`);
  }

  // ── Core services ───────────────────────────────────────────────────────
  await history.init();
  const bus = new EventBus();
  const engine = createEngine(bus);
  // F-01: history must survive the browser tab — persist successful results
  // server-side (client saves dedupe against this by id).
  const unsubscribeHistory = attachHistoryPersistence(bus, history);

  // ── Express app ─────────────────────────────────────────────────────────
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.disable("x-powered-by");
  // Compact per-request observability line for /api/* (static stays quiet).
  app.use(requestLogger());
  // Production security headers (no external dep needed for local app)
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    // P2-42: Content-Security-Policy for the served production build. The
    // built index.html loads exactly one external module script and no inline
    // scripts/handlers (verified), so script-src can stay strict. Style needs
    // 'unsafe-inline' because React renders style="" attributes (CSP blocks
    // inline style attributes without it); thumbnails come from i.ytimg.com
    // (https: + data:); the app speaks WebSocket to its own origin, which
    // 'self' does not cover cross-scheme — but only the loopback origins this
    // server is reachable on are allowed (F-16: a bare ws: let the SPA open
    // sockets to ANY WebSocket server; the app only ever talks to itself).
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' https: data:",
        "font-src 'self' data:",
        // F-16/R4: must cover every origin the server itself accepts —
        // allowedHostsFor() includes [::1], and the ws-origin check (tested)
        // admits IPv6 loopback, so the CSP has to admit it too or the browser
        // silently blocks a socket the backend considers legitimate.
        // N-14: bracketed IPv6 literals are NOT accepted in CSP host-sources.
        // Chrome reports "contains an invalid source: 'ws://[::1]:*'. It will
        // be ignored." and DROPS the entry on every page load — so the source
        // added for N-05 never did anything, and the port-less spelling
        // (`ws://[::1]`) is rejected just the same (verified live 2026-09-16).
        // Verified live in the same session: the app served from
        // http://[::1]:3212 still reaches "Engine ready" over its WebSocket
        // with only `'self'` covering it — same-origin ws/wss is matched by
        // 'self', so the IPv6 loopback case needs no source of its own.
        "connect-src 'self' ws://127.0.0.1:* ws://localhost:* wss://localhost:*",
        "media-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; ")
    );
    next();
  });

  // Reject requests with unexpected Host headers (DNS rebinding protection).
  // A local server must only be reachable via 127.0.0.1/localhost — an
  // attacker-controlled domain resolving to 127.0.0.1 must not pass.
  // NOTE: This allowlist is intentionally localhost-only. If `HOST` is
  // overridden to expose the server on a LAN, LAN clients' Host headers will
  // be rejected with 421 — the server is designed to be local-hosted.
  const allowedHosts = new Set(allowedHostsFor(port));
  app.use((req, res, next) => {
    const host = String(req.headers.host || "").toLowerCase();
    if (!allowedHosts.has(host)) {
      return res.status(421).json({ error: "Invalid Host header" });
    }
    next();
  });

  // Owner-only web mode: no token configured = open (desktop embed, dev).
  app.use(ownerGate(ownerToken));

  // API routes (modular — add feature routes here).
  // Mutating endpoints are rate-limited and origin-checked to prevent a local
  // process or compromised browser tab from flooding the engine, and to block
  // cross-site requests (defense-in-depth on top of the JSON-only body parsing).
  const limiters = [];
  try {
    limiters.push(createRateLimiter({ maxRequests: 10, windowMs: 10_000 }));
    limiters.push(createRateLimiter({ maxRequests: 21, windowMs: 10_000 }));
    limiters.push(createRateLimiter({ maxRequests: 5, windowMs: 10_000 }));
    limiters.push(createRateLimiter({ maxRequests: 5, windowMs: 10_000 }));
  } catch (error) {
    limiters.forEach((limiter) => limiter.destroy());
    throw error;
  }
  app.use("/api/probe", originCheck(), limiters[0], probeRouter(engine));
  app.use("/api/download/cancel", originCheck(), limiters[1], cancelRouter(engine));
  app.use("/api/download", originCheck(), limiters[2], downloadRouter(engine));
  app.use("/api/history", originCheck(), historyRouter(history));
  app.use("/api/status", statusRouter(engine));
  app.use("/api/engine/restart", originCheck(), limiters[3], restartRouter(engine));

  // Health check. Liveness ping for the Node process AND a peek at engine
  // readiness in one call — lets a monitor distinguish "server up but engine
  // crashed" from "everything healthy". `ok` reflects only the server itself
  // so a dead engine never looks like a dead server.
  app.get("/api/health", (_req, res) =>
    res.json({ ok: true, engineReady: engine.isReady() })
  );

  // Unknown /api routes must return JSON 404s, not fall through to the SPA
  // handler (which would answer 200 HTML for GET /api/typo and confuse
  // programmatic clients).
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // Static frontend + downloads.
  app.use(staticMiddleware(config));

  // ── HTTP + WebSocket server ─────────────────────────────────────────────
  const server = http.createServer(app);
  // Same loopback-origin policy as the REST originCheck() middleware: no-
  // Origin clients and loopback origins connect; foreign origins are
  // rejected at upgrade time (403) so other pages open in the browser
  // cannot eavesdrop on server broadcasts (paths, titles, engine logs).
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 * 1024, verifyClient: (info, done) =>
      wsVerifyClient(info, (ok, code, message) => {
        if (!ok) return done(ok, code, message);
        // The owner gate covers HTTP only, so the upgrade is checked here too.
        if (!isOwner(info.req, ownerToken)) return done(false, 401, "Unauthorized");
        done(true);
      }),
  });

  // Events a client must never miss: losing one leaves a row "downloading" forever.
  const TERMINAL_EVENTS = new Set(["result", "error", "cancelled", "engine_crashed", "fatal_error"]);

  function broadcast(message) {
    const data = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      // Backpressure guard: a throttled/backgrounded tab drains its socket
      // slowly, while 5 downloads stream progress events. Skip (don't buffer)
      // when the client's send buffer exceeds 1 MB — the client catches up via
      // the reconnect reconciliation instead of the server buffering forever.
      if (client.bufferedAmount > 1_000_000) {
        // A skipped progress tick is harmless, but a skipped TERMINAL event is
        // not — and a still-connected client never reconciles. Drop the slow
        // socket instead; the UI reconnects and reconciles from /api/status.
        if (TERMINAL_EVENTS.has(message.type)) client.terminate();
        continue;
      }
      client.send(data);
    }
  }

  // Relay all engine events to connected browsers.
  const eventTypes = [
    "engine_ready",
    "engine_log",
    "engine_crashed",
    "engine_error",
    "fatal_error",
    "probe_result",
    "download_started",
    "progress",
    "result",
    "cancelled",
    "error",
    "download_retry",
  ];
  const unsubs = eventTypes.map((type) =>
    bus.subscribe(type, (payload) => broadcast({ type, payload }))
  );

  const onConnection = (socket) => {
    // P0-1: the ws library emits 'error' on individual sockets for
    // receiver-level failures (oversized frame > maxPayload, invalid UTF-8,
    // protocol violations). With no 'error' listener Node raises an uncaught
    // exception → the global handler exits the whole server, killing every
    // active download. Any local process can open this socket (no-Origin
    // clients are allowed for curl support), so this MUST be tolerant.
    socket.on("error", () => socket.terminate());
    // Send current engine status on connect. The payload includes
    // `type: "engine_ready"` so the frontend's event router recognizes it
    // (the bus-relayed engine_ready carries the type inside its payload;
    // this synthetic message historically did not, which left the UI's
    // engine badge stuck on "starting" whenever the client connected after
    // the engine had already become ready).
    socket.send(
      JSON.stringify({
        type: "engine_ready",
        payload: {
          type: "engine_ready",
          ready: engine.isReady(),
          ...(engine.getTools() ?? {}),
        },
      })
    );
    // Track liveness so stale/half-open connections are cleaned up.
    socket.isAlive = true;
    socket.on("pong", () => {
      socket.isAlive = true;
    });
    // Note: The WebSocket is strictly for server → client event broadcasting.
    // Incoming commands are NOT accepted here — all mutating operations
    // (probe, download, cancel) go through the validated REST API routes.
    // This prevents Cross-Site WebSocket Hijacking (CSWSH) attacks where a
    // malicious website could otherwise drive arbitrary downloads or
    // arbitrary file writes via the Python engine.
  };
  wss.on("connection", onConnection);

  // ── WebSocket heartbeat ─────────────────────────────────────────────────────
  // Terminate clients that miss two consecutive heartbeats so half-open
  // connections don't accumulate. The timer is unref'd so it never blocks
  // process exit.
  const HEARTBEAT_INTERVAL_MS = 30_000;
  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (!client.isAlive) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ping();
      } catch {
        client.terminate();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  // ── Error handling middleware ───────────────────────────────────────────
  // Preserve the status code that upstream layers attached to the error
  // (e.g. 404 from a missing /downloads file, 400 from malformed JSON)
  // instead of blanket-500ing every failure. Only include the message in
  // the response when the error is explicitly marked safe to expose.
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = Number(err?.statusCode || err?.status) || 500;
    if (status >= 500) console.error("[server] Unhandled error:", err);
    res.status(status).json({
      error: status >= 500 || !err?.expose ? "Internal server error" : err.message,
    });
  });

  // ── Listen ──────────────────────────────────────────────────────────────
  let boundPort;
  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      server.once("error", onError);
      wss.once("error", onError);
      server.listen(port, host, () => {
        server.off("error", onError);
        wss.off("error", onError);
        boundPort = server.address().port;
        for (const allowedHost of allowedHostsFor(boundPort)) {
          allowedHosts.add(allowedHost);
        }
        resolve();
      });
    });
  } catch (error) {
    clearInterval(heartbeat);
    unsubs.forEach((unsubscribe) => unsubscribe());
    unsubscribeHistory();
    limiters.forEach((limiter) => limiter.destroy());
    server.removeListener("request", app);
    wss.off("connection", onConnection);
    wss.close();
    await engine.stop();
    throw error;
  }

  const address = `http://${host}:${boundPort}`;
  let closePromise;
  const close = () => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      clearInterval(heartbeat);
      unsubs.forEach((unsubscribe) => unsubscribe());
      unsubscribeHistory();
      limiters.forEach((limiter) => limiter.destroy());
      for (const client of wss.clients) {
        client.terminate();
      }
      wss.off("connection", onConnection);
      wss.close();

      const httpClosed = new Promise((resolve, reject) => {
        server.close((error) => {
          if (error && error.code !== "ERR_SERVER_NOT_RUNNING") {
            reject(error);
          } else {
            resolve();
          }
        });
        server.closeAllConnections?.();
      });
      const httpClosedAndReleased = httpClosed.finally(() => {
        server.removeListener("request", app);
      });
      await Promise.all([httpClosedAndReleased, engine.stop()]);
    })();
    return closePromise;
  };

  try {
    engine.start();
  } catch (error) {
    await close();
    throw error;
  }

  if (logStartup) {
    console.log(`\n🎬 YTDL Flow Web`);
    console.log(`   ➜  ${address}`);
    console.log(`   ➜  API health: ${address}/api/health`);
    console.log(`   ➜  WebSocket: ws://${host}:${boundPort}/ws\n`);
  }

  return { server, wss, engine, close, address };
}

async function main() {
  // The standalone web app is private to its owner: in production it must be
  // protected by a token. (The desktop app embeds the server and never runs main().)
  if (process.env.NODE_ENV === "production" && !process.env.WEB_OWNER_TOKEN) {
    throw new Error("WEB_OWNER_TOKEN is required when running the web app in production (owner-only).");
  }
  const application = await startServer();
  let shuttingDown = false;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("\nShutting down...");
    try {
      await application.close();
    } catch (error) {
      console.error("[server] Shutdown failed:", error);
      process.exitCode = 1;
      return;
    }
    process.exitCode = exitCode;
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
  process.on("unhandledRejection", (reason) => {
    console.error("[server] Unhandled rejection:", reason);
    void shutdown(1);
  });
  process.on("uncaughtException", (error) => {
    console.error("[server] Uncaught exception:", error);
    void shutdown(1);
  });
}

const isEntrypoint =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  main().catch((error) => {
    console.error("Failed to start server:", error);
    process.exitCode = 1;
  });
}
