import assert from "node:assert";
import { EventEmitter } from "node:events";
import { EngineManager } from "../services/engineManager.mjs";

function makeBus() {
  const bus = new EventEmitter();
  bus.emit = bus.emit.bind(bus);
  return bus;
}

function collect(bus, event) {
  const events = [];
  bus.on(event, (e) => events.push(e));
  return events;
}

// Test 1: queued commands get terminal error when restart budget exhausted
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);

  // Simulate: engine not ready (no stdin)
  mgr.child = {};
  mgr.stdin = null;
  mgr.ready = false;

  mgr.sendCommand({ cmd: "download", id: "req-1", url: "https://example.com" });
  mgr.sendCommand({ cmd: "probe", id: "req-2", url: "https://example.com" });

  assert.strictEqual(mgr.pendingCommands.length, 2, "Commands should be queued");

  const fatalErrors = collect(bus, "fatal_error");
  const errors = collect(bus, "error");

  mgr.restartAttempts = 3;
  mgr.maybeRestart();

  assert.strictEqual(fatalErrors.length, 1, "Should emit one fatal_error");
  assert.strictEqual(mgr.pendingCommands.length, 0, "Pending should be cleared");

  const req1Error = errors.find((e) => e.id === "req-1");
  const req2Error = errors.find((e) => e.id === "req-2");
  assert.ok(req1Error, "req-1 should get a terminal error event");
  assert.ok(req2Error, "req-2 should get a terminal error event");
  assert.strictEqual(req1Error.error_type, "EngineFatalError");
  assert.strictEqual(req2Error.error_type, "EngineFatalError");
}

// Test 2: sendCommand throws when already in fatalError state
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.fatalError = true;

  assert.throws(
    () => mgr.sendCommand({ cmd: "download", id: "req-3" }),
    /fatal error/,
    "sendCommand should throw in fatal state"
  );
}

// Test 3: no terminal errors emitted when pending is empty
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.restartAttempts = 3;
  const errors = collect(bus, "error");
  mgr.maybeRestart();
  assert.strictEqual(errors.length, 0, "No errors when pending is empty");
}

// Test 4: recover() resets the fatal flag and respawns the engine
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.fatalError = true;
  mgr.restartAttempts = 3;
  // Prevent an actual spawn during the unit test.
  let spawned = false;
  mgr.spawn = () => {
    spawned = true;
  };
  mgr.recover();
  assert.strictEqual(mgr.fatalError, false, "recover() should clear fatalError");
  assert.strictEqual(mgr.restartAttempts, 0, "recover() should reset restart attempts");
  assert.strictEqual(spawned, true, "recover() should respawn the engine");
  assert.doesNotThrow(
    () => mgr.sendCommand({ cmd: "probe", id: "req-4", url: "https://example.com" }),
    "sendCommand should work after recover()"
  );
}

// Test 5: pending queue is bounded (backlog cap)
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.child = {};
  mgr.stdin = null;
  mgr.ready = false;
  mgr.maxPendingCommands = 2;
  mgr.sendCommand({ cmd: "probe", id: "p-1" });
  mgr.sendCommand({ cmd: "probe", id: "p-2" });
  // Third queued command should throw because the backlog is full.
  assert.throws(
    () => mgr.sendCommand({ cmd: "probe", id: "p-3" }),
    /backlog full/,
    "Third queued command should be rejected when the cap is reached"
  );
  assert.strictEqual(mgr.pendingCommands.length, 2, "No more than the cap should be queued");
}

// Test 6: a spawn error routes into the same bounded-restart mechanism that a
// crash uses, so the engine is not left permanently "starting". Here we verify
// maybeRestart counts attempts (which the child.on("error") handler now calls).
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.restartAttempts = 0;
  mgr.stdin = null;
  mgr.ready = false;
  // Stub spawn so the 500ms retry timer cannot launch a real child process.
  mgr.spawn = () => {};
  const warnings = collect(bus, "engine_crashed");
  // Emulate what spawn()'s child.on("error") now does: mark down and restart.
  mgr.ready = false;
  mgr.maybeRestart();
  assert.strictEqual(mgr.restartAttempts, 1, "spawn/child error should trigger a restart attempt");
  assert.strictEqual(warnings.length, 0, "crashes not emitted by a spawn error path");
}

