import assert from "node:assert";
import http from "node:http";
import express from "express";
import { cancelRouter, downloadRouter } from "../routes/download.mjs";

// Focused coverage for POST /api/download and POST /api/download/cancel:
// every 400 validation branch and the 503 path when sendCommand throws.
// (Valid-path and trim-window coverage lives in routes.test.mjs.)

function makeEngine({ throwOnSend = false } = {}) {
  const sent = [];
  return {
    sent,
    sendCommand(cmd) {
      if (throwOnSend) throw new Error("Engine backlog full, try again shortly");
      sent.push(cmd);
    },
  };
}

function makeApp(router) {
  const app = express();
  app.use(express.json());
  app.use(router);
  return app;
}

function request(app, method, path, body) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      const opts = {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: { "Content-Type": "application/json" },
      };
      const req = http.request(opts, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          server.close();
          let json = null;
          try {
            json = data ? JSON.parse(data) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, body: json });
        });
      });
      req.on("error", (err) => {
        server.close();
        reject(err);
      });
      if (body !== undefined) req.write(JSON.stringify(body));
      req.end();
    });
  });
}

const VALID = {
  url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  mode: "audio",
  format: "mp3",
  quality: "high",
};

async function expectRejected(router, body, label, pattern) {
  const engine = makeEngine();
  const app = makeApp(router(engine));
  const res = await request(app, "POST", "/", body);
  assert.strictEqual(res.status, 400, `${label} -> 400`);
  assert.ok(res.body?.error, `${label} must include an error message`);
  if (pattern) assert.match(res.body.error, pattern, `${label} error text`);
  assert.strictEqual(engine.sent.length, 0, `${label} must not send a command`);
  return res;
}

// ── 400 branches ─────────────────────────────────────────────────────────────

await expectRejected(downloadRouter, { ...VALID, url: "" }, "empty url", /url is required/);
await expectRejected(
  downloadRouter,
  { ...VALID, url: "https://vimeo.com/123" },
  "non-YouTube url",
  /Only YouTube URLs/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, id: "bad id!" },
  "invalid id charset",
  /Invalid id/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, id: "x".repeat(129) },
  "overlong id",
  /Invalid id/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, mode: "photo" },
  "invalid mode",
  /Invalid mode/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, mode: "video", format: "mp3" },
  "audio format in video mode",
  /Invalid format/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, format: "flac" },
  "unknown audio format",
  /Invalid format/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, quality: "ultra" },
  "invalid audio quality",
  /Invalid quality/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, mode: "video", format: "mp4", quality: "144p" },
  "invalid video quality",
  /Invalid quality/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, trim_start: "not-a-time" },
  "unparseable trim_start",
  /Invalid trim_start/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, trim_start: 0, trim_end: "bad" },
  "unparseable trim_end",
  /Invalid trim_end/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, trim_start: 30, trim_end: 10 },
  "inverted trim window",
  /trim_end must be greater than trim_start/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, trim_start: 10 },
  "lone trim_start",
  /trim_start and trim_end must be provided together/,
);
await expectRejected(
  downloadRouter,
  { ...VALID, trim_end: 10 },
  "lone trim_end",
  /trim_start and trim_end must be provided together/,
);

// Cancel: missing / overlong id -> 400
{
  const engine = makeEngine();
  const app = makeApp(cancelRouter(engine));
  const missing = await request(app, "POST", "/", {});
  assert.strictEqual(missing.status, 400, "cancel without id -> 400");
  assert.strictEqual(engine.sent.length, 0);

  const overlong = await request(app, "POST", "/", { id: "x".repeat(129) });
  assert.strictEqual(overlong.status, 400, "cancel with id > 128 chars -> 400");
  assert.strictEqual(engine.sent.length, 0);
}

// ── 503 path: sendCommand throws ─────────────────────────────────────────────

{
  const engine = makeEngine({ throwOnSend: true });
  const app = makeApp(downloadRouter(engine));
  const res = await request(app, "POST", "/", VALID);
  assert.strictEqual(res.status, 503, "download sendCommand failure -> 503");
  assert.match(res.body.error, /backlog full/, "error message is forwarded");
}

{
  const engine = makeEngine({ throwOnSend: true });
  const app = makeApp(cancelRouter(engine));
  const res = await request(app, "POST", "/", { id: "abc" });
  assert.strictEqual(res.status, 503, "cancel sendCommand failure -> 503");
  assert.match(res.body.error, /backlog full/, "error message is forwarded");
}

// ── Valid cancel still works ─────────────────────────────────────────────────

{
  const engine = makeEngine();
  const app = makeApp(cancelRouter(engine));
  const res = await request(app, "POST", "/", { id: "abc" });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(engine.sent, [{ cmd: "cancel", id: "abc" }]);
}

console.log("All downloadRoute tests passed.");
