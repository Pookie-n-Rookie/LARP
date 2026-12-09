# LARP — Build Plan

Adaptive load balancer using online contextual bandits. No offline training. No neural nets. Pure C++20 with Eigen.

## Phase Map

| Phase | Goal | Status |
|---|---|---|
| 1 | Directory structure, build system, architecture documentation | Done |
| 2 | Working baseline proxy — traditional routing, no ML | Pending |
| 3 | ML layer live — LinUCB bandit routing with online learning | Pending |
| 4 | Quant-strength — drift detection, Thompson Sampling, regret tracking, risk-adjusted reward | Pending |
| 5 | Observability and evaluation — Prometheus, Grafana, benchmarks, regret curves | Pending |

Each phase is independently useful. Phase 2 is a fully functional load balancer on its own. Each subsequent phase adds measurable value.

## Policy Decisions

### Routing Policies

| Policy | Why included | Cuttable |
|---|---|---|
| `RoundRobinPolicy` | Fallback during bandit warm-up. Zero overhead baseline for benchmarks. | No — it's the safety net |
| `LeastConnectionsPolicy` | Better than RR for variable-duration requests. One atomic read. | Yes — but it's trivial to implement |
| `WeightedRandomPolicy` | Handles heterogeneous hardware. Config-driven. | Yes — only needed if backends differ in capacity |
| `AdaptiveRouter` | The ML path. Wraps LinUCB, delegates to fallback when not ready. | No — this is the core thesis |

### Bandit Policies

| Policy | Why chosen | Rejected alternatives |
|---|---|---|
| `LinUCB-Disjoint` | Uses current backend state as context, not just reward history. Mathematically rigorous. O(d²) per arm but d=5 so negligible. | UCB1 — no context. ε-greedy — no context, arbitrary ε. Neural bandit — needs libtorch, kills latency story. |
| `Thompson Sampling` | Phase 4 addition. Bayesian exploration. Often outperforms UCB in non-stationary environments. Same interface as LinUCB so zero routing code change. | Added for comparison, not replacement. |

### Why not full RL

Each request is independent. Routing to backend A does not meaningfully change its state before the next request arrives (sub-millisecond routing decision, millisecond request duration). The delayed reward problem RL solves does not exist here. Bandit captures 95% of the value at 10% of the complexity and keeps the C++ latency story intact.

## Module Dependency Order

```
proxy → routing → bandit → prediction → telemetry → common
```

Implement bottom-up: common → telemetry → prediction → bandit → routing → proxy.

## Key Design Invariants

- All hot-path reads on `BackendStatsStore` are lock-free (`std::atomic`)
- Bandit warm-up: `LinUCBAgent::is_ready()` gates the ML path, traditional policy covers cold start
- Every policy implements `IRoutingPolicy` — swap at runtime, benchmark independently
- No component has an upward dependency (no cycles)
