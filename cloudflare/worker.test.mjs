import assert from "node:assert/strict";
import worker, { isAllowed } from "./worker.js";

// Reads and station sign-in were already proxied.
assert.equal(isAllowed("GET", "/api/v1/vehicles"), true);
assert.equal(isAllowed("POST", "/api/v1/station/login"), true);

// The reported defect: private-relay connection must reach Oracle.
assert.equal(isAllowed("POST", "/api/v1/links/cloud"), true);
assert.equal(isAllowed("POST", "/api/v1/links/backup/cloud"), true);
assert.equal(isAllowed("POST", "/api/v1/links/select/AH-HW-001/PRIMARY"), true);
assert.equal(isAllowed("POST", "/api/v1/surveys/preview"), true);
assert.equal(isAllowed("POST", "/api/v1/surveys/circular/preview"), true);
assert.equal(isAllowed("DELETE", "/api/v1/links/AH-HW-001"), true);

// Writes that must stay blocked at the public edge.
assert.equal(isAllowed("POST", "/api/v1/vehicles"), false);
assert.equal(isAllowed("POST", "/api/v1/missions"), false);
assert.equal(isAllowed("POST", "/api/v1/links/serial"), false);
assert.equal(isAllowed("POST", "/api/v1/links/udp"), false);
assert.equal(isAllowed("POST", "/api/v1/operator/AH-HW-001/bench-query"), false);
assert.equal(isAllowed("PUT", "/api/v1/links/cloud"), false);

// Blocked writes return JSON the frontend can display, never plain text.
const blocked = await worker.fetch(
  new Request("https://vihanga.example/api/v1/vehicles", { method: "POST" }), {});
assert.equal(blocked.status, 405);
assert.match(blocked.headers.get("Content-Type"), /application\/json/);
assert.match((await blocked.json()).detail, /read-only/);

// Allowed connection POST is proxied to the station binding untouched.
let seen = null;
const ok = await worker.fetch(
  new Request("https://vihanga.example/api/v1/links/cloud", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: "vihanga_station=abc" },
    body: JSON.stringify({ vehicle_id: "AH-HW-001", fc_system_id: 1 }),
  }),
  { BACKEND: { fetch: async (req) => {
      seen = { url: req.url, cookie: req.headers.get("Cookie"), body: await req.text() };
      return Response.json({ status: "CONNECTING" });
  } } });
assert.equal(ok.status, 200);
assert.equal(seen.cookie, "vihanga_station=abc");
assert.match(seen.body, /AH-HW-001/);

console.log("cloudflare worker tests passed");
