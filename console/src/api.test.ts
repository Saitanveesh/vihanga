import { afterEach, describe, expect, it, vi } from "vitest";
import { connectCloud, getHealth } from "./api";

function mockFetch(status: number, body: string, contentType = "text/plain") {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, {
    status, headers: { "Content-Type": contentType }
  })));
}

afterEach(() => vi.unstubAllGlobals());

describe("api request error handling", () => {
  it("surfaces plain-text edge errors instead of a JSON parse error", async () => {
    mockFetch(405, "Read-only deployment");
    await expect(connectCloud({
      vehicle_id: "AH-HW-001",
      origin: "https://aerohelm-vcn.tailf3ab6a.ts.net:8443",
      username: "operator", password: "secret", fc_system_id: 1
    })).rejects.toThrow("Read-only deployment (HTTP 405)");
  });

  it("uses JSON detail when the API provides it", async () => {
    mockFetch(401, JSON.stringify({ detail: "Station sign-in required" }), "application/json");
    await expect(getHealth()).rejects.toThrow("Station sign-in required");
  });

  it("rejects unreadable success bodies with a meaningful error", async () => {
    mockFetch(200, "<html>not json</html>", "text/html");
    await expect(getHealth()).rejects.toThrow("unreadable response (HTTP 200)");
  });

  it("returns parsed JSON on success", async () => {
    mockFetch(200, JSON.stringify({ status: "ok" }), "application/json");
    await expect(getHealth()).resolves.toMatchObject({ status: "ok" });
  });
});
