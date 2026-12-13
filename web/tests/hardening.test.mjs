import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";

// config reads env at import time, so point it at a temp downloads dir first.
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "ytdl-dl-"));
fs.writeFileSync(path.join(downloads, "x.mp3"), "audio");
process.env.YTDL_DOWNLOADS_DIR = downloads;
const { startServer } = await import("../server.mjs");
const { ownerGate } = await import("../middleware/ownerGate.mjs");
const { redactUrl } = await import("../middleware/requestLog.mjs");

const history = { init: async () => {}, saveRecord: async () => {}, loadHistory: async () => [], clear: async () => {} };
const stubEngine = () => ({
  start() {}, stop() {}, isReady: () => false, getTools: () => null,
  getCookieState: () => null, getPendingCount: () => 0, requestJobs: async () => [], sendCommand() {},
});

function call(address, method, urlPath, body) {
  const url = new URL(address);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: url.hostname, port: url.port, path: urlPath, method, headers: body ? { "Content-Type": "application/json" } : {} },
      (res) => { res.resume(); res.on("end", () => resolve(res)); },
    );
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test("owner token must be long enough to resist guessing", () => {
  assert.throws(() => ownerGate("short"), /at least 16 characters/);
  assert.doesNotThrow(() => ownerGate("0123456789abcdef"));
  assert.doesNotThrow(() => ownerGate(""));
});

test("request log never prints the owner key", () => {
  assert.equal(redactUrl("/api/health?key=SECRET&x=1"), "/api/health?key=[redacted]&x=1");
  assert.equal(redactUrl("/api/health?a=1&token=SECRET"), "/api/health?a=1&token=[redacted]");
  assert.equal(redactUrl("/api/status"), "/api/status");
});

test("/downloads is same-origin only and cancel rejects oversized ids", async () => {
  const app = await startServer({ port: 0, history, createEngine: stubEngine, logStartup: false });
  try {
    const res = await call(app.address, "GET", "/downloads/x.mp3");
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cross-origin-resource-policy"], "same-origin");
    const tooLong = await call(app.address, "POST", "/api/download/cancel", { id: "a".repeat(129) });
    assert.equal(tooLong.statusCode, 400);
    const ok = await call(app.address, "POST", "/api/download/cancel", { id: "abc" });
    assert.equal(ok.statusCode, 200);
  } finally {
    await app.close();
  }
});

test("a slow client misses progress ticks but is dropped (to reconcile) on a terminal event", async () => {
  let bus;
  const app = await startServer({ port: 0, history, createEngine: (b) => ((bus = b), stubEngine()), logStartup: false });
  try {
    const socket = new WebSocket(app.address.replace(/^http/, "ws") + "/ws");
    await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    const [serverSide] = app.wss.clients;
    Object.defineProperty(serverSide, "bufferedAmount", { value: 2_000_000 });
    const closed = new Promise((resolve) => socket.once("close", resolve));
    bus.emit("progress", { id: "a", downloaded: 1 });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(socket.readyState, WebSocket.OPEN, "a progress tick alone must not drop the client");
    bus.emit("result", { id: "a", success: true });
    const outcome = await Promise.race([closed.then(() => "closed"), new Promise((r) => setTimeout(() => r("still-open"), 2000))]);
    assert.equal(outcome, "closed", "terminal event to a slow client must drop it so it reconciles");
  } finally {
    await app.close();
  }
});
