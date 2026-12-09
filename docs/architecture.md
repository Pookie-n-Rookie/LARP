# LARP — System Architecture

## 1. Overview

LARP is a reverse proxy that learns, over time, which backend server to send each HTTP request
to. It does this by treating backend selection as a **contextual bandit problem**: each backend
is an arm, each request provides a context (backend load, latency, health), and the observed
response time is converted into a reward signal that updates a LinUCB model online.

The system is designed so that the ML component is **entirely optional at runtime**. If the
bandit is not ready, fails, or is disabled via config, a traditional routing policy (round-robin,
least-connections, or weighted-random) handles all traffic without any degradation.

---

## 2. Architecture Diagram

```mermaid
flowchart TD
    Client(["HTTP Clients\n(browsers / k6 / curl)"])

    subgraph Proxy["Reverse Proxy  (Boost.Asio)"]
        Listener["Listener\naccepts TCP connections"]
        Session["Session\nparses HTTP, relays response"]
        ConnPool["Connection Pool\nreuses backend sockets"]
    end

    subgraph Routing["Routing Engine"]
        Router["Router\ncoordinates policy + fallback"]
        PolicySelector{"Is bandit\nready?"}
        AdaptiveRouter["AdaptiveRouter\nML-driven selection"]
        FallbackPolicy["Traditional Policy\nRR / LC / WR"]
    end

    subgraph Bandit["LinUCB Agent  (Eigen)"]
        ContextBuilder["Context Builder\nassembles feature matrix"]
        LinUCB["LinUCB Agent\nselects arm by UCB score"]
        RewardCalc["Reward Calculator\nlatency + status → scalar"]
    end

    subgraph Prediction["Prediction Layer  (Eigen)"]
        FeatureExtractor["Feature Extractor\nconnections · queue · CPU · EWMA"]
        LatencyModel["Latency Model\nonline ridge regression"]
    end

    subgraph Telemetry["Telemetry Layer  (Boost.Asio timers)"]
        HealthChecker["Health Checker\nperiodic TCP/HTTP probe"]
        Collector["Metrics Collector\npolls CPU · queue · connections"]
        StatsStore["Backend Stats Store\natomic per-backend snapshot"]
    end

    Backend1["Backend 1"]
    Backend2["Backend 2"]
    BackendN["Backend N"]

    %% request path
    Client -->|TCP| Listener
    Listener --> Session
    Session -->|RequestContext| Router
    Router --> PolicySelector
    PolicySelector -->|yes| AdaptiveRouter
    PolicySelector -->|no / error| FallbackPolicy
    AdaptiveRouter --> ContextBuilder
    ContextBuilder -->|feature matrix| LinUCB
    LinUCB -->|chosen arm index| AdaptiveRouter
    AdaptiveRouter -->|BackendId| Router
    FallbackPolicy -->|BackendId| Router
    Router -->|BackendId| Session
    Session --> ConnPool
    ConnPool -->|forwarded request| Backend1
    ConnPool -->|forwarded request| Backend2
    ConnPool -->|forwarded request| BackendN

    %% response + reward path
    Backend1 & Backend2 & BackendN -->|HTTP response| Session
    Session -->|RequestOutcome\n(latency, status)| RewardCalc
    RewardCalc -->|scalar reward| LinUCB

    %% telemetry feeds
    HealthChecker -->|healthy flag| StatsStore
    Collector -->|metrics snapshot| StatsStore
    StatsStore -->|BackendMetrics| FeatureExtractor
    FeatureExtractor -->|VectorXd| ContextBuilder
    FeatureExtractor -->|VectorXd| LatencyModel
    LatencyModel -->|predicted latency| ContextBuilder
    HealthChecker -.->|probe| Backend1 & Backend2 & BackendN
    Collector -.->|poll| Backend1 & Backend2 & BackendN
```

---

## 3. Component Responsibilities

### 3.1 Reverse Proxy (proxy/)

| Class | Responsibility |
|---|---|
| `Listener` | Binds to configured address/port, accepts TCP connections, spawns one `Session` per connection. |
| `Session` | Owns the full request lifecycle: read → route → forward → relay response → record outcome. Each session is a coroutine or async state machine on the Asio strand. |
| `ConnectionPool` | Maintains a pool of idle TCP sockets per backend. Avoids per-request TCP handshake overhead. Evicts connections to backends that become unhealthy. |

**Why Boost.Asio?**
Asio's proactor model gives us non-blocking I/O on a fixed-size thread pool. For a load balancer
the dominant cost is I/O waiting, not CPU — so one thread per connection would waste memory on
tens of thousands of concurrent connections.

### 3.2 Routing Engine (routing/)

