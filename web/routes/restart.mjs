import { Router } from "express";

/**
 * restart.mjs — POST /api/engine/restart
 * Recovers the Python engine from a fatal-error state (exhausted restart
 * budget or spawn failure) without restarting the whole server.
 */
export function restartRouter(engineManager) {
  const router = Router();

  router.post("/", (_req, res) => {
    // Acknowledge BEFORE respawning. child_process.spawn() blocks the event
    // loop for seconds on Windows while the OS inspects the new interpreter,
    // so doing it inline froze every other request (health checks included)
    // until the engine was up. The client only needs the acknowledgement; the
    // restart itself is observed through engine events.
    res.json({ ok: true });
    res.once("finish", () => {
      try {
        engineManager.recover();
      } catch (err) {
        console.error(`[restart] recover() failed: ${err?.message ?? err}`);
      }
    });
  });

  return router;
}