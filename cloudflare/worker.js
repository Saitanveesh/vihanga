// VIHANGA Cloudflare console edge worker.
//
// The console frontend calls same-origin /api/v1/... on workers.dev. This
// worker proxies to the Oracle station backend (Cloudflare VPC service
// binding `BACKEND`, or STATION_ORIGIN for a tunnel hostname).
//
// History: the previous deployment blocked every non-GET request except
// station sign-in with a plain-text 405 "Read-only deployment", which broke
// the private-relay connection POST (/api/v1/links/cloud) before it ever
// reached Oracle, and the frontend surfaced it as a JSON parse error.
//
// Policy now: proxy reads, station sign-in/out, and the telemetry-only
// private-relay link lifecycle. Everything else (aircraft registration,
// missions, bench queries, local serial/UDP/TCP links, any flight-command
// shaped write) stays blocked at the edge with a JSON error. Authentication,
// role checks and telemetry-only enforcement remain in the station backend;
// this worker grants no authority of its own.

const ALLOWED_POSTS = new Set([
  "/api/v1/station/login",
  "/api/v1/station/logout",
  "/api/v1/links/cloud",
  "/api/v1/links/backup/cloud",
  "/api/v1/acps/whep",
  "/api/v1/surveys/preview", // survey lane computation only
  "/api/v1/surveys/circular/preview", // WebRTC signalling only; media is direct UDP
]);

export function isAllowed(method, pathname) {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  if (method === "POST") {
    if (ALLOWED_POSTS.has(pathname)) return true;
    // Telemetry source selection between already-connected receivers.
    if (/^\/api\/v1\/links\/select\/[A-Z0-9_-]+\/(PRIMARY|BACKUP)$/.test(pathname)) return true;
    return false;
  }
  if (method === "DELETE") {
    // Disconnecting a telemetry receiver is always safe to allow through;
    // the backend still requires a signed-in operator/admin session.
    return /^\/api\/v1\/links\/(backup\/)?[A-Z0-9_-]+$/.test(pathname);
  }
  return false;
}

function jsonError(status, detail) {
  return new Response(JSON.stringify({ detail }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isSocket = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
    if (!isSocket && !isAllowed(request.method, url.pathname)) {
      return jsonError(405,
        "This deployment is read-only for that action. " +
        "Telemetry connection requests are allowed; other changes must be made on the station.");
    }
    const backend = env.BACKEND || env.STATION;
    let upstream = null;
    try {
      // VPC service bindings route by the URL's protocol/host/port, so
      // rewrite to the station backend's loopback origin on Oracle.
      const target = new URL(url.pathname + url.search, env.STATION_TARGET || "http://localhost:8010");
      upstream = backend
        ? await backend.fetch(new Request(target, request))
        : env.STATION_ORIGIN
          ? await fetch(new URL(url.pathname + url.search, env.STATION_ORIGIN), request)
          : null;
    } catch (error) {
      return jsonError(502, "Station backend unreachable: " + (error && error.message ? error.message : "proxy error"));
    }
    if (!upstream) {
      return jsonError(503, "Station backend is not configured on this deployment.");
    }
    const headers = new Headers(upstream.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    if (url.pathname === "/" || url.pathname.endsWith(".html")) {
      headers.set("x-vihanga-console", "production");
    }
    const init = { status: upstream.status, statusText: upstream.statusText, headers };
    if (upstream.webSocket) init.webSocket = upstream.webSocket;
    return new Response(upstream.body, init);
  },
};
