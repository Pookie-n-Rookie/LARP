# LARP — System Architecture

LARP is a reverse proxy that treats backend selection as a **contextual bandit problem**.
Each request's routing decision is made by a LinUCB agent, updated online from observed
latency and status. If the ML component is unavailable, a traditional policy handles traffic
with no degradation.

---

## Layer Connections

High-level view of how the five layers interact.

```mermaid
flowchart TD
    Client(["HTTP Clients"])
    Backends(["Backend Servers"])

    Proxy["Proxy Layer"]
    Routing["Routing Engine"]
    Bandit["Bandit Layer"]
    Prediction["Prediction Layer"]
    Telemetry["Telemetry Layer"]

    Client -->|HTTP| Proxy
    Proxy -->|forward| Backends
    Backends -->|response| Proxy
    Proxy -->|RequestContext| Routing
    Routing -->|BackendId| Proxy
    Routing -->|arm select| Bandit
    Bandit -->|arm index| Routing
    Bandit -->|query features| Prediction
    Prediction -->|read metrics| Telemetry
    Telemetry -.->|probe and poll| Backends
```

---

## Layer 1 — Proxy

Accepts client connections, forwards requests, relays responses, records outcomes.

```mermaid
flowchart LR
    Client(["HTTP Client"])
    Listener["Listener"]
    Session["Session"]
    ConnPool["Connection Pool"]
    Router(["Routing Engine"])
    Backend(["Backend Server"])

    Client -->|TCP| Listener
    Listener -->|spawns| Session
    Session -->|RequestContext| Router
    Router -->|BackendId| Session
    Session -->|acquire socket| ConnPool
    ConnPool -->|socket| Session
    Session -->|HTTP| Backend
    Backend -->|response| Session
    Session -->|relay| Client
    Session -->|RequestOutcome| Router
```

| Class | Role |
|---|---|
| `Listener` | Binds to configured port, accepts TCP connections, spawns one `Session` per connection. |
| `Session` | Owns the full request lifecycle: read → route → forward → relay → record outcome. |
| `ConnectionPool` | Reuses idle sockets per backend. Evicts sockets to unhealthy backends. |

---

## Layer 2 — Routing Engine

Selects a backend for each request using the configured policy.

```mermaid
flowchart TD
    Request["Incoming Request"]
    Router["Router"]
    CheckH{"Healthy backends?"}
    Err["503 Unavailable"]
    CheckB{"Bandit ready?"}
    FP["Traditional Policy"]
    AR["Adaptive Router"]
    CB["Context Builder"]
    UCB["LinUCB Agent"]
    Result["Selected BackendId"]

    Request --> Router
    Router --> CheckH
    CheckH -->|none| Err
    CheckH -->|some| CheckB
    CheckB -->|no - warm-up| FP
    CheckB -->|exception| FP
    CheckB -->|yes| AR
    AR --> CB
    CB -->|feature matrix| UCB
    UCB -->|arm index| AR
    AR --> Result
    FP --> Result
```

| Class | Role |
|---|---|
| `IRoutingPolicy` | Interface every policy implements: `select()` and `on_outcome()`. |
| `Router` | Dispatches to primary policy, falls back on exception or empty candidate list. |
| `RoundRobinPolicy` | Atomic counter mod N. |
| `LeastConnectionsPolicy` | Picks backend with lowest `active_connections`. |
| `WeightedRandomPolicy` | Samples a weighted distribution by configured backend weight. |
| `AdaptiveRouter` | Delegates to LinUCB when ready; delegates to fallback otherwise. |

---

## Layer 3 — Telemetry

Monitors backend health and metrics, keeps the Stats Store current.

```mermaid
flowchart TD
    subgraph Backends["Backend Servers"]
        B1["Backend 1"]
        B2["Backend 2"]
        BN["Backend N"]
    end

    HC["Health Checker"]
    Col["Metrics Collector"]
    Store["Stats Store"]
    FE(["Feature Extractor"])

    HC -.->|TCP probe| B1
    HC -.->|TCP probe| B2
    HC -.->|TCP probe| BN
    Col -.->|HTTP poll| B1
    Col -.->|HTTP poll| B2
    Col -.->|HTTP poll| BN
    HC -->|healthy flag| Store
    Col -->|metrics snapshot| Store
    Store -->|BackendMetrics| FE
```

