import { useEffect, useRef, useState } from "react";

/**
 * ACPS live visual intelligence panel.
 * Video: native WebRTC (WHEP) direct from the aircraft MediaMTX, signalling
 * proxied by the Pi ACPS service (POST {base}/whep). No re-encoding, no MJPEG.
 * Overlay: timestamped Hailo detection metadata over WebSocket ({base}/ws),
 * drawn on canvas over the native video. Stale overlays (>500 ms) are hidden
 * rather than shown late: frame freshness over completeness.
 * Detection labels/confidence are model inference; the video is evidence.
 */
export interface AcpsDetection {
  label: string;
  confidence: number;
  bbox: [number, number, number, number];
  track_id: number;
}
export interface AcpsMessage {
  type: string;
  seq: number;
  capture_wall_ts: number;
  publish_wall_ts: number;
  detections: AcpsDetection[];
  counts: Record<string, number>;
  fps: number;
  infer_ms: number;
}

export function overlayAgeMs(msg: AcpsMessage, nowMs: number, clockOffsetMs: number): number {
  return nowMs + clockOffsetMs - msg.capture_wall_ts * 1000;
}
export function isStale(msg: AcpsMessage, nowMs: number, clockOffsetMs: number): boolean {
  return overlayAgeMs(msg, nowMs, clockOffsetMs) > 500;
}

export default function AcpsVideo({ baseUrl }: { baseUrl: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latestRef = useRef<AcpsMessage | null>(null);
  const offsetRef = useRef(0);
  const [status, setStatus] = useState("connecting");
  const [stats, setStats] = useState("");
  const [wsState, setWsState] = useState("detections connecting");
  const [hud, setHud] = useState<AcpsMessage | null>(null);

  useEffect(() => {
    let closed = false;
    let pc: RTCPeerConnection | null = null;
    let ws: WebSocket | null = null;
    let raf = 0;
    const base = "/api/v1/acps"; // same-origin authenticated proxy; media direct UDP

    async function syncClock() {
      let best = Infinity;
      for (let i = 0; i < 5; i++) {
        const t0 = Date.now();
        try {
          const r = await (await fetch(`${base}/time`)).json();
          const t1 = Date.now();
          if (t1 - t0 < best) {
            best = t1 - t0;
            offsetRef.current = r.pi_wall_ts * 1000 - (t0 + t1) / 2;
          }
        } catch { /* keep previous offset */ }
      }
    }

    async function startWhep() {
      pc = new RTCPeerConnection();
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.ontrack = (e) => {
        if (videoRef.current) videoRef.current.srcObject = e.streams[0];
      };
      pc.oniceconnectionstatechange = () => {
        if (!closed && pc) setStatus(`WebRTC ICE: ${pc.iceConnectionState}`);
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await new Promise<void>((resolve) => {
        if (!pc || pc.iceGatheringState === "complete") return resolve();
        pc.onicegatheringstatechange = () => {
          if (pc && pc.iceGatheringState === "complete") resolve();
        };
        setTimeout(resolve, 1500);
      });
      const resp = await fetch(`${base}/whep`, {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: pc.localDescription?.sdp ?? "",
      });
      if (!resp.ok) throw new Error(`WHEP failed ${resp.status}`);
      await pc.setRemoteDescription({ type: "answer", sdp: await resp.text() });
    }

    function connectWs() {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${base}/ws`);
      ws.onmessage = (e) => {
        try { const m = JSON.parse(e.data) as AcpsMessage; latestRef.current = m; setHud(m); } catch { /* ignore */ }
      };
      ws.onopen = () => { if (!closed) setWsState("detections live"); };
      ws.onerror = () => { if (!closed) setWsState("detections offline — retrying"); };
      ws.onclose = () => { if (!closed) { setWsState("detections offline — retrying"); setTimeout(connectWs, 1000); } };
    }

    function draw() {
      const vid = videoRef.current;
      const cv = canvasRef.current;
      if (vid && cv) {
        const W = vid.clientWidth, H = vid.clientHeight;
        if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
        const ctx = cv.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, W, H);
          const msg = latestRef.current;
          if (msg && !isStale(msg, Date.now(), offsetRef.current)) {
            const sx = W / 1280, sy = H / 720;
            ctx.lineWidth = 2;
            ctx.font = "15px system-ui";
            for (const d of msg.detections) {
              const [x, y, w, h] = d.bbox;
              ctx.strokeStyle = "#f2f2f2";
              ctx.strokeRect(x * sx, y * sy, w * sx, h * sy);
              const label = `#${d.track_id} ${d.label} ${d.confidence.toFixed(2)}`;
              ctx.fillStyle = "#f2f2f2";
              ctx.fillRect(x * sx, Math.max(0, y * sy - 20), 8 * label.length, 20);
              ctx.fillStyle = "#000";
              ctx.fillText(label, x * sx + 3, Math.max(14, y * sy - 5));
            }
            ctx.fillStyle = "#f2f2f2";
            ctx.fillText(
              `overlay age ${overlayAgeMs(msg, Date.now(), offsetRef.current).toFixed(0)} ms · infer ${msg.infer_ms.toFixed(1)} ms · ${msg.fps.toFixed(1)} fps`,
              10, 20,
            );
          }
        }
      }
      raf = requestAnimationFrame(draw);
    }

    syncClock();
    startWhep().catch((err) => { if (!closed) setStatus(`ACPS video error: ${String(err)}`); });
    connectWs();
    draw();
    const statsTimer = setInterval(async () => {
      if (!pc) return;
      const report = await pc.getStats();
      let text = "";
      report.forEach((r) => {
        const s = r as unknown as Record<string, number | string>;
        if (s.type === "inbound-rtp" && s.kind === "video") {
          const jb = s.jitterBufferEmittedCount
            ? ((Number(s.jitterBufferDelay) / Number(s.jitterBufferEmittedCount)) * 1000).toFixed(0)
            : "?";
          text += `decoded ${s.framesDecoded} dropped ${s.framesDropped} jitterBuffer ${jb} ms `;
        }
        if (s.type === "candidate-pair" && s.state === "succeeded" && s.currentRoundTripTime !== undefined) {
          text += `RTT ${(Number(s.currentRoundTripTime) * 1000).toFixed(0)} ms`;
        }
      });
      if (!closed) setStats(text);
    }, 1000);

    return () => {
      closed = true;
      cancelAnimationFrame(raf);
      clearInterval(statsTimer);
      ws?.close();
      pc?.close();
    };
  }, [baseUrl]);

  return (
    <div className="video-container">
      <div style={{ position: "relative", aspectRatio: "16/9", background: "#000" }}>
        <video ref={videoRef} autoPlay muted playsInline style={{ width: "100%", display: "block" }} />
        <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />
      </div>
      <div className="acps-hud">
        <span className="acps-chip">{status}</span>
        <span className="acps-chip">{wsState}</span>
        {hud && <span className="acps-chip">{hud.fps.toFixed(1)} fps · infer {hud.infer_ms.toFixed(1)} ms</span>}
        {hud && hud.detections.map((d) => (
          <span key={d.track_id} className="acps-chip acps-det">#{d.track_id} {d.label} {d.confidence.toFixed(2)}</span>
        ))}
        {hud && hud.detections.length === 0 && <span className="acps-chip">no objects in frame</span>}
      </div>
      <p className="panel-footnote">{stats}</p>
      <p className="panel-footnote">
        Native WebRTC video, Hailo detection overlay via WebSocket. Labels are model
        inference; stale overlays are hidden. No stock video is displayed.
      </p>
    </div>
  );
}