| Class | Responsibility |
|---|---|
| `IRoutingPolicy` | Pure virtual interface. Every policy — traditional or adaptive — implements `select()` and optionally `on_outcome()`. |
| `Router` | Holds a primary policy and a fallback policy. Calls `select()`, handles the case of an empty candidate list (all backends down), and dispatches `on_outcome()` after every request. |
| `RoundRobinPolicy` | Atomic counter mod N. Stateless beyond the counter. |
| `LeastConnectionsPolicy` | Reads `active_connections` from `BackendStatsStore`, picks the minimum. |
| `WeightedRandomPolicy` | Builds a weighted discrete distribution once at startup, samples it per request. |
| `AdaptiveRouter` | Wraps LinUCB. During warm-up it transparently delegates to the fallback policy. After warm-up it uses the bandit. On any exception it falls back silently. |

**Why a policy interface instead of if/else?**
Adding a new algorithm (e.g. P2C, IPVS-style) requires only implementing the interface and
registering it in config — no changes to `Router`, `Session`, or any other class.

### 3.3 Telemetry Layer (telemetry/)

| Class | Responsibility |
|---|---|
| `BackendStatsStore` | Thread-safe store. Each backend has a `BackendMetrics` struct with `std::atomic` fields so the routing hot path can read without locking. |
| `MetricsCollector` | Runs on a separate Asio timer. At each tick it queries each backend's metrics endpoint (or sidecar agent). Updates `BackendStatsStore`. |
| `HealthChecker` | Runs on a separate Asio timer. Attempts a TCP connect or GET `/health`. Flips the `healthy` atomic flag. The routing engine never selects a backend with `healthy == false`. |

**Why atomic fields instead of a mutex?**
The routing hot path reads metrics on every incoming request. A mutex would serialize all
concurrent requests through a single lock. Atomic reads are lock-free and cheap; occasional
stale reads (by a few microseconds) are acceptable for routing decisions.

### 3.4 Prediction Layer (prediction/)

| Class | Responsibility |
|---|---|
| `FeatureExtractor` | Reads `BackendMetrics` for one backend and returns a fixed-dimension `Eigen::VectorXd`. Features: `active_connections`, `queue_length`, `cpu_usage_pct`, `ewma_latency_ms`, `healthy` (as 0/1). |
| `ILatencyModel` | Interface for a model predicting response latency from a feature vector. The concrete implementation will be online ridge regression via Eigen. |

**Why a separate prediction layer?**
LinUCB already has an implicit model of expected reward per arm. The `LatencyModel` serves a
different purpose: it can predict latency for backends that have been rarely chosen (exploration
in low-traffic conditions). It also exposes a clean seam for swapping in a more complex model
later without touching the bandit code.

### 3.5 LinUCB Agent (bandit/)

| Class | Responsibility |
|---|---|
| `ContextBuilder` | Calls `FeatureExtractor` for each candidate backend and stacks the vectors into a matrix (shape: `kFeatureDim × num_candidates`). |
| `LinUCBAgent` | Implements the LinUCB-Disjoint algorithm (Li et al., 2010). Maintains per-arm `A` matrix and `b` vector. Selects the arm with the highest UCB score. Updates model on reward. |
| `RewardCalculator` | Converts `RequestOutcome` → scalar reward ∈ [0, 1]. |

---

## 4. Data Flow

### 4.1 Request Path (hot path, latency-critical)

```
Client TCP connect
  → Listener::accept()
  → Session::start()
  → Session reads HTTP request
  → Router::route(RequestContext)
      → AdaptiveRouter::select(ctx, healthy_candidates)
          → ContextBuilder::build(candidates)        // read StatsStore
          → LinUCBAgent::select_arm(context_matrix)  // O(d²) per arm
          → returns BackendId
      [fallback: RoundRobinPolicy::select()]
  → Session forwards to backend via ConnectionPool
  → Session relays backend response to client
  → Session records RequestOutcome
  → Router::record_outcome(outcome)
      → RewardCalculator::compute(outcome)           // O(1)
      → LinUCBAgent::update(arm, context, reward)    // O(d²)
```

The hot path runs entirely in the Asio thread pool. The LinUCB `select_arm` is O(d²) per arm
where d = `kFeatureDim` = 5. With 10 backends that is 10 × 25 = 250 floating-point operations —
nanoseconds, not microseconds.

### 4.2 Telemetry Path (background, timer-driven)

```
Every health_check_interval_ms:
  HealthChecker probes each backend
  → sets StatsStore.healthy[backend]

Every metrics_poll_interval_ms:
  MetricsCollector polls each backend
  → updates StatsStore: active_connections, queue_length, cpu_usage_pct, ewma_latency_ms
```

---

## 5. Reward Function Design

### 5.1 Goal

The reward must reflect what we actually want to optimise: **fast, successful responses**. It
must be bounded in [0, 1] so the LinUCB updates remain numerically stable.

### 5.2 Formula