// Test 7: requestJobs resolves [] immediately when the engine is down
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.child = null;
  mgr.stdin = null;
  const jobs = await mgr.requestJobs(50);
  assert.deepStrictEqual(jobs, []);
  assert.strictEqual(mgr.pendingJobRequests.size, 0, "down engine should not register a pending request");
}

// Test 8: requestJobs resolves with the engine's jobs_result reply
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.child = {};
  mgr.stdin = { destroyed: false };
  let sent = null;
  mgr._writeCommand = (cmd) => {
    sent = cmd;
  };
  const promise = mgr.requestJobs(500);
  assert.ok(sent && sent.cmd === "jobs", "requestJobs should send a jobs command");
  assert.ok(String(sent.request_id).startsWith("jobs-"), "request_id should be namespaced");
  mgr.handleEngineMessage({
    type: "jobs_result",
    request_id: sent.request_id,
    jobs: [{ id: "a", status: "running" }],
  });
  const jobs = await promise;
  assert.deepStrictEqual(jobs, [{ id: "a", status: "running" }]);
}

// Test 9: requestJobs times out to [] when the engine never replies
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.child = {};
  mgr.stdin = { destroyed: false };
  mgr._writeCommand = () => {};
  const jobs = await mgr.requestJobs(30);
  assert.deepStrictEqual(jobs, []);
  assert.strictEqual(mgr.pendingJobRequests.size, 0, "timeout should clean up the pending map");
}

// Test 10: stop() releases in-flight jobs queries with []
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.child = { kill: () => {} };
  mgr.stdin = { destroyed: false };
  mgr._writeCommand = () => {};
  const promise = mgr.requestJobs(5000);
  mgr.stop();
  assert.deepStrictEqual(await promise, []);
}

// Test 11: engine_ready preserves additive Python dependency flags while old
// payloads without them remain safe to consume.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.handleEngineMessage({
    type: "engine_ready",
    ffmpeg: true,
    ffprobe: true,
    deno: false,
    yt_dlp: true,
    mutagen: false,
  });
  assert.deepStrictEqual(mgr.getTools(), {
    ffmpeg: true, ffprobe: true, deno: false, yt_dlp: true, mutagen: false,
  });

  const legacy = new EngineManager(makeBus());
  legacy.handleEngineMessage({ type: "engine_ready", ffmpeg: true });
  assert.doesNotThrow(() => legacy.getTools());
  assert.deepStrictEqual(legacy.getTools(), {
    ffmpeg: true, ffprobe: false, deno: false, yt_dlp: false, mutagen: false,
  });
}
// Test 12 (PR-03): tool availability must not survive engine death — stale
// ffmpeg/yt_dlp flags in /api/status would misreport a dead engine's state.
// Follows Test 6's convention: emulate the child exit handler path without
// spawning a real child process (the real handlers delegate to
// _onChildExit, verified by inspection of spawn()'s wiring).
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.handleEngineMessage({
    type: "engine_ready", ffmpeg: true, ffprobe: true, deno: true, yt_dlp: true, mutagen: true,
  });
  mgr.child = { kill: () => {} };
  mgr.stdin = { destroyed: false };
  assert.notStrictEqual(mgr.getTools(), null, "tools should be set while engine is ready");
  mgr.spawn = () => {}; // stub the auto-restart timer's spawn

  const crashes = collect(bus, "engine_crashed");
  mgr._onChildExit({}, 1, null);
  assert.strictEqual(mgr.readyTools, null, "tools must be cleared when the engine exits");
  assert.strictEqual(mgr.ready, false, "engine must be marked not-ready on exit");
  assert.strictEqual(crashes.length, 1, "non-zero exit should emit engine_crashed");

  // Zero exit (unexpected clean exit) also clears tools and is treated as a
  // crash: an engine that exits on its own has not stopped serving us, so the
  // bounded restart must run. Deliberate stop()/recover() exits are excluded
  // by `stopping`/`retiredChildren` (Test 18).
  const bus2 = makeBus();
  const mgr2 = new EngineManager(bus2);
  mgr2.handleEngineMessage({ type: "engine_ready", ffmpeg: true });
  const crashes2 = collect(bus2, "engine_crashed");
  mgr2.spawn = () => {};
  mgr2._onChildExit({}, 0, null);
  assert.strictEqual(mgr2.readyTools, null, "tools must be cleared on clean exit too");
  assert.strictEqual(crashes2.length, 1, "unexpected clean exit must emit engine_crashed");
}

