import crypto from "node:crypto";

// Owner-only gate for the standalone web app. When WEB_OWNER_TOKEN is set,
// every HTTP request and WebSocket upgrade must carry it. The desktop app embeds
// the server without a token (loopback only, single user), so it is unaffected.
//
// First visit:  http://127.0.0.1:3000/?key=<token>  -> sets an HttpOnly,
// SameSite=Strict cookie (Secure when behind an HTTPS proxy) and redirects to
// the same URL without the key.
// Scripts may send `Authorization: Bearer <token>` instead.

export const OWNER_COOKIE = "ytdl_owner";
export const MIN_TOKEN_LENGTH = 16;
const MAX_AGE_S = 60 * 60 * 24 * 30;

function digest(value) {
  return crypto.createHash("sha256").update(String(value)).digest();
}

export function tokensMatch(candidate, token) {
  if (!candidate || !token) return false;
  return crypto.timingSafeEqual(digest(candidate), digest(token));
}

function readCookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

export function isOwner(req, token) {
  if (!token) return true;
  if (tokensMatch(readCookie(req.headers.cookie, OWNER_COOKIE), token)) return true;
  const auth = String(req.headers.authorization || "");
  return auth.startsWith("Bearer ") && tokensMatch(auth.slice(7).trim(), token);
}

/** @returns {import("express").RequestHandler} */
export function ownerGate(token) {
  if (token && String(token).length < MIN_TOKEN_LENGTH) {
    throw new Error(`WEB_OWNER_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters (try: openssl rand -hex 24).`);
  }
  return (req, res, next) => {
    if (!token) return next();
    const url = new URL(req.originalUrl, "http://localhost");
    const key = url.searchParams.get("key");
    if (key && tokensMatch(key, token)) {
      const forwardedProto = String(req.headers["x-forwarded-proto"] || "")
        .split(",")[0]
        .trim()
        .toLowerCase();
      const secure = req.secure || forwardedProto === "https";
      res.setHeader(
        "Set-Cookie",
        `${OWNER_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict;${secure ? " Secure;" : ""} Path=/; Max-Age=${MAX_AGE_S}`,
      );
      url.searchParams.delete("key");
      return res.redirect(303, url.pathname + url.search);
    }
    if (isOwner(req, token)) return next();
    res.status(401).type("text/plain").send("Owner access only.");
  };
}
