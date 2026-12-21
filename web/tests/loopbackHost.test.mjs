import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { startServer } from "../server.mjs";

// Regression coverage for the loopback-only listener: `startServer` used to
// bind whatever HOST the environment supplied, exposing an unauthenticated
// API to the whole network. It must now refuse anything but loopback.

const history = {
  init: async () => {},
  saveRecord: async () => {},
  loadHistory: async () => [],
  clear: async () => {},
};
const stubEngine = () => ({
  start() {},
  stop() {},
  isReady: () => false,
  getTools: () => null,
  getCookieState: () => null,
  getPendingCount: () => 0,
  requestJobs: async () => [],
});

test("startServer rejects a non-loopback HOST", async () => {
  await assert.rejects(
    startServer({
      port: 0,
      host: "0.0.0.0",
      history,
      createEngine: stubEngine,
      logStartup: false,
    }),
    /Refusing to listen on non-loopback HOST "0\.0\.0\.0"/,
  );
});

// Skip ::1 only when the OS reports that IPv6 loopback is unavailable.
const ipv6Available = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", (error) => {
    const unavailableCodes = ["EAFNOSUPPORT", "EADDRNOTAVAIL", "ENETUNREACH", "EPROTONOSUPPORT"];
    if (unavailableCodes.includes(error.code)) {
      resolve(false);
      return;
    }
    reject(error);
  });
  probe.listen(0, "::1", () => probe.close(() => resolve(true)));
});

for (const host of ["127.0.0.1", "localhost", "::1"]) {
  const skip = host === "::1" && !ipv6Available && "no IPv6 loopback";
  test(`startServer accepts the loopback HOST ${host}`, { skip }, async () => {
    let app;
    try {
      app = await startServer({
        port: 0,
        host,
        history,
        createEngine: stubEngine,
        logStartup: false,
      });
      assert.equal(app.server.listening, true);
    } finally {
      await app?.close();
    }
  });
}
