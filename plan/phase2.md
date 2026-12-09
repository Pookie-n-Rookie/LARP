# Phase 2 — Baseline Proxy

A fully working load balancer with traditional routing policies and backend health monitoring. No ML. This phase is independently shippable.

Build order: common → telemetry → routing (traditional only) → proxy

## Components

### common

| Component | Why needed | Cuttable |
|---|---|---|
| `BackendId` | Type-safe index. Prevents passing raw ints across layer boundaries. | No |
| `RequestContext` | Carries method, path, headers from proxy to routing. Routing policies may inspect path. | No |
| `RequestOutcome` | Carries backend id, latency ms, status code back for reward and logging. | No |
| `BackendMetrics` | Snapshot of backend runtime state. Used by telemetry, prediction, routing. | No |

### telemetry

| Component | Why needed | Cuttable |
|---|---|---|
| `BackendStatsStore` | Central store for all backend metrics. `std::atomic` fields for lock-free hot-path reads. | No |
| `HealthChecker` | TCP probe on interval. Marks backend healthy/unhealthy. Without this, dead backends receive traffic. | No |
| `MetricsCollector` | HTTP poll on interval. Writes CPU, connections, queue depth, EWMA latency to store. Feeds the prediction layer later. | No — telemetry without metrics is just health checking |

### routing (traditional only — no bandit yet)

| Component | Why needed | Cuttable |
|---|---|---|
| `IRoutingPolicy` | Interface. Enables swapping policies without changing proxy code. Essential for phase 4 benchmarks. | No |
| `Router` | Dispatches to configured policy. Filters unhealthy backends first. Returns 503 if none available. | No |
| `RoundRobinPolicy` | Atomic counter mod N. Zero overhead. Baseline for all benchmarks. | No |
| `LeastConnectionsPolicy` | Picks backend with fewest active connections. Better than RR for variable-duration requests. One atomic read per backend. | Yes — cut if timeline is tight |
| `WeightedRandomPolicy` | Weighted sampling. Useful for heterogeneous backends. | Yes — cut if all backends are identical |
| `AdaptiveRouter` stub | Shell only in phase 2. Always delegates to fallback. Needed so the proxy compiles end-to-end. | No — needed for compile |

### proxy

| Component | Why needed | Cuttable |
|---|---|---|
| `Listener` | Binds port, accepts TCP, spawns sessions. Entry point of the system. | No |
| `Session` | Owns full request lifecycle: read → route → forward → relay → record. | No |
| `ConnectionPool` | Reuses idle sockets per backend. Without this, every request pays TCP handshake cost. Critical for latency. | No |

## Test Cases

### common
| Test | What it verifies |
|---|---|
| `BackendMetrics default values` | Zero-initialized, healthy=false by default |
| `RequestOutcome captures latency and status` | Fields survive construction correctly |

### telemetry
| Test | What it verifies |
|---|---|
| `StatsStore atomic write then read` | Written value is immediately visible across threads |
| `StatsStore marks backend unhealthy` | healthy flag flips to false on health checker signal |
| `HealthChecker marks unhealthy after failed probe` | Backend with closed port becomes unhealthy within one interval |
| `HealthChecker marks healthy after recovery` | Backend that recovers is re-marked healthy |
| `MetricsCollector updates connections field` | Poll result is reflected in StatsStore |

### routing
| Test | What it verifies |
|---|---|
| `RoundRobin distributes N requests across N backends evenly` | Each backend gets exactly N/backends requests |
| `RoundRobin skips unhealthy backends` | Unhealthy backend receives zero requests |
| `LeastConnections picks backend with fewest connections` | Backend with count=0 wins over backend with count=5 |
| `LeastConnections breaks ties deterministically` | Stable output on equal connection counts |
| `WeightedRandom distribution matches configured weights` | Over 10000 samples, distribution within 2% of weights |
| `Router returns 503 when no healthy backends` | Empty candidate list → 503 outcome |
| `Router falls back on policy exception` | Exception in select() → fallback policy used |

### proxy
| Test | What it verifies |
|---|---|
| `ConnectionPool returns existing socket for known backend` | Same socket reused on second acquire |
| `ConnectionPool creates new socket for new backend` | First acquire opens connection |
| `ConnectionPool evicts socket after backend marked unhealthy` | Stale socket removed from pool |
| `Session reads full HTTP request before routing` | Partial reads handled correctly |
| `Session relays backend response to client` | Response bytes match what backend sent |

## What Phase 2 Delivers

A production-capable traditional load balancer. Can be deployed and load tested with k6 against the three backends in `config/larp.json`. All subsequent phases add intelligence on top of this working base.
