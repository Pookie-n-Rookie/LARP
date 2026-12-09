# Phase 3 — ML Layer (LinUCB Bandit)

Online contextual bandit routing. The system learns which backend to prefer based on current backend state. No offline training, no batch updates. Every request improves the model.

Build order: prediction → bandit → wire AdaptiveRouter

## Components

### prediction

| Component | Why needed | Cuttable |
|---|---|---|
| `FeatureExtractor` | Reads `BackendMetrics`, returns a 5-dimensional `Eigen::VectorXd`. Bridges raw telemetry and the bandit's math. | No |
| `ILatencyModel` | Predicts latency for a backend given its current feature vector. Adds predicted latency as a 6th feature, improving context quality. Interface allows swapping model later. | Yes — start without it, add if LinUCB performance is weak |
| `ContextBuilder` | Stacks per-backend feature vectors into a matrix. LinUCB operates on the full matrix, not individual vectors. | No |

**Feature vector (kFeatureDim = 5)**

| Index | Feature | Why |
|---|---|---|
| 0 | `active_connections` | Direct load signal |
| 1 | `queue_length` | Congestion signal |
| 2 | `cpu_usage_pct` | Capacity signal |
| 3 | `ewma_latency_ms` | Historical latency signal |
| 4 | `healthy` | Hard gate — 0.0 for unhealthy backends |

Why these five: they are observable without instrumenting the backend application, available from standard HTTP servers, and collectively describe both current load and historical performance. No feature requires ML to compute.

### bandit

| Component | Why needed | Cuttable |
|---|---|---|
| `LinUCBAgent` | Maintains per-arm A matrix (d×d) and b vector (d). Selects arm by UCB score. Updates online after each reward. | No — this is the core |
| `RewardCalculator` | Converts `RequestOutcome` to scalar reward ∈ [0,1]. Decouples reward definition from bandit math. | No — but reward function is tunable |

**Why LinUCB over alternatives**

| Algorithm | Context-aware | C++ complexity | Latency overhead | Verdict |
|---|---|---|---|---|
| UCB1 | No | Low | O(N) | Rejected — ignores current backend state |
| ε-greedy | No | Low | O(N) | Rejected — arbitrary ε, no context |
| LinUCB | Yes | Medium | O(d²) per arm | Chosen |
| Neural bandit | Yes | Very high | Needs libtorch | Rejected — kills latency story |
| Thompson Sampling | Yes (Bayesian) | Medium | O(d²) per arm | Phase 4 addition |

d=5 so O(d²) = O(25). Negligible on the routing hot path.

**Reward function reasoning**

`r = exp(-λ)` where `λ = latency_ms / target_latency_ms`

- Exponential decay: fast requests rewarded steeply, slow requests punished harshly
- Zero reward on timeout or 5xx: arm accumulates no positive signal for failures
- Smooth and differentiable: mathematically clean for the update equations
- Single tunable parameter: `target_latency_ms` in config

Clamping rules prevent degenerate cases:
- `target_latency_ms = 0` → clamp to 1ms (avoid division by zero)
- `latency = 0ms` → clamp to 0.1ms (avoid reward = 1.0 on loopback, which would over-reward artificial conditions)

### AdaptiveRouter (complete implementation)

Warm-up gating: `LinUCBAgent::is_ready()` returns false until `bandit.warmup_requests` threshold. All traffic routes through traditional policy during this period. After warm-up, every request uses LinUCB unless an exception is thrown.

## Test Cases

### prediction
| Test | What it verifies |
|---|---|
| `FeatureExtractor produces correct dimension` | Output vector has exactly kFeatureDim elements |
| `FeatureExtractor sets healthy=0 for unhealthy backend` | Unhealthy backend feature is 0.0 not 1.0 |
| `FeatureExtractor reflects updated metrics` | After StatsStore update, extractor reads new values |
| `ContextBuilder stacks N backends into N×d matrix` | Matrix shape is correct for 3 backends |
| `ContextBuilder columns match individual feature vectors` | Matrix column i equals FeatureExtractor output for backend i |
| `LatencyModel prediction is positive` | No negative predicted latency |
| `LatencyModel updates on new observations` | Prediction shifts after feeding new (feature, latency) pairs |

### bandit
| Test | What it verifies |
|---|---|
| `RewardCalculator returns 0.0 on timeout` | Timeout outcome → reward = 0 |
| `RewardCalculator returns 0.0 on 5xx` | Status 500 → reward = 0 |
| `RewardCalculator returns exp(-1) when latency equals target` | λ=1 → r≈0.368 |
| `RewardCalculator clamps zero latency` | latency=0 → uses 0.1ms not 0 |
| `RewardCalculator clamps zero target` | target=0 → uses 1ms not 0 |
| `LinUCBAgent is_ready false before warmup` | Returns false until warmup_requests threshold |
| `LinUCBAgent is_ready true after warmup` | Returns true after threshold crossed |
| `LinUCBAgent selects arm with highest UCB score` | On known A/b matrices, verify selection matches manual calculation |
| `LinUCBAgent A matrix updated correctly after reward` | A_a += x*x^T |
| `LinUCBAgent b vector updated correctly after reward` | b_a += r*x |
| `LinUCBAgent exploration bonus decreases with more data` | UCB score uncertainty term shrinks as arm is pulled more |
| `AdaptiveRouter uses fallback during warmup` | Traditional policy selected before warmup threshold |
| `AdaptiveRouter uses LinUCB after warmup` | ML path selected after threshold |
| `AdaptiveRouter falls back on LinUCB exception` | Exception in select() → fallback, no crash |

## What Phase 3 Delivers

A live learning load balancer. Routing improves with every request. The system can be observed routing traffic away from degraded backends in real time. At this point the core thesis of the project is proven.