| Class | Role |
|---|---|
| `BackendStatsStore` | Per-backend `std::atomic` fields — lock-free reads on the routing hot path. |
| `MetricsCollector` | Asio timer loop, polls each backend for CPU, connections, queue depth, latency. |
| `HealthChecker` | Asio timer loop, TCP/HTTP probe, flips the `healthy` flag in the store. |

---

## Layer 4 — Prediction and Bandit

Builds context vectors, selects an arm via LinUCB, computes and feeds back reward.

```mermaid
flowchart TD
    Store["Stats Store"]
    FE["Feature Extractor"]
    LM["Latency Model"]
    CB["Context Builder"]
    Agent["LinUCB Agent"]
    RC["Reward Calculator"]
    Outcome["Request Outcome"]

    Store -->|BackendMetrics| FE
    FE -->|feature vector| LM
    FE -->|feature vector| CB
    LM -->|predicted latency| CB
    CB -->|context matrix| Agent
    Agent -->|arm index| Routing(["Routing Engine"])
    Routing -->|completed request| Outcome
    Outcome -->|latency and status| RC
    RC -->|reward| Agent
```

| Class | Role |
|---|---|
| `FeatureExtractor` | Reads `BackendMetrics`, returns a `kFeatureDim`-dimensional `Eigen::VectorXd`. |
| `ILatencyModel` | Interface for online latency prediction (concrete: ridge regression via Eigen). |
| `ContextBuilder` | Stacks per-backend feature vectors into a matrix for LinUCB. |
| `LinUCBAgent` | Maintains per-arm A matrix and b vector, selects by UCB score, updates on reward. |
| `RewardCalculator` | Converts `RequestOutcome` to scalar reward ∈ [0, 1]. |

---

## Reward Function

$$r = \begin{cases} 0 & \text{if timeout or 5xx} \\ e^{-\lambda} & \text{otherwise} \end{cases}
\qquad \lambda = \frac{\text{latency\_ms}}{\text{target\_latency\_ms}}$$

| Scenario | Reward |
|---|---|
| Timeout | 0.0 — socket evicted from pool |
| 5xx status | 0.0 — arm accumulates no positive signal |
| latency = target | $e^{-1} \approx 0.37$ |
| latency = 3× target | $e^{-3} \approx 0.05$ |
| `target_latency_ms` = 0 | clamped to 1 ms to avoid division by zero |
| latency = 0 ms | clamped to 0.1 ms to avoid reward = 1.0 on loopback |

---

## LinUCB Algorithm

For arm $a$ with context vector $x \in \mathbb{R}^d$:

$$\text{UCB}_a = x^\top \theta_a + \alpha \sqrt{x^\top A_a^{-1} x}$$

| Symbol | Definition |
|---|---|
| $A_a$ | $I_d + \sum_t x_t x_t^\top$ — d×d, initialised to identity |
| $b_a$ | $\sum_t r_t x_t$ — d-vector, initialised to zero |
| $\theta_a$ | $A_a^{-1} b_a$ — ridge regression estimate |
| $\alpha$ | Exploration parameter — `bandit.alpha` in config (default 1.0) |

**Update on reward $r$:**

$$A_a \leftarrow A_a + x x^\top \qquad b_a \leftarrow b_a + r x$$

---

## Fallback Chain

```
1. AdaptiveRouter   →  LinUCB (normal path)
2. AdaptiveRouter   →  Traditional Policy (exception or warm-up)
3. Router           →  503 (no healthy backends)
4. HealthChecker    →  marks backend unhealthy (excluded from all policies)
```

Warm-up: `LinUCBAgent::is_ready()` returns false until `bandit.warmup_requests` have been
processed. All traffic routes through the traditional policy during this period.

---

## Module Dependency Graph

```mermaid
flowchart TD
    proxy --> routing
    routing --> bandit
    routing --> telemetry
    bandit --> prediction
    bandit --> common
    prediction --> telemetry
    prediction --> common
    telemetry --> common
```

No circular dependencies. A module may only include headers from modules below it.

---

## Policy Comparison

| Policy | Best for | Overhead |
|---|---|---|
| `RoundRobinPolicy` | Homogeneous backends, uniform load | Zero |
| `LeastConnectionsPolicy` | Variable request duration | One atomic read per backend |
| `WeightedRandomPolicy` | Heterogeneous hardware | One RNG sample |
| `AdaptiveRouter` | Variable and changing backend performance | O(d²) per arm |
