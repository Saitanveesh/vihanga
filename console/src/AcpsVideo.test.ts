import { describe, expect, it } from "vitest";
import { isStale, overlayAgeMs, type AcpsMessage } from "./AcpsVideo";

const msg: AcpsMessage = {
  type: "detections",
  seq: 1,
  capture_wall_ts: 1000,
  publish_wall_ts: 1000.02,
  detections: [{ label: "person", confidence: 0.9, bbox: [0, 0, 10, 10], track_id: 1 }],
  counts: { person: 1 },
  fps: 24,
  infer_ms: 11.5,
};

describe("ACPS overlay freshness", () => {
  it("computes overlay age with clock offset", () => {
    expect(overlayAgeMs(msg, 1000_100, 0)).toBe(100);
    expect(overlayAgeMs(msg, 1000_100, 50)).toBe(150);
  });
  it("hides stale overlays over 500 ms", () => {
    expect(isStale(msg, 1000_400, 0)).toBe(false);
    expect(isStale(msg, 1000_600, 0)).toBe(true);
  });
});