// Test 12b (IPC versioning): the engine advertises its NDJSON protocol
// version in engine_ready; Node warns via the bus when it mismatches so a
// stale Python engine paired with a newer server is visible, never silent.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  const logs = collect(bus, "engine_log");
  mgr.handleEngineMessage({
    type: "engine_ready", protocol_version: 1, ffmpeg: true,
  });
  assert.strictEqual(logs.length, 0, "matching protocol version must not warn");
  assert.strictEqual(mgr.ready, true);

  const bus2 = makeBus();
  const mgr2 = new EngineManager(bus2);
  const logs2 = collect(bus2, "engine_log");
  mgr2.handleEngineMessage({
    type: "engine_ready", protocol_version: 99, ffmpeg: true,
  });
  assert.strictEqual(mgr2.ready, true, "engine still becomes ready on version mismatch");
  assert.strictEqual(logs2.length, 1, "mismatched protocol version must warn once");
  assert.match(logs2[0].message, /protocol version/i);
}

// Legacy engines (pre-versioning) that omit protocol_version must not crash
// or warn — additive field, old payloads stay valid.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  const logs = collect(bus, "engine_log");
  mgr.handleEngineMessage({ type: "engine_ready", ffmpeg: true });
  assert.strictEqual(mgr.ready, true);
  assert.strictEqual(logs.length, 0, "missing protocol_version (legacy) must not warn");
}

// Test 13 (REV-05): cancelling a still-pending download drops it from the queue
// and emits the terminal `cancelled` event instead of letting the engine start
// it on flush and then cancelling a moment later.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);

  // Simulate: engine down (no stdin) — the download command stays queued.
  mgr.child = {};
  mgr.stdin = null;
  mgr.ready = false;

  mgr.sendCommand({ cmd: "download", id: "dl-1", url: "https://example.com" });
  mgr.sendCommand({ cmd: "download", id: "dl-2", url: "https://example.com" });
  assert.strictEqual(mgr.pendingCommands.length, 2, "Two downloads should be queued");

  const cancelled = collect(bus, "cancelled");
  mgr.sendCommand({ cmd: "cancel", id: "dl-1" });

  assert.strictEqual(mgr.pendingCommands.length, 1, "Pending download should be removed");
  assert.strictEqual(mgr.pendingCommands[0].id, "dl-2", "Unrelated pending download must survive");
  assert.strictEqual(cancelled.length, 1, "Should emit one cancelled event");
  assert.strictEqual(cancelled[0].id, "dl-1", "cancelled event should carry the removed id");
}

