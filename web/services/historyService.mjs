import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.mjs";

/**
 * historyService.mjs — storage abstraction for download history.
 *
 * Default implementation uses a JSON file (no native deps). To swap in
 * SQLite, Postgres, or anything else, implement the same interface
 * (init / loadHistory / saveRecord / clear) and export it here.
 */
// History is capped so the JSON file cannot grow without bound. Records pushed
// past the cap are MOVED to a sidecar archive instead of being deleted — the
// cap used to silently destroy the oldest downloads (live testing lost 5 real
// records that way). The archive is bounded too, so growth stays controlled.
const MAX_RECORDS = 100;
const MAX_ARCHIVED = 1000;

// Export the class too so tests can instantiate isolated instances
// (the singleton below is bound to the real config path).
export class JsonHistoryService {
  constructor(filePath) {
    this.file = filePath;
    this.archiveFile = `${filePath}.archive.json`;
    this.records = [];
    this.archived = [];
    // Serialize read-modify-write cycles so concurrent saveRecord calls cannot
    // clobber each other's writes (last-write-wins over the whole file).
    this._writeQueue = Promise.resolve();
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const data = JSON.parse(raw);
      this.records = Array.isArray(data) ? data : [];
    } catch (err) {
      // Missing file is the normal first-run path — reset silently. Any other
      // failure (invalid JSON, permission error, directory in the way) is
      // corruption and must never be silently overwritten (PR-01): preserve
      // the original bytes in a timestamped .corrupt-<ts> backup before any
      // future save can replace them, and log loudly so it's never silent.
      if (err?.code !== "ENOENT") {
        console.error("[historyService] History file is corrupt/unreadable:", err?.message);
        try {
          const backup = `${this.file}.corrupt-${Date.now()}`;
          await fs.copyFile(this.file, backup);
          console.warn(`[historyService] Corrupt history preserved at ${backup}`);
        } catch (backupErr) {
          console.error("[historyService] Could not back up corrupt history:", backupErr);
        }
      }
      this.records = [];
    }
    try {
      const raw = await fs.readFile(this.archiveFile, "utf8");
      const data = JSON.parse(raw);
      this.archived = Array.isArray(data) ? data : [];
    } catch {
      // Missing or unreadable archive only affects recoverability of records
      // already past the cap — never block startup over it.
      this.archived = [];
    }
    return this;
  }

  /**
   * Load history records, newest first, with optional pagination.
   * @param {number} limit Max records to return (default 100).
   * @param {number} offset Skip the first `offset` newest-first records.
   */
  async loadHistory(limit = 100, offset = 0) {
    return this.records.slice(offset, offset + limit);
  }

  /**
   * Crash-safe write: write to a temp file first, then atomically rename it
   * over the target. A crash mid-write can only ever leave the temp file
   * behind — history.json itself stays valid (either old or new content),
   * never truncated/corrupt.
   */
  async _writeFile(content) {
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, content, "utf8");
    await fs.rename(tmp, this.file);
  }

  /**
   * Move records that the cap would otherwise delete into the sidecar
   * archive (newest first, bounded by MAX_ARCHIVED). Best-effort: a failed
   * archive write must not fail the save the user is waiting on.
   */
  async _archiveRecords(evicted) {
    const next = [...evicted, ...this.archived].slice(0, MAX_ARCHIVED);
    const tmp = `${this.archiveFile}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify(next, null, 2), "utf8");
      await fs.rename(tmp, this.archiveFile);
      this.archived = next;
      console.warn(
        `[historyService] History cap reached — archived ${evicted.length} ` +
          `oldest record(s) to ${path.basename(this.archiveFile)}`,
      );
    } catch (err) {
      console.error("[historyService] Could not archive evicted records:", err?.message);
    }
  }

  async saveRecord(record) {
    // Chain onto the queue: each save (mutation + file write) runs to
    // completion before the next one starts, preventing data loss.
    const task = this._writeQueue.then(async () => {
      const idx = this.records.findIndex((r) => r.id === record.id);
      let next;
      if (idx >= 0) {
        next = this.records.slice();
        next[idx] = { ...next[idx], ...record };
      } else {
        next = [record, ...this.records];
      }
      // Cap history at MAX_RECORDS; anything past the cap is archived, never
      // dropped. Archive BEFORE the main write so a crash between the two
      // cannot lose the evicted records.
      let evicted = [];
      if (next.length > MAX_RECORDS) {
        evicted = next.slice(MAX_RECORDS);
        next = next.slice(0, MAX_RECORDS);
      }
      if (evicted.length > 0) await this._archiveRecords(evicted);
      await this._writeFile(JSON.stringify(next, null, 2));
      // Commit to memory only AFTER the write succeeded — a failed write
      // used to leave memory and disk diverged until restart.
      this.records = next;
    });

    // Keep the queue alive even if one write fails.
    this._writeQueue = task.catch((err) => {
      console.error("[historyService] History write failed:", err);
    });

    await task;
    return record;
  }

  async clear() {
    // Mirror saveRecord's catch-recovery: without it, a failed clear left
    // _writeQueue REJECTED forever, and every subsequent saveRecord silently
    // chained onto the rejected promise — records were never written again
    // (confirmed by repro: record 'b' was permanently lost after a failed
    // clear). The catch resets the chain so the next write goes through.
    const task = this._writeQueue.then(async () => {
      const next = [];
      await this._writeFile(JSON.stringify(next, null, 2));
      this.records = next;
      // "Clear history" is an explicit delete request — the sidecar archive
      // holds the same user data, so it must be wiped too.
      this.archived = [];
      await fs.rm(this.archiveFile, { force: true });
    });
    this._writeQueue = task.catch((err) => {
      console.error("[historyService] History clear failed:", err);
    });
    await task;
  }
}

// Export the active implementation. Swap here to change storage backend.
export const historyService = new JsonHistoryService(config.historyFile);
