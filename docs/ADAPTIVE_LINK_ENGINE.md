# Adaptive Link Engine — v1 research increment

Scope: read-only telemetry recommendation in the browser, not aircraft control,
automatic failover, or a claim of field-qualified communication resilience.

The observer consumes the independent server primary/backup snapshots and the
browser USB snapshot. It requires matching configured FC SYSID (not cryptographic
identity), LIVE status, fresh heartbeat and attitude, finite nonnegative reported
packet age, and observed advancement of the received-frame counter. Unknown or
stagnant evidence makes a receiver ineligible. Counter rollback, transport/identity
change and long observation gaps require requalification. The primary identity
must be known even if its telemetry is stale. An absent primary blocks comparison.

The effective age proxy is receiver-reported last-packet age plus elapsed local
monotonic time since the latest report. It is not synchronized source age of
information or one-way network delay; the transport delay before receipt is
unmeasured. Frozen counters are independently expired. The availability term is
an exponential moving average of eligibility sampled by the browser, with a
5-second time constant. No claim of packet-loss percentage, network jitter or RF
quality is made.

Score (0–100, not a probability): 70% normalized age headroom (2.5 s limit),
30% recent eligible-observation fraction. Candidates require 750 ms continuous
eligibility and observed progress. When the selected receiver is ineligible, a
qualified alternate is recommended immediately. While the selected receiver is
eligible, an alternate must sustain a 12-point advantage for 1.5 s. No eligible
alternate means abstain. All thresholds are initial design parameters, not
optimized or measured performance guarantees. The policy is advisory even for
administrators. Existing manual connection selection remains unchanged.

The compact advisory lives in expanded Link Monitor. It uses the raw separate
receiver snapshots, rather than copying the active receiver's projection into
the standby. It performs no API mutations, serial writes or MAVLink commands.

Tests cover stale and frozen observations, counter reset, source change, missing
or mismatched identities, partial evidence, warmup, hysteresis, and browser USB.
These are deterministic unit cases, not physical benchmarks.

Next: collect independently timestamped receiver traces, distinguish per-message
freshness and real loss/latency, compare against fixed-primary and first-healthy
baselines using the same traces, quantify abstention and switch count, and tune
on held-out conditions. A separate opt-in monitoring-only automatic selector
requires explicit multi-operator/session ownership, race protection, source
epoch and track/history reconciliation, and physical acceptance. No actuation
authority is introduced by this work.
