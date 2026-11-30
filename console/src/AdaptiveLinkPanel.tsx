import { useEffect, useMemo, useRef, useState } from "react";
import type { Telemetry } from "./api";
import { AdaptiveLinkEngine, browserObservation, serverObservation, type Decision, type LinkId } from "./adaptiveLink";
const labels: Record<LinkId,string> = {PRIMARY:"Primary",BACKUP:"Server backup",BROWSER_USB:"This PC USB"};
const reasons: Record<Decision["reason"],string> = {
  KEEP:"Keep selected receiver", WARMING:"Waiting for continuous evidence",
  NO_ELIGIBLE_LINK:"No eligible receiver", ACTIVE_UNAVAILABLE:"Selected receiver unavailable",
  QUALITY_ADVANTAGE:"Sustained freshness advantage", HYSTERESIS:"Checking sustained advantage"
};
export function useAdaptiveLink(aircraftId: string, server?: Telemetry, browser?: Telemetry | null, browserActive = false) {
  const engine = useMemo(() => new AdaptiveLinkEngine(), [aircraftId]);
  const selected: LinkId = browserActive && browser?.vehicle_id === aircraftId ? "BROWSER_USB" :
    server?.active_source === "BACKUP" ? "BACKUP" : "PRIMARY";
  const active = useRef(selected);
  const [state, setState] = useState<{engine:AdaptiveLinkEngine; decision:Decision} | null>(null);
  useEffect(() => { active.current = selected; }, [selected]);
  useEffect(() => {
    const now = performance.now();
    const sample = server?.vehicle_id === aircraftId ? server : undefined;
    engine.observe("PRIMARY", serverObservation(sample,"PRIMARY"), now);
    engine.observe("BACKUP", serverObservation(sample,"BACKUP"), now);
  }, [engine, aircraftId, server]);
  useEffect(() => {
    engine.observe("BROWSER_USB", browserObservation(browser?.vehicle_id === aircraftId ? browser : null), performance.now());
  }, [engine, aircraftId, browser]);
  useEffect(() => {
    if (!aircraftId) return;
    const tick = () => setState({engine, decision:engine.evaluate(active.current, performance.now())});
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [engine, aircraftId]);
  return state?.engine === engine && state.decision.active === selected ? state.decision : null;
}

export default function AdaptiveLinkPanel({decision}:{decision:Decision | null}) {
  return <section className="network-watch-block" aria-label="Adaptive link advisory">
    <div><strong>ADAPTIVE LINK</strong><small>ADVISORY</small></div>
    {decision ? <>
      <dl>
        <div><dt>Selected</dt><dd>{labels[decision.active]}</dd></div>
        <div><dt>Recommendation</dt><dd>{decision.recommended ? labels[decision.recommended] : "No change"}</dd></div>
        {decision.links.filter(link => link.reason !== "Not configured").map(link =>
          <div key={link.id} title={link.reason}><dt>{labels[link.id]} score</dt>
            <dd>{link.score === null ? "Ineligible" : link.score.toFixed(0) + "/100"}{link.eligible && !link.ready ? " (warming)" : ""}</dd></div>)}
      </dl>
      <p>{reasons[decision.reason]}. {decision.recommended ? "Review in Connections before selecting." : ""}</p>
    </> : <p>Waiting for receiver observations.</p>}
    <p>Score uses receiver-reported packet age and observed freshness. It is not RF strength or end-to-end latency. No automatic source change.</p>
  </section>;
}
