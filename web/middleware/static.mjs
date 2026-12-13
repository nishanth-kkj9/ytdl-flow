import express from "express";
import path from "node:path";
import { existsSync } from "node:fs";

/**
 * static.mjs — serves the built frontend (dist/) and the downloads folder.
 * Falls back to index.html for SPA routing.
 */
export function staticMiddleware(config) {
  const router = express.Router();

  // Serve downloaded media files by filename.
  // Hardened: no fallthrough to SPA, no dotfiles, no index (SEC-01).
  // F-08: maxAge 1h served STALE copies for up to an hour after a
  // re-download overwrote a same-named file (duplicate-title collision).
  // Media files are local; etag/Last-Modified revalidation is cheap and
  // always serves the bytes that are actually on disk.
  router.use(
    "/downloads",
    express.static(config.downloadsDir, { fallthrough: false, dotfiles: "deny", index: false, maxAge: 0, etag: true, lastModified: true,
      // Other websites open in the browser must not be able to embed/probe local
      // media files (<audio>/<img> to 127.0.0.1) — the app itself is same-origin.
      setHeaders: (res) => res.setHeader("Cross-Origin-Resource-Policy", "same-origin"),
    })
  );

  // Serve the built React frontend if present.
  const hasDist = distExists(config.distDir);
  if (hasDist) {
    router.use(express.static(config.distDir));
    // Missing build assets must 404. Without this the SPA fallback answers
    // with index.html, so a broken font/script URL silently "succeeds" and
    // fails late in the browser (fonts were shipped broken this way).
    router.use(["/assets", "/branding"], (_req, res) => res.status(404).end());
    // Express 5 / path-to-regexp v8: the old "*" wildcard pattern throws
    // "Missing parameter name at index 1: *" at registration time. The
    // braced wildcard "/{*splat}" is the v8 syntax for a catch-all SPA
    // fallback (matches "/" and every deeper path; "/" is additionally
    // served by express.static's index.html handling).
    router.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(config.distDir, "index.html"));
    });
  } else {
    // Friendly placeholder when `npm run build` hasn't been run yet.
    router.get("/", (_req, res) => {
      res
        .status(200)
        .type("html")
        .send(
          `<!doctype html><html><body style="font-family:sans-serif;background:#08080D;color:#E2E8F0;display:grid;place-items:center;height:100vh;margin:0">
          <div style="text-align:center">
            <h1>YTDL Flow Web</h1>
            <p>Frontend build not found. Run <code>npm run build</code> in the project root, then restart the server.</p>
            <p>Backend API is running.</p>
          </div>
        </body></html>`
        );
    });
  }

  return router;
}

function distExists(dir) {
  try {
    return existsSync(path.join(dir, "index.html"));
  } catch {
    return false;
  }
}