```
timeout or 5xx status  →  reward = 0.0

otherwise:
  latency_ratio = latency_ms / target_latency_ms
  reward = exp(-latency_ratio)
```

`exp(-x)` has the properties we need:
- `exp(0)` = 1.0 when latency = 0 (theoretical perfect response).
- `exp(-1)` ≈ 0.37 when latency = target_latency_ms (acceptable, not great).
- `exp(-3)` ≈ 0.05 when latency = 3× target (very slow, nearly zero reward).
- Always in (0, 1], never negative.

### 5.3 Edge Cases

| Scenario | Handling |
|---|---|
| Backend returns 5xx | reward = 0. The arm's b vector stops accumulating positive signal. |
| Request times out | reward = 0. The connection pool also evicts the socket. |
| Backend is unhealthy | Never enters the candidate list. Never selected. |
| All backends unhealthy | `Router::route()` returns `nullopt`. Session responds 503. |
| Bandit not yet ready (warm-up) | `AdaptiveRouter` delegates to fallback policy transparently. |
| Exception in bandit code | `AdaptiveRouter::select()` catches, logs, delegates to fallback. |
| `target_latency_ms` = 0 (misconfiguration) | RewardCalculator clamps to minimum 1 ms to avoid division by zero. |
| Backend latency is exactly 0 ms | Clamped to 0.1 ms (sub-millisecond responses are real but we don't want reward = 1.0 for local loopback). |

---

## 6. LinUCB — Algorithm Detail

**LinUCB-Disjoint** (one independent model per arm):

For arm `a` with context vector `x` (d-dimensional):
```
UCB_a = x^T θ_a  +  α √(x^T A_a⁻¹ x)
```
Where:
- `A_a` = `I_d + Σ x_t x_t^T`  (d×d, starts as identity)
- `b_a` = `Σ r_t x_t`  (d-vector, starts as zero)
- `θ_a` = `A_a⁻¹ b_a`  (ridge regression estimate)
- `α` = exploration parameter (config: `bandit.alpha`, default 1.0)

**Update on observed reward `r`:**
```
A_a  ←  A_a + x x^T
b_a  ←  b_a + r x
```

**Why disjoint?**
Each backend has its own characteristics. A backend on a faster machine should not share its
model weights with a slower backend. Disjoint LinUCB keeps arm models independent.

**Why not a neural network?**
LinUCB has a closed-form update, no gradient descent, no learning rate tuning, and converges
quickly with a small number of arms and features. It is interpretable, fast, and appropriate
for this problem size.

---

## 7. Fallback and Safety Mechanisms

```
Primary path:    AdaptiveRouter  → LinUCB
Fallback level 1: AdaptiveRouter catches exception → RoundRobin (or config-chosen policy)
Fallback level 2: Router gets nullopt from policy → 503 to client
Fallback level 3: HealthChecker marks backend unhealthy → excluded from all policies
```

The fallback chain is a **hard compile-time guarantee** via the `IRoutingPolicy` interface:
any policy that returns `nullopt` is handled identically, so the Router never reaches undefined
state.

**Warm-up period:**
`LinUCBAgent::is_ready()` returns false until `warmup_requests` (config) have been processed.
During warm-up, `AdaptiveRouter` calls the injected fallback policy, ensuring traffic is spread
across all backends before the bandit starts exploiting.

---

## 8. Traditional Policies as Baselines

LARP will record per-policy metrics so the adaptive algorithm can be compared against
baselines under the same traffic load:

| Policy | When useful |
|---|---|
| `RoundRobinPolicy` | Uniform, homogeneous backends. Zero overhead. |
| `LeastConnectionsPolicy` | Backends with variable processing time. Accurate with live connection counts. |
| `WeightedRandomPolicy` | Heterogeneous backends (different CPU/RAM). Weights set in config. |
| `AdaptiveRouter` | Variable backend performance, changing load patterns. |

The router can be switched at runtime (or at startup via config) without restarting or
recompiling.

---

## 9. Dependency Graph

No circular dependencies. The DAG flows in one direction:

```
proxy
  └─ routing
       ├─ bandit
       │    ├─ prediction
       │    │    └─ telemetry
       │    │         └─ common
       │    └─ common
       └─ telemetry
            └─ common
```

Headers in `include/larp/<module>/` enforce this — a module may only include headers from
modules below it in the DAG.

---

## 10. What Is NOT in Phase 1

The following are explicitly deferred:

- Any HTTP parsing (Boost.Beast or manual).
- Asio io_context wiring.
- Actual LinUCB matrix arithmetic.
- Online ridge regression implementation.
- JSON config loading.
- Metrics polling protocol (sidecar vs. HTTP endpoint vs. shared memory).
- Benchmarking against actual backends.
- TLS / HTTPS support.

Phase 1 is: directory structure, header skeletons, build system wiring, and this document.