// Test 14 (IMP-06): recover() emits a terminal error for every discarded pending
// command, so browsers never hang on ids the new engine will never see.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);

  // Engine down: commands stay queued.
  mgr.child = {};
  mgr.stdin = null;
  mgr.ready = false;
  mgr.sendCommand({ cmd: "download", id: "q-1", url: "https://example.com" });
  mgr.sendCommand({ cmd: "download", id: "q-2", url: "https://example.com" });
  mgr.activeDownloadIds.add("running-1");
  assert.strictEqual(mgr.pendingCommands.length, 2);

  const errors = collect(bus, "error");
  // Stub spawn to a dummy child (recover() spawns a replacement).
  mgr.spawn = () => {};

  mgr.recover();

  assert.strictEqual(mgr.pendingCommands.length, 0, "pending must be cleared");
  const e1 = errors.find((e) => e.id === "q-1");
  const e2 = errors.find((e) => e.id === "q-2");
  assert.ok(e1, "q-1 should get a terminal error");
  assert.ok(e2, "q-2 should get a terminal error");
  assert.strictEqual(e1.error_type, "EngineRestarted");
  assert.strictEqual(e2.error_type, "EngineRestarted");
  assert.ok(errors.some((e) => e.id === "running-1"), "running downloads should get a terminal error on restart");
  assert.strictEqual(errors.filter((e) => e.id === "q-1").length, 1, "queued downloads should not get duplicate errors");
  assert.strictEqual(mgr.activeDownloadIds.size, 0, "restart should release every tracked download id");
  console.log("✓ recover() emits terminal errors for discarded pending commands");
}

// Test 15 (stability): cookie-auth state from engine_ready reaches
// getCookieState() — shape-only (configured/source), never contents; legacy
// payloads without the field stay null instead of throwing.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  assert.strictEqual(mgr.getCookieState(), null, "no ready message yet → null");
  mgr.handleEngineMessage({
    type: "engine_ready",
    ffmpeg: true,
    cookies: { configured: true, source: "browser" },
  });
  assert.deepStrictEqual(mgr.getCookieState(), {
    configured: true,
    source: "browser",
  });

  const legacy = new EngineManager(makeBus());
  legacy.handleEngineMessage({ type: "engine_ready", ffmpeg: true });
  assert.strictEqual(legacy.getCookieState(), null, "legacy payload → null");

  // Cookie state must not survive engine death (same rule as tools).
  mgr.child = { kill: () => {} };
  mgr.stdin = { destroyed: false };
  mgr.spawn = () => {};
  mgr._onChildExit({}, 1, null);
  assert.strictEqual(mgr.getCookieState(), null, "cleared on child exit");
}

// Test 16 (stability): requestJobsFull resolves {jobs, bot_breaker} so
// /api/status can surface the bot-check cooldown; requestJobs keeps the
// legacy array shape for existing callers.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.child = {};
  mgr.stdin = { destroyed: false };
  let sent = null;
  mgr._writeCommand = (cmd) => {
    sent = cmd;
  };
  const promise = mgr.requestJobsFull(500);
  assert.ok(sent && sent.cmd === "jobs", "requestJobsFull should send jobs");
  mgr.handleEngineMessage({
    type: "jobs_result",
    request_id: sent.request_id,
    jobs: [{ id: "a", status: "running" }],
    bot_breaker: { open: false, strikes: 0 },
  });
  const full = await promise;
  assert.deepStrictEqual(full.jobs, [{ id: "a", status: "running" }]);
  assert.deepStrictEqual(full.bot_breaker, { open: false, strikes: 0 });
  assert.strictEqual(full.available, true, "a well-formed reply is available");

  // Legacy array shape for requestJobs().
  const mgr2 = new EngineManager(makeBus());
  mgr2.child = {};
  mgr2.stdin = { destroyed: false };
  let sent2 = null;
  mgr2._writeCommand = (cmd) => {
    sent2 = cmd;
  };
  const p2 = mgr2.requestJobs(500);
  mgr2.handleEngineMessage({
    type: "jobs_result",
    request_id: sent2.request_id,
    jobs: [],
    bot_breaker: { open: true, cooldown_remaining: 42 },
  });
  assert.deepStrictEqual(await p2, [], "requestJobs must stay array-shaped");

  // Engine down → both shapes resolve safe defaults (never reject).
  const mgr3 = new EngineManager(makeBus());
  assert.deepStrictEqual(await mgr3.requestJobsFull(50), {
    jobs: [],
    bot_breaker: null,
    available: false,
  });
  assert.deepStrictEqual(await mgr3.requestJobs(50), []);
}

