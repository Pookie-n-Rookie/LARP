# Layer 4 — Bandit

Selects backends via upper-confidence-bound scoring, updates arm parameters on each observed reward, detects performance regime changes, tracks regret against an oracle, and supports both LinUCB and Thompson Sampling policies behind a single interface.

```mermaid
flowchart LR
    CB(["Context Builder"])
    Agent["LinUCB Agent"]
    Routing(["Routing Engine"])
    Outcome["Request Outcome"]
    RC["Reward Calculator"]
    CUSUM["CUSUM Detector"]
    Regret["Regret Tracker"]

    CB -->|context matrix| Agent
    Agent -->|arm index| Routing
    Routing -->|completed request| Outcome
    Outcome -->|latency and status| RC
    RC -->|reward scalar| Agent
    RC -->|reward scalar| Regret
    Agent -->|arm reward stream| CUSUM
    CUSUM -->|drift signal| Agent
```

## Components

| Class | Role |
|---|---|
| `LinUCBAgent` | Maintains per-arm A matrix and b vector, selects by UCB score, updates on reward. |
| `ThompsonSamplingAgent` | Bayesian alternative. Samples from each arm's posterior, selects highest sample. Same `IRoutingPolicy` interface as LinUCB — swappable at config level. |
| `RewardCalculator` | Converts `RequestOutcome` to scalar reward ∈ [0, 1]. |
| `RiskAdjustedRewardCalculator` | Extends `RewardCalculator`. Maintains running variance per arm. Applies a variance penalty: `r = exp(-λ) - β * σ²`. Prefers consistent backends over erratic ones. |
| `CUSUMDetector` | Per-arm sequential test. Detects when a backend's reward stream has permanently shifted. On detection, signals `LinUCBAgent` to reset that arm's A matrix and b vector, forcing re-exploration. |
| `RegretTracker` | After each request, compares reward received against the oracle arm (best arm in hindsight). Accumulates cumulative regret. Exposed via the metrics endpoint. |

## LinUCB Algorithm

For arm $a$ with context vector $x \in \mathbb{R}^d$:

$$\text{UCB}_a = x^\top \theta_a + \alpha \sqrt{x^\top A_a^{-1} x}$$

| Symbol | Definition |
|---|---|
| $A_a$ | $I_d + \sum_t x_t x_t^\top$ — initialised to identity |
| $b_a$ | $\sum_t r_t x_t$ — initialised to zero |
| $\theta_a$ | $A_a^{-1} b_a$ — ridge regression estimate |
| $\alpha$ | Exploration parameter — `bandit.alpha` in config (default 1.0) |

Update on reward $r$:

$$A_a \leftarrow A_a + x x^\top \qquad b_a \leftarrow b_a + r x$$

## Reward Function

$$r = \begin{cases} 0 & \text{if timeout or 5xx} \\ e^{-\lambda} & \text{otherwise} \end{cases} \qquad \lambda = \frac{\text{latency\_ms}}{\text{target\_latency\_ms}}$$

| Scenario | Reward |
|---|---|
| Timeout or 5xx | 0.0 |
| latency = target | $e^{-1} \approx 0.37$ |
| latency = 3× target | $e^{-3} \approx 0.05$ |
| `target_latency_ms` = 0 | clamped to 1 ms |
| latency = 0 ms | clamped to 0.1 ms |

Risk-adjusted variant adds `- β * σ²` where `σ²` is the running variance of rewards for that arm. `β` is configurable. At `β = 0` behaviour is identical to the base reward function.

## CUSUM Drift Detection

Backends are non-stationary — hardware degrades, traffic patterns change, services restart. Without drift detection, LinUCB's A matrix accumulates stale positive history from a backend that has since degraded, biasing routing toward it long after the regime change.

CUSUM runs a sequential test on each arm's reward stream. When the cumulative sum of deviations crosses a threshold, it fires a reset signal. The arm's A matrix returns to identity and b vector returns to zero, forcing the bandit to re-explore that backend with a clean slate.

## Regret Tracking

Cumulative regret measures how much reward was lost by not always choosing the best arm. A system that learns has sublinear regret growth — the curve flattens over time. A system that does not learn has linear regret growth identical to random routing.

$$\text{Regret}(T) = \sum_{t=1}^{T} \left( r^*_t - r_t \right)$$

where $r^*_t$ is the reward of the oracle arm at timestep $t$.

This metric is exposed via the Prometheus `/metrics` endpoint and is the primary evaluation signal for comparing LinUCB vs Thompson Sampling vs round-robin.

## Structure

```
bandit/
├── include/
│   ├── linucb_agent.hpp
│   ├── thompson_sampling_agent.hpp
│   ├── reward_calculator.hpp
│   ├── risk_adjusted_reward.hpp
│   ├── cusum_detector.hpp
│   └── regret_tracker.hpp
└── src/
    ├── linucb_agent.cpp
    ├── thompson_sampling_agent.cpp
    ├── reward_calculator.cpp
    ├── risk_adjusted_reward.cpp
    ├── cusum_detector.cpp
    └── regret_tracker.cpp
```
