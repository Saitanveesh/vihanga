import { useState } from "react";
import type { Telemetry } from "./api";
import FlightTrend, { useFlightTrend } from "./FlightTrend";
import SessionRecorder from "./recorder/SessionRecorder";
import QuickView from "./flight-deck/QuickView";
import FlightEvents, { useFlightEvents } from "./FlightEvents";
import { currentTelemetry, finite, type FlightMetric, type FlightPoint } from "./flightHistory";


const bearing = (degrees: number) => (degrees % 360 + 360) % 360;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const text = (n: number | null, digits = 1) => n == null ? "—" : n.toFixed(digits);
/* Aviation gauge geometry: 270° sweep, 135° (lower-left) to 45° (lower-right). */
const polar = (cx: number, cy: number, r: number, deg: number) => {
  const a = (deg - 90) * Math.PI / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
};
const gaugeAngle = (f: number) => -135 + clamp(f, 0, 1) * 270;
function arcPath(cx: number, cy: number, r: number, f0: number, f1: number) {
  const [x0, y0] = polar(cx, cy, r, gaugeAngle(f0));
  const [x1, y1] = polar(cx, cy, r, gaugeAngle(f1));
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${f1 - f0 > 2 / 3 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}
type Zone = { from: number; to: number; colour: string };

function Gauge({ label, value, unit, min, max, detail, zones, onTrend }: {
  label: string; value: number | null; unit: string; min: number; max: number;
  detail?: string; zones: Zone[]; onTrend: () => void;
}) {
  const frac = (v: number) => clamp((v - min) / (max - min), 0, 1);
  const majorStep = (max - min) / 6;
  const majors = Array.from({ length: 7 }, (_, i) => min + i * majorStep);
  const minors = Array.from({ length: 31 }, (_, i) => min + i * (max - min) / 30);
  const needle = gaugeAngle(value == null ? 0 : frac(value));
  const [nx, ny] = polar(70, 70, 44, needle);
  const [tx, ty] = polar(70, 70, 12, needle + 180);
  return <section className="station-gauge inst-gauge" aria-label={label}>
    <h3><button className="metric-link" type="button" onClick={onTrend} aria-label={label + " trend"}>{label}</button></h3>
    <svg viewBox="0 0 140 140" role="img" aria-label={`${label} ${value == null ? "no data" : text(value) + " " + unit}`}>
      <defs>
        <radialGradient id={`face-${label}`} cx="42%" cy="38%">
          <stop offset="0%" stopColor="#232b33"/><stop offset="78%" stopColor="#12181e"/><stop offset="100%" stopColor="#0a0e12"/>
        </radialGradient>
        <linearGradient id={`bezel-${label}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#5a6672"/><stop offset="45%" stopColor="#242c34"/>
          <stop offset="72%" stopColor="#454f59"/><stop offset="100%" stopColor="#161c22"/>
        </linearGradient>
      </defs>
      <circle cx="70" cy="70" r="67" fill={`url(#bezel-${label})`}/>
      <circle cx="70" cy="70" r="60" fill={`url(#face-${label})`} stroke="#05080a" strokeWidth="1.5"/>
      {zones.map((z, i) => <path key={i} d={arcPath(70, 70, 53, frac(z.from), frac(z.to))}
        fill="none" stroke={z.colour} strokeWidth="5" opacity={value == null ? .35 : .95}/>)}
      {minors.map((v, i) => {
        const major = i % 5 === 0;
        const [x0, y0] = polar(70, 70, major ? 42 : 46, gaugeAngle(frac(v)));
        const [x1, y1] = polar(70, 70, 49, gaugeAngle(frac(v)));
        return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1}
          stroke={major ? "#e8edf1" : "#7d8b97"} strokeWidth={major ? 2 : 1}/>;
      })}
      {majors.map(v => {
        const [x, y] = polar(70, 70, 34, gaugeAngle(frac(v)));
        return <text key={v} x={x} y={y + 3.5} textAnchor="middle" className="inst-tick-label">
          {Number.isInteger(v) ? v : v.toFixed(1)}</text>;
      })}
      <polygon points={`${nx},${ny} ${70 + (ty - 70) * .28 - (ny - 70) * .07},${70 + (tx - 70) * .07 + (ty - 70) * .28} ${tx},${ty} ${70 + (ty - 70) * .28 + (ny - 70) * .07},${70 - (tx - 70) * .07 + (ty - 70) * .28}`}
        fill={value == null ? "#5b6771" : "#f2f5f7"} stroke="#0a0e12" strokeWidth=".6"/>
      <circle cx="70" cy="70" r="6.5" fill="#2b343d" stroke="#8b97a3" strokeWidth="1.2"/>
      <circle cx="70" cy="70" r="2.2" fill="#0d1116"/>
      <text x="70" y="103" textAnchor="middle" className="inst-unit">{unit}</text>
      {value == null && <text x="70" y="52" textAnchor="middle" className="inst-nodata">NO DATA</text>}
    </svg>
    <div className="gauge-value"><strong>{text(value)}</strong><span>{unit}</span></div>
    <div className="gauge-scale"><span>{min}</span><small>{detail || " "}</small><span>{max}</span></div>
  </section>;
}

function Attitude({ roll, pitch }: { roll: number | null; pitch: number | null }) {
  const valid = roll != null && pitch != null;
  const pxPerDeg = 1.9;
  return <section className="station-attitude inst-attitude" aria-label="Artificial horizon">
    <h3>Attitude</h3>
    <svg viewBox="0 0 200 128" role="img" aria-label={valid ? `Roll ${text(roll)} degrees, pitch ${text(pitch)} degrees` : "Attitude no data"}>
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2e6ea8"/><stop offset="100%" stopColor="#7fb2d9"/>
        </linearGradient>
        <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8a6134"/><stop offset="100%" stopColor="#4c3319"/>
        </linearGradient>
        <clipPath id="horizon-clip"><rect x="6" y="6" width="188" height="116" rx="14"/></clipPath>
      </defs>
      <rect x="2" y="2" width="196" height="124" rx="17" fill="#161c22" stroke="#454f59" strokeWidth="3"/>
      <g clipPath="url(#horizon-clip)">
        {valid ? <g transform={`translate(100 64) rotate(${-roll}) translate(0 ${clamp(pitch, -60, 60) * pxPerDeg})`}>
          <rect x="-220" y="-320" width="440" height="320" fill="url(#sky)"/>
          <rect x="-220" y="0" width="440" height="320" fill="url(#ground)"/>
          <line x1="-220" y1="0" x2="220" y2="0" stroke="#fff" strokeWidth="2.4"/>
          {[-30, -20, -10, 10, 20, 30].map(m => <g key={m} stroke="#fff" strokeWidth="1.6">
            <line x1={m % 20 === 0 ? -34 : -22} y1={-m * pxPerDeg} x2={m % 20 === 0 ? 34 : 22} y2={-m * pxPerDeg}/>
            <text x="-42" y={-m * pxPerDeg + 3.5} textAnchor="end" className="inst-ladder">{Math.abs(m)}</text>
            <text x="42" y={-m * pxPerDeg + 3.5} className="inst-ladder">{Math.abs(m)}</text>
          </g>)}
        </g> : <rect x="6" y="6" width="188" height="116" fill="#141a20"/>}
        {/* roll scale */}
        <g stroke="#e8edf1" strokeWidth="1.8">
          {[-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].map(a => {
            const [x0, y0] = polar(100, 64, a % 30 === 0 ? 50 : 54, a);
            const [x1, y1] = polar(100, 64, 58, a);
            return <line key={a} x1={x0} y1={y0} x2={x1} y2={y1}/>;
          })}
        </g>
        {valid && <polygon points="100,12 94,22 106,22" fill="#e8a33d"
          transform={`rotate(${-roll} 100 64)`}/>}
        {/* fixed aircraft symbol */}
        <g stroke="#e8a33d" strokeWidth="4" strokeLinecap="round" fill="none">
          <path d="M 52 64 L 86 64 L 94 72"/><path d="M 148 64 L 114 64 L 106 72"/>
        </g>
        <circle cx="100" cy="64" r="4" fill="#e8a33d" stroke="#14100a"/>
        {!valid && <text x="100" y="92" textAnchor="middle" className="inst-nodata">NO DATA</text>}
      </g>
    </svg>
    <div className="station-attitude-values"><span>R {roll == null ? "—" : text(roll) + "°"}</span>
      <span>P {pitch == null ? "—" : text(pitch) + "°"}</span></div>
  </section>;
}

function Heading({ yaw }: { yaw: number | null }) {
  const heading = yaw == null ? null : bearing(yaw);
  const labels: Record<number, string> = { 0: "N", 30: "03", 60: "06", 90: "E", 120: "12", 150: "15",
    180: "S", 210: "21", 240: "24", 270: "W", 300: "30", 330: "33" };
  return <section className="station-heading inst-heading" aria-label="Heading from flight controller yaw">
    <h3>Heading</h3>
    <svg viewBox="0 0 140 140" role="img" aria-label={heading == null ? "Heading no data" : `Heading ${Math.round(heading)} degrees`}>
      <circle cx="70" cy="70" r="67" fill="#242c34"/>
      <circle cx="70" cy="70" r="60" fill="#12181e" stroke="#05080a" strokeWidth="1.5"/>
      <g transform={`rotate(${heading == null ? 0 : -heading} 70 70)`} opacity={heading == null ? .4 : 1}>
        {Array.from({ length: 36 }, (_, i) => i * 10).map(a => {
          const major = a % 30 === 0;
          const [x0, y0] = polar(70, 70, major ? 47 : 52, a);
          const [x1, y1] = polar(70, 70, 57, a);
          return <line key={a} x1={x0} y1={y0} x2={x1} y2={y1}
            stroke={a === 0 ? "#e5484d" : "#c7d0d8"} strokeWidth={major ? 2.2 : 1}/>;
        })}
        {Object.entries(labels).map(([a, label]) => {
          const [x, y] = polar(70, 70, 38, Number(a));
          return <text key={a} x={x} y={y + 5} textAnchor="middle"
            className={"inst-compass" + (label.length === 1 ? " cardinal" : "")}
            transform={`rotate(${heading == null ? 0 : heading} ${x} ${y})`}>{label}</text>;
        })}
      </g>
      <polygon points="70,4 63,18 77,18" fill="#e8a33d"/>
      <path d="M 52 70 L 88 70 M 70 52 L 70 88" stroke="#e8a33d" strokeWidth="2.4" strokeLinecap="round" opacity=".85"/>
      <circle cx="70" cy="70" r="4.5" fill="#2b343d" stroke="#8b97a3"/>
      {heading == null && <text x="70" y="104" textAnchor="middle" className="inst-nodata">NO DATA</text>}
    </svg>
    <strong>{heading == null ? "—" : String(bearing(Math.round(heading))).padStart(3, "0") + "°"}</strong>
  </section>;
}

export default function FlightInstruments({ telemetry, aircraftId = "", operator = "", onReview }: {
  telemetry?: Telemetry; aircraftId?: string; operator?: string; onReview?: (point: FlightPoint | null) => void;
}) {
  const eventLog = useFlightEvents(aircraftId, telemetry);
  return <InstrumentDisplay scope={JSON.stringify([operator, aircraftId])} onReview={onReview} key={JSON.stringify([operator, aircraftId])} aircraftId={aircraftId} telemetry={telemetry} eventLog={eventLog}/>;
}

function InstrumentDisplay({ telemetry, aircraftId, eventLog, onReview, scope }: {
  telemetry?: Telemetry; aircraftId: string; scope: string; onReview?: (point: FlightPoint | null) => void; eventLog: ReturnType<typeof useFlightEvents>;
}) {
  const [display, setDisplay] = useState<"instruments" | "trends" | "events" | "recordings">("instruments");
  const [layout, setLayout] = useState(() => {
    try { return localStorage.getItem("vihanga.flight.layout") === "quick" ? "quick" : "gauges"; }
    catch { return "gauges"; }
  });
  const [metricKey, setMetricKey] = useState<FlightMetric>();
  function showTrend(key?: FlightMetric) {
    setMetricKey(key);
    setDisplay("trends");
  }
  const data = currentTelemetry(telemetry);
  const trend = useFlightTrend(data);
  const groundspeed = finite(data?.groundspeed_mps);
  const airspeed = finite(data?.airspeed_mps);
  const altitude = finite(data?.relative_alt_m);
  const climb = finite(data?.climb_mps);
  const voltage = finite(data?.voltage_v);
  const battery = finite(data?.battery_pct);
  const climbScale = Math.max(5, Math.ceil(Math.abs(climb ?? 0) / 5) * 5);
  const roll = data?.attitude_fresh ? finite(data.roll_deg) : null;
  const pitch = data?.attitude_fresh ? finite(data.pitch_deg) : null;
  const yaw = data?.attitude_fresh ? finite(data.yaw_deg) : null;
  const heartbeat = data?.heartbeat_fresh === true;
  return <section className="station-instruments" aria-label="Flight instruments from received MAVLink">
    <div className="instrument-titlebar">
      <div role="group" aria-label="Flight display">
        <button type="button" aria-pressed={display === "instruments"} onClick={() => setDisplay("instruments")}>Instruments</button>
        <button type="button" aria-pressed={display === "trends"} onClick={() => showTrend()}>Telemetry trends</button>
        <button type="button" aria-pressed={display === "events"} onClick={() => setDisplay("events")}>Events</button>
        <button type="button" aria-pressed={display === "recordings"} onClick={() => setDisplay("recordings")}>Recorder</button>
      </div>
      {display === "instruments" && <select className="instrument-layout" aria-label="Instrument layout" value={layout}
        onChange={event => {
          const next = event.target.value;
          setLayout(next);
          try { localStorage.setItem("vihanga.flight.layout", next); } catch { /* Session-only layout. */ }
        }}>
        <option value="gauges">Gauges</option><option value="quick">Quick view</option>
      </select>}
      <span className={heartbeat ? "readout-good" : "readout-bad"} title="Flight-controller heartbeat">
        <i aria-hidden="true"/> {heartbeat ? "FC HEARTBEAT" : telemetry?.status === "STALE" ? "TELEMETRY STALE" : "NO FC HEARTBEAT"}
      </span>
    </div>
    <SessionRecorder scope={scope} aircraft={aircraftId} visible={display === "recordings"}
      latest={trend.points.at(-1)} receiver={trend.source} onReview={onReview}/>
    {display === "recordings" ? null : display === "events" ? <FlightEvents aircraftId={aircraftId} {...eventLog}/> :
      display === "trends" ? <FlightTrend key={trend.source} onReview={onReview} metricKey={metricKey} aircraftId={aircraftId} {...trend}/> :
      layout === "quick" ? <QuickView now={trend.now} points={trend.points} onTrend={showTrend}
        values={{ groundspeed_mps: groundspeed, relative_alt_m: altitude, climb_mps: climb, voltage_v: voltage }}/> :
      <div className="station-gauge-grid">
        <Gauge onTrend={() => showTrend("groundspeed_mps")} label="Ground speed" value={groundspeed} min={0} max={Math.max(30, Math.ceil((groundspeed ?? 0) / 10) * 10)} unit="m/s"
          zones={[{ from: 0, to: 15, colour: "#35c759" }, { from: 15, to: 22, colour: "#f5a623" }, { from: 22, to: 999, colour: "#e5484d" }]}
          detail={airspeed == null ? "Air —" : "Air " + text(airspeed)}/>
        <Gauge onTrend={() => showTrend("climb_mps")} label="Vertical speed" value={climb} min={-climbScale} max={climbScale} unit="m/s"
          zones={[{ from: -999, to: -climbScale * .8, colour: "#e5484d" }, { from: -climbScale * .8, to: -climbScale * .4, colour: "#f5a623" }, { from: -climbScale * .4, to: climbScale * .4, colour: "#35c759" }, { from: climbScale * .4, to: climbScale * .8, colour: "#f5a623" }, { from: climbScale * .8, to: 999, colour: "#e5484d" }]}/>
        <Attitude roll={roll} pitch={pitch}/>
        <Heading yaw={yaw}/>
        <div className="station-flight-readouts">
          <section><h3><button className="metric-link" type="button" onClick={() => showTrend("relative_alt_m")}>Relative altitude</button></h3><strong>{text(altitude)} <small>m</small></strong></section>
          <section className={data?.gps_fix_type == null ? "readout-none" : data.gps_fix_type >= 3 ? "readout-ok" : "readout-warn"}><h3>GNSS</h3><strong>{data?.gps_fix_type == null ? "—" : "FIX " + data.gps_fix_type}</strong>
            <small>{data?.satellites == null ? "—" : data.satellites + " sat"}</small></section>
          <section className={battery == null ? "readout-none" : battery < 15 ? "readout-danger" : battery < 30 ? "readout-warn" : "readout-ok"}><h3><button className="metric-link" type="button" onClick={() => showTrend("voltage_v")}>Battery</button></h3><strong>{text(voltage, 2)} <small>V</small></strong>
            <small>{battery == null ? "—" : battery + "%"}</small></section>
        </div>
      </div>}
  </section>;
}
