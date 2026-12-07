import assert from "node:assert";
import { readFile } from "node:fs/promises";
import { attachHistoryPersistence } from "../services/historyPersistence.mjs";
import { sanitizeHistoryRecord } from "../lib/validate.mjs";

/**
 * Golden contract test.
 *
 * references/contracts/download-contract.v1.json is pinned by every layer:
 * Python (engine events), this server (history record), React (HistoryItem +
 * live events), and WinUI (DownloadHistoryRecord + EngineEventMessage). A
 * rename or dropped field in any layer fails one of those suites instead of
 * silently losing progress, results, or history rows.
 */
const fixture = JSON.parse(
  await readFile(
    new URL("../../references/contracts/download-contract.v1.json", import.meta.url),
    "utf8",
  ),
);

{
  // The sanitizer must accept the golden record without dropping fields.
  const check = sanitizeHistoryRecord(fixture.history_record);
  assert.strictEqual(check.ok, true, "the golden history record must validate");
  assert.deepStrictEqual(
    check.record,
    fixture.history_record,
    "sanitizeHistoryRecord must not drop or alter golden record fields",
  );
  console.log("✓ contract: history record survives sanitization unchanged");
}

{
  // The real persistence path must map the engine's result event onto exactly
  // that record. downloaded_at is generated at save time, so it is checked
  // separately instead of being pinned to a fixed clock.
  let handler;
  const bus = {
    subscribe: (_type, fn) => {
      handler = fn;
      return () => {};
    },
  };
  const saved = [];
  attachHistoryPersistence(bus, { saveRecord: async (record) => saved.push(record) });
  handler(fixture.events.result);
  await new Promise((resolve) => setImmediate(resolve));

  assert.strictEqual(saved.length, 1, "a successful result must persist one record");
  assert.deepStrictEqual(
    { ...saved[0], downloaded_at: fixture.history_record.downloaded_at },
    fixture.history_record,
    "result event → history record mapping must match the golden contract",
  );
  // The real timestamp is generated at save time; only its shape is pinned.
  assert.match(
    saved[0].downloaded_at,
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    "downloaded_at must stay an ISO timestamp",
  );
  console.log("✓ contract: engine result event maps onto the golden history record");
}

{
  // Every event the engine emits for a download must be present, with `type`
  // matching its key — the WebSocket relay forwards payload.type verbatim.
  const expected = [
    "cancelled",
    "download_retry",
    "download_started",
    "error",
    "probe_result",
    "progress",
    "result",
  ];
  assert.deepStrictEqual(Object.keys(fixture.events).sort(), expected);
  for (const [name, event] of Object.entries(fixture.events)) {
    assert.strictEqual(event.type, name, `${name} event must carry its own type`);
    assert.strictEqual(typeof event.id, "string", `${name} event must carry an id`);
    assert.ok(event.id.length > 0, `${name} event id must not be empty`);
  }
  assert.strictEqual(typeof fixture.events.progress.downloaded, "number");
  assert.strictEqual(typeof fixture.events.progress.total, "number");
  assert.strictEqual(typeof fixture.events.progress.speed, "number");
  assert.strictEqual(typeof fixture.events.error.error_type, "string");
  assert.strictEqual(typeof fixture.events.probe_result.info.title, "string");
  console.log("✓ contract: live event payloads keep the fields both clients read");
}

console.log("All contract tests passed.");
