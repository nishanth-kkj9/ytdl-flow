import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { WebSocket } from "ws";
import { startServer } from "../server.mjs";

const TOKEN = "t0ken-for-tests-1234567890";
const stubEngine = () => ({
  start() {},
  stop() {},
  isReady: () => false,
  getTools: () => null,
  getCookieState: () => null,
  getPendingCount: () => 0,
  requestJobs: async () => [],
});
const history = {
  init: async () => {},
  saveRecord: async () => {},
  loadHistory: async () => [],
  clear: async () => {},
};

function get(address, path, headers = {}) {
  const url = new URL(address);
  return new Promise((resolve, reject) => {
    http
      .get({ host: url.hostname, port: url.port, path, headers }, (res) => {
        res.resume();
        res.on("end", () => resolve(res));
      })
      .on("error", reject);
  });
}

test("owner gate blocks visitors, accepts key/cookie/bearer, gates WebSocket", async () => {
  const app = await startServer({
    port: 0,
    history,
    createEngine: stubEngine,
    logStartup: false,
    ownerToken: TOKEN,
  });
  try {
    assert.equal((await get(app.address, "/api/health")).statusCode, 401);
    assert.equal(
      (await get(app.address, "/api/health?key=wrong")).statusCode,
      401,
    );

    const login = await get(app.address, "/api/health?key=" + TOKEN);
    assert.equal(login.statusCode, 303);
    assert.equal(login.headers.location, "/api/health");
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    assert.match(login.headers["set-cookie"][0], /HttpOnly/);
    assert.match(login.headers["set-cookie"][0], /SameSite=Strict/);
    assert.doesNotMatch(login.headers["set-cookie"][0], /\bSecure\b/);

    const secureLogin = await get(app.address, "/api/health?key=" + TOKEN, {
      "X-Forwarded-Proto": "https",
    });
    assert.equal(secureLogin.statusCode, 303);
    assert.match(secureLogin.headers["set-cookie"][0], /;\s*Secure\b/);

    assert.equal(
      (await get(app.address, "/api/health", { Cookie: cookie })).statusCode,
      200,
    );
    assert.equal(
      (
        await get(app.address, "/api/health", {
          Authorization: "Bearer " + TOKEN,
        })
      ).statusCode,
      200,
    );

    const wsUrl = app.address.replace(/^http/, "ws") + "/ws";
    const denied = await new Promise((resolve) => {
      const s = new WebSocket(wsUrl);
      s.once("unexpected-response", (_req, res) => resolve(res.statusCode));
      s.once("open", () => resolve("open"));
      s.once("error", () => {});
    });
    assert.equal(denied, 401);
    const allowed = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
    await new Promise((resolve, reject) => {
      allowed.once("open", resolve);
      allowed.once("error", reject);
    });
    allowed.close();
  } finally {
    await app.close();
  }
});

test("without a token the server stays open (desktop embed / dev)", async () => {
  const app = await startServer({
    port: 0,
    history,
    createEngine: stubEngine,
    logStartup: false,
    ownerToken: "",
  });
  try {
    assert.equal((await get(app.address, "/api/health")).statusCode, 200);
  } finally {
    await app.close();
  }
});