// Test 17: malformed jobs replies and timeouts are not available snapshots.
{
  const mgr = new EngineManager(makeBus());
  mgr.child = {};
  mgr.stdin = { destroyed: false };
  let sent = null;
  mgr._writeCommand = (cmd) => {
    sent = cmd;
  };
  const promise = mgr.requestJobsFull(500);
  mgr.handleEngineMessage({
    type: "jobs_result",
    request_id: sent.request_id,
    jobs: "not-an-array",
  });
  const full = await promise;
  assert.deepStrictEqual(full.jobs, []);
  assert.strictEqual(full.available, false);

  const timedOut = new EngineManager(makeBus());
  timedOut.child = {};
  timedOut.stdin = { destroyed: false };
  timedOut._writeCommand = () => {};
  assert.strictEqual((await timedOut.requestJobsFull(20)).available, false);
  console.log("✓ engineManager: malformed/timeout snapshots report available=false");
}

// Flush must survive a mid-flush write throw: failed command is requeued,
// order preserved, nothing dropped.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.stdin = { destroyed: false, write: () => { throw new Error("EPIPE"); }, once: () => {} };
  mgr.pendingCommands = [{ cmd: "probe", id: "a", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }];
  assert.doesNotThrow(() => mgr.flushPending());
  assert.ok(mgr.pendingCommands.length >= 1, "failed command must be requeued, not dropped");
}

