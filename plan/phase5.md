# Phase 5 — Observability and Evaluation

Expose internal state to Grafana. Prove the bandit works via regret curves and load tests. This phase turns the project from a working system into a demonstrable one.

## Components

### Prometheus Metrics Endpoint

A `/metrics` HTTP endpoint served on a separate port (default 9090). Serializes `BackendStatsStore` and bandit state in Prometheus text exposition format. Prometheus scrapes it every 15s. Grafana reads from Prometheus.

**Lives in:** `telemetry/` — it's a read-only view of the stats store.

**Why a separate port:** Keeps metrics traffic off the proxy port. Standard practice.

**Is it cuttable:** No. Without this Grafana has nothing to read.

**Metrics to expose:**

| Metric | Type | Description |
|---|---|---|
| `larp_backend_latency_ms{backend}` | Gauge | EWMA latency per backend |
| `larp_backend_connections{backend}` | Gauge | Active connections per backend |
| `larp_backend_cpu_pct{backend}` | Gauge | CPU usage per backend |
| `larp_backend_healthy{backend}` | Gauge | 1 if healthy, 0 if not |
| `larp_bandit_arm_pulls_total{backend}` | Counter | Total times each arm selected |
| `larp_bandit_reward_avg{backend}` | Gauge | Running average reward per arm |
| `larp_bandit_regret_cumulative` | Gauge | Cumulative regret across all requests |
| `larp_requests_total` | Counter | Total requests proxied |
| `larp_requests_errors_total` | Counter | Total 5xx or timeout responses |

**Dependency:** No new library needed. Prometheus text format is plain text, writable with `std::ostringstream`. Served over Boost.Asio on a timer loop.

### Grafana Setup

Config-as-code dashboard in `scripts/grafana/`. Not a deliverable of the C++ build — just a JSON dashboard file and a `docker-compose.yml` that spins up Prometheus + Grafana pointed at the running LARP process.

**Is it cuttable:** Yes for the build, no for the demo. You need this to show the system learning in real time.

### Google Benchmark Targets

| Target | What it benchmarks |
|---|---|
| `bench_routing` | RoundRobin vs LeastConnections vs WeightedRandom vs AdaptiveRouter — requests per second, latency percentiles |
| `bench_bandit` | LinUCB select() cost, update() cost as function of number of arms and feature dimension |
| `bench_feature` | FeatureExtractor throughput — how fast can we build context vectors |

**Why these three:** They cover the three hot paths — routing decision, bandit math, and feature extraction. The bandit bench directly validates that O(d²) overhead is negligible at d=5.

### k6 Load Tests

Already have `scripts/k6/basic_load.js`. Extend with:

| Script | What it tests |
|---|---|
| `basic_load.js` | Ramp to 100 VUs, steady state, verify p95 < 500ms and error rate < 1% |
| `backend_failure.js` | Kill one backend mid-test, verify LARP routes around it within N seconds |
| `regime_change.js` | Artificially slow one backend mid-test, verify traffic shifts away |

`regime_change.js` is the most important — it's the visual proof that the bandit is working.

### Regret Curve Analysis

After a load test run, export regret data from `/metrics` and plot:
- Cumulative regret vs time for LinUCB
- Cumulative regret vs time for RoundRobin (oracle comparison)
- Cumulative regret vs time for Thompson Sampling

If LinUCB's regret curve flattens while RoundRobin's grows linearly, the bandit is demonstrably learning. This plot is the single most compelling output of the project.

## Test Cases

### Metrics Endpoint
| Test | What it verifies |
|---|---|
| `Endpoint responds on configured port` | /metrics returns 200 |
| `Response is valid Prometheus text format` | Each line follows `metric{label="v"} value` format |
| `All configured backends appear in output` | No backend omitted |
| `Counters only increase` | arm_pulls_total never decreases between scrapes |

### Benchmarks (validation not testing)
| Benchmark | Acceptable threshold |
|---|---|
| `RoundRobin select()` | < 100ns per call |
| `LinUCB select()` | < 10µs per call at d=5, N=3 arms |
| `LinUCB update()` | < 10µs per call |
| `FeatureExtractor` | < 1µs per backend |

### k6 Thresholds
| Scenario | Pass condition |
|---|---|
| `basic_load` | p95 latency < 500ms, error rate < 1% at 100 VUs |
| `backend_failure` | Traffic fully rerouted within 2× health check interval |
| `regime_change` | Degraded backend arm pull share drops > 30% within 500 requests |

## What Phase 5 Delivers

A demonstrable system. You can show:
1. Live Grafana dashboard with reward and regret metrics updating in real time
2. Benchmark numbers proving the bandit overhead is negligible
3. A regret curve proving the system learns
4. A load test showing automatic rerouting around a failed or degraded backend

This is the complete project.
