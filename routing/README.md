# Layer 2 — Routing Engine

Selects a backend for each request using the configured policy. Falls back to a traditional policy during bandit warm-up or on exception.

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

## Fallback Chain

```
1. AdaptiveRouter   →  LinUCB (normal path)
2. AdaptiveRouter   →  Traditional Policy (exception or warm-up)
3. Router           →  503 (no healthy backends)
```

Warm-up: `LinUCBAgent::is_ready()` returns false until `bandit.warmup_requests` have been processed.

## Structure

```
routing/
├── include/
│   ├── router.hpp
│   ├── policy.hpp
│   ├── round_robin.hpp
│   ├── least_connections.hpp
│   ├── weighted_random.hpp
│   └── adaptive_router.hpp
└── src/
    ├── router.cpp
    ├── round_robin.cpp
    ├── least_connections.cpp
    ├── weighted_random.cpp
    └── adaptive_router.cpp
```