// Mid-flush failure with 3 queued commands: failed + tail requeued in order.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  let calls = 0;
  mgr.stdin = { destroyed: false, write: () => { calls++; throw new Error("EPIPE"); }, once: () => {} };
  mgr.pendingCommands = [
    { cmd: "probe", id: "a", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { cmd: "probe", id: "b", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { cmd: "probe", id: "c", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  ];
  assert.doesNotThrow(() => mgr.flushPending());
  assert.deepStrictEqual(mgr.pendingCommands.map((c) => c.id), ["a", "b", "c"]);
}

// Mid-flush backpressure (write returns false) with 3 queued commands: the
// failed write and the unprocessed tail must be requeued in the exact
// original order, with no duplicates.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  let calls = 0;
  mgr.stdin = {
    destroyed: false,
    write: () => {
      calls++;
      // First write succeeds, second signals backpressure, third would throw.
      if (calls === 2) return false;
      if (calls > 2) throw new Error("EPIPE");
      return true;
    },
    once: () => {},
  };
  mgr.pendingCommands = [
    { cmd: "probe", id: "a", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { cmd: "probe", id: "b", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { cmd: "probe", id: "c", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  ];
  mgr.flushPending();
  // "a" was written and accepted; "b" was handed to the stream (which
  // signalled backpressure) and is now the stream's responsibility; the
  // unprocessed tail "c" must be requeued with no duplicates.
  assert.deepStrictEqual(
    mgr.pendingCommands.map((c) => c.id),
    ["c"],
    "unprocessed tail must be requeued in order after backpressure",
  );
}

// Dead pipe (destroyed mid-flush) with 3 queued commands: every command is
// preserved exactly once, in order.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  let calls = 0;
  mgr.stdin = {
    get destroyed() {
      return calls >= 1;
    },
    write: () => {
      calls++;
      return true;
    },
    once: () => {},
  };
  mgr.pendingCommands = [
    { cmd: "probe", id: "x", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { cmd: "probe", id: "y", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { cmd: "probe", id: "z", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  ];
  mgr.flushPending();
  // "x" was written to the pipe before it died; the unwritten remainder must
  // be preserved exactly once, in order.
  assert.deepStrictEqual(
    mgr.pendingCommands.map((c) => c.id),
    ["y", "z"],
    "dead pipe must requeue the unwritten remainder in original order",
  );
}

// Test 18 (stability): an unexpected exit with code 0 means the engine died,
// not that it stopped cleanly — treat it exactly like a crash.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.handleEngineMessage({ type: "engine_ready", ffmpeg: true });
  mgr.child = { kill: () => {} };
  mgr.stdin = { destroyed: false };
  mgr.activeDownloadIds.add("dl-clean");
  let restarted = false;
  mgr.maybeRestart = () => {
    restarted = true;
  };

  const crashes = collect(bus, "engine_crashed");
  const errors = collect(bus, "error");
  mgr._onChildExit({}, 0, null);

  assert.strictEqual(crashes.length, 1, "unexpected clean exit must emit engine_crashed");
  assert.strictEqual(crashes[0].exit_code, 0, "the crash event must carry the real exit code");
  assert.ok(
    errors.some((e) => e.id === "dl-clean" && e.error_type === "EngineCrashed"),
    "in-flight downloads must get a terminal error on a clean crash",
  );
  assert.strictEqual(restarted, true, "unexpected clean exit must schedule a restart");

  // A deliberate stop stays silent.
  const bus2 = makeBus();
  const mgr2 = new EngineManager(bus2);
  mgr2.stopping = true;
  const crashes2 = collect(bus2, "engine_crashed");
  mgr2._onChildExit({}, 0, null);
  assert.strictEqual(crashes2.length, 0, "a deliberate stop must not emit engine_crashed");

  console.log("✓ engineManager: clean unexpected exit is treated as a crash");
}

// Test 19 (stability): a flapping engine that reaches ready and dies quickly
// must exhaust the restart budget instead of restarting forever, and the
// delay must back off with a cap.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus, { runtimeConfig: { engineMaxRestarts: 3 } });
  mgr.maxPendingCommands = 1;
  mgr.spawn = () => {
    mgr.child = {};
    mgr.stdin = { destroyed: false };
  };
  const fatal = collect(bus, "fatal_error");
  const delays = [];

  for (let i = 1; i <= 3; i++) {
    mgr.handleEngineMessage({ type: "engine_ready" });
    mgr._onChildExit({}, 1, null);
    assert.ok(mgr.restartTimer, `attempt ${i} must schedule a restart`);
    delays.push(mgr.restartTimer._idleTimeout);
    clearTimeout(mgr.restartTimer);
    mgr.restartTimer = null;
  }

  assert.deepStrictEqual(delays, [500, 1000, 2000], "restart delay must back off");
  assert.strictEqual(fatal.length, 0, "budget not exhausted yet");

  mgr.handleEngineMessage({ type: "engine_ready" });
  mgr._onChildExit({}, 1, null);
  assert.strictEqual(fatal.length, 1, "flapping must reach fatal_error after the budget");
  assert.strictEqual(mgr.restartTimer, null, "no restart is scheduled after fatal");

  // The delay is capped, not unbounded.
  const capped = new EngineManager(makeBus(), { runtimeConfig: { engineMaxRestarts: 50 } });
  capped.spawn = () => {};
  capped.restartAttempts = 20;
  capped.maybeRestart();
  assert.strictEqual(capped.restartTimer._idleTimeout, 30000, "restart delay must be capped");
  clearTimeout(capped.restartTimer);

  console.log("✓ engineManager: flapping engine backs off and reaches fatal_error");
}

// Test 20 (stability): a stable run resets the restart budget, so a single
// crash followed by a long healthy run starts the next incident at attempt 1.
{
  const mgr = new EngineManager(makeBus(), { runtimeConfig: { engineMaxRestarts: 3 } });
  mgr.spawn = () => {};
  mgr.handleEngineMessage({ type: "engine_ready" });
  mgr._onChildExit({}, 1, null);
  assert.strictEqual(mgr.restartAttempts, 1, "first crash counts one attempt");
  clearTimeout(mgr.restartTimer);
  mgr.restartTimer = null;

  mgr.handleEngineMessage({ type: "engine_ready" });
  mgr.readySince = Date.now() - 60_000;
  mgr._onChildExit({}, 1, null);
  assert.strictEqual(mgr.restartAttempts, 1, "a stable run resets the budget before counting");
  clearTimeout(mgr.restartTimer);

  console.log("✓ engineManager: stable uptime resets the restart budget");
}

// Test 21 (stability): a download rejected by the backlog cap must not be
// tracked as active, or the next crash reports a phantom failure for it.
{
  const bus = makeBus();
  const mgr = new EngineManager(bus);
  mgr.maxPendingCommands = 1;
  mgr.child = {};
  mgr.stdin = null;
  mgr.ready = false;

  mgr.sendCommand({ cmd: "download", id: "queued-1", url: "https://example.com" });
  assert.throws(
    () => mgr.sendCommand({ cmd: "download", id: "rejected-1", url: "https://example.com" }),
    /backlog full/,
  );
  assert.strictEqual(
    mgr.activeDownloadIds.has("rejected-1"),
    false,
    "a rejected download must not be tracked as active",
  );

  const errors = collect(bus, "error");
  mgr.spawn = () => {};
  mgr._onChildExit({}, 1, null);
  assert.ok(
    !errors.some((e) => e.id === "rejected-1"),
    "a rejected download must not get a crash error",
  );
  assert.ok(
    !errors.some((e) => e.id === "queued-1"),
    "a still-queued download is replayed on respawn, not failed",
  );
  assert.deepStrictEqual(
    mgr.pendingCommands.map((c) => c.id),
    ["queued-1"],
    "the queued download must survive the crash",
  );

  console.log("✓ engineManager: backlog rejection does not leak active download ids");
}

// Test 22: an oversized NDJSON stdout line is dropped and reported by size —
// never relayed (truncated) to browsers, and never mistaken for a message.
{
  const { PassThrough } = await import("node:stream");
  const bus = makeBus();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = {
    stdout,
    stderr,
    stdin: { destroyed: false, write: () => {}, once: () => {} },
    on: () => {},
    kill: () => {},
  };
  const mgr = new EngineManager(bus, {
    runtimeConfig: { engineExecutable: "python", engineArgs: [], engineCwd: "." },
    processSpawn: () => child,
  });
  mgr.spawn();

  const logs = collect(bus, "engine_log");
  const results = collect(bus, "result");

  // Valid JSON that exceeds the 1 MB cap: old behavior truncated it, failed
  // JSON.parse, and broadcast the ~1 MB prefix as an engine_log line.
  const oversized = JSON.stringify({ type: "result", id: "big", warnings: "x".repeat(1_000_100) });
  stdout.write(oversized + "\n");
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.strictEqual(results.length, 0, "an oversized line must not be parsed as a message");
  assert.strictEqual(logs.length, 1, "the drop must be reported once");
  assert.match(logs[0].message, /oversized NDJSON line/);
  assert.match(logs[0].message, new RegExp(`${oversized.length} chars`));
  assert.ok(logs[0].message.length < 500, "the warning must not carry the payload");

  // A valid small line still works through the same handler.
  stdout.write(JSON.stringify({ type: "engine_ready", ffmpeg: true }) + "\n");
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(mgr.ready, true, "normal NDJSON must still be handled");

  // Long stderr stays useful but bounded.
  stderr.write("y".repeat(50_000) + "\n");
  await new Promise((r) => setImmediate(r));
  const stderrLog = logs[logs.length - 1];
  assert.ok(stderrLog.message.length < 5_000, "stderr must be clamped");
  assert.match(stderrLog.message, /truncated 46000 chars/);

  console.log("✓ engineManager: oversized engine lines are dropped, not broadcast");
}

console.log("All engineManager tests passed.");
