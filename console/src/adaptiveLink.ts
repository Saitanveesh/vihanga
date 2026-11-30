import type { Telemetry } from "./api";

export type LinkId = "PRIMARY" | "BACKUP" | "BROWSER_USB";
export const LINK_IDS: LinkId[] = ["PRIMARY", "BACKUP", "BROWSER_USB"];
export const POLICY = Object.freeze({ maxAge: 2500, maxTickGap: 1500, warmup: 750,
  margin: 12, dwell: 1500, availabilityTau: 5000 });
export interface Observation {
  transport: string; sysid: number | null; status: string; heartbeat: boolean;
  attitude: boolean; age: number | null; frames: number | null;
}
export interface Assessment {
  id: LinkId; eligible: boolean; ready: boolean; age: number | null;
  score: number | null; availability: number; reason: string;
}
export interface Decision {
  active: LinkId; recommended: LinkId | null; reason: "KEEP" | "WARMING" |
    "NO_ELIGIBLE_LINK" | "ACTIVE_UNAVAILABLE" | "QUALITY_ADVANTAGE" | "HYSTERESIS";
  links: Assessment[];
}
type Track = { sample: Observation; receipt: number; advance: number; progressed: boolean;
  availability: number; eligibleSince: number | null };
const validId = (n: unknown): n is number => typeof n === "number" &&
  Number.isInteger(n) && n >= 1 && n <= 254;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const counter = (n: unknown): n is number => finite(n) && Number.isSafeInteger(n);

export function serverObservation(t: Telemetry | undefined, id: "PRIMARY" | "BACKUP"): Observation | null {
  if (!t) return null;
  const k = id === "PRIMARY" ? "primary" : "backup";
  const transport = t[`${k}_transport`];
  if (!transport) return null;
  return { transport, sysid: t[`${k}_system_id`] ?? null,
    status: t[`${k}_status`] ?? "UNKNOWN", heartbeat: t[`${k}_heartbeat_fresh`] === true,
    attitude: t[`${k}_attitude_fresh`] === true, age: t[`${k}_age_ms`] ?? null,
    frames: t[`${k}_frames_total`] ?? null };
}
export function browserObservation(t: Telemetry | null | undefined): Observation | null {
  if (!t || t.transport !== "BROWSER_SERIAL_READ_ONLY") return null;
  return {transport:t.transport, sysid:t.backup_system_id ?? null, status:t.status,
    heartbeat:t.heartbeat_fresh, attitude:t.attitude_fresh, age:t.age_ms, frames:t.frames_total};
}

/** Pure observation-only policy. No I/O, timers, commands, or selection side effects. */
export class AdaptiveLinkEngine {
  private tracks = new Map<LinkId, Track>();
  private lastTick: number | null = null;
  private active: LinkId | null = null;
  private candidate: {id: LinkId; since: number} | null = null;

  observe(id: LinkId, sample: Observation | null, now: number) {
    if (!finite(now)) return;
    if (!sample) { this.tracks.delete(id); if (this.candidate?.id === id) this.candidate = null; return; }
    const old = this.tracks.get(id);
    if (old && now < old.receipt) return;
    const reset = !old || old.sample.transport !== sample.transport || old.sample.sysid !== sample.sysid ||
      !counter(old.sample.frames) || !counter(sample.frames) || sample.frames < old.sample.frames ||
      now - old.receipt > POLICY.maxAge;
    if (reset || !old) {
      this.tracks.set(id, {sample, receipt:now, advance:now, progressed:false, availability:0, eligibleSince:null});
      if (this.candidate?.id === id) this.candidate = null;
      return;
    }
    if (counter(sample.frames) && counter(old.sample.frames) && sample.frames > old.sample.frames) {
      old.advance = now; old.progressed = true;
    }
    old.sample = sample; old.receipt = now;
  }

  evaluate(active: LinkId, now: number): Decision {
    if (!finite(now) || (this.lastTick !== null && now < this.lastTick)) {
      return {active, recommended:null, reason:"NO_ELIGIBLE_LINK", links:[]};
    }
    const gap = this.lastTick === null ? 0 : now - this.lastTick;
    this.lastTick = now;
    if (gap > POLICY.maxTickGap) {
      // Suspended browser / unobserved time is not evidence of continuity.
      for (const track of this.tracks.values()) {
        track.progressed = false; track.eligibleSince = null; track.availability = 0;
      }
      this.candidate = null;
    }
    if (active !== this.active) { this.active = active; this.candidate = null; }
    const expected = this.tracks.get("PRIMARY")?.sample.sysid;
    const links = LINK_IDS.map((id): Assessment => {
      const t = this.tracks.get(id);
      if (!t) return {id, eligible:false, ready:false, age:null, score:null, availability:0, reason:"Not configured"};
      const s = t.sample;
      const age = finite(s.age) ? s.age + Math.max(0, now - t.receipt) : null;
      const identity = validId(expected) && validId(s.sysid) && s.sysid === expected;
      const eligible = identity && s.status === "LIVE" && s.heartbeat === true && s.attitude === true &&
        age !== null && age <= POLICY.maxAge && now - t.receipt <= POLICY.maxAge &&
        counter(s.frames) && s.frames > 0 && now - t.advance <= POLICY.maxAge && t.progressed;
      if (eligible) t.eligibleSince ??= now; else t.eligibleSince = null;
      const alpha = 1 - Math.exp(-Math.min(gap, POLICY.maxTickGap) / POLICY.availabilityTau);
      t.availability += alpha * ((eligible ? 1 : 0) - t.availability);
      const score = eligible && age !== null ? 100 * (.7 * (1 - age / POLICY.maxAge) + .3 * t.availability) : null;
      return {id, eligible, ready:eligible && t.eligibleSince !== null && now - t.eligibleSince >= POLICY.warmup,
        age, score, availability:t.availability, reason:!identity ? "FC system ID unknown or different" :
          !eligible ? "Fresh FC evidence or frame progress unavailable" : "Fresh observed telemetry"};
    });
    const current = links.find(l => l.id === active)!;
    const best = links.filter(l => l.id !== active && l.ready)
      .sort((a,b) => b.score! - a.score! || LINK_IDS.indexOf(a.id) - LINK_IDS.indexOf(b.id))[0];
    const result = (recommended: LinkId | null, reason: Decision["reason"]): Decision =>
      ({active, recommended, reason, links});
    if (!current.eligible) {
      this.candidate = null;
      return best ? result(best.id, "ACTIVE_UNAVAILABLE") :
        result(null, links.some(l => l.eligible) ? "WARMING" : "NO_ELIGIBLE_LINK");
    }
    if (!best || best.score! - current.score! < POLICY.margin) {
      this.candidate = null; return result(null, "KEEP");
    }
    if (this.candidate?.id !== best.id) this.candidate = {id:best.id, since:now};
    return now - this.candidate.since >= POLICY.dwell
      ? result(best.id, "QUALITY_ADVANTAGE") : result(null, "HYSTERESIS");
  }
}
