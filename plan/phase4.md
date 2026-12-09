# Phase 4 — Quant-Strength Enhancements

Transforms the project from a working bandit router into a rigorous adaptive system. These additions are what distinguish it in a quant or AIOps context.

## Components

### 1. Regret Tracking

**What it is:** After each request, compare the reward received from the chosen arm against the reward that would have been received from the oracle arm (the backend that was actually best in hindsight). Cumulative regret = sum of these differences over all requests.

**Why it matters:** Regret is the standard evaluation metric for bandit algorithms. Without it, you cannot prove the bandit is better than round-robin. A plot of cumulative regret over time shows whether the algorithm is learning (regret growth slows) or not.

**Relevance:** Essential for a quant audience. Without regret curves the project is an engineering exercise, not a learning systems project.

| Component | Role |
|---|---|
| `RegretTracker` | Maintains oracle reward per timestep. Computes instantaneous and cumulative regret. Writes to StatsStore for export. |

**Is it cuttable:** No. This is what makes the project evaluable.

### 2. CUSUM Drift Detector

**What it is:** Page-Hinkley / CUSUM test on each arm's reward stream. Detects when a backend's performance regime has shifted significantly. On detection, resets or discounts that arm's A matrix and b vector.

**Why it matters:** Backend performance is non-stationary — servers restart, traffic patterns change, hardware degrades. LinUCB's A matrix accumulates history indefinitely. If backend A was great for the first 10,000 requests then degraded, old positive signal continues to bias the arm long after the regime change. CUSUM detects this and forces re-exploration.

**Quant parallel:** Exactly the same problem as detecting when a trading signal stops working. CUSUM is used in algorithmic trading for the same reason.

**Relevance:** High. Without drift detection, LinUCB is brittle in production. With it, the system is self-healing.

| Component | Role |
|---|---|
| `CUSUMDetector` | Per-arm sequential test. Tracks cumulative sum of reward deviations. Fires when sum exceeds threshold. |

**Parameters:**
- `cusum.threshold` — detection sensitivity (config)
- `cusum.drift` — expected magnitude of regime change

**Is it cuttable:** Yes if timeline is tight. But it strengthens the AIOps story significantly.

### 3. Thompson Sampling

**What it is:** Bayesian bandit. Instead of computing a UCB score, sample a reward estimate from each arm's posterior distribution. Select the arm with the highest sample.

**Why it matters:** Thompson Sampling often outperforms LinUCB in non-stationary environments because it naturally re-explores arms whose posterior uncertainty is high. Implementing both behind `IRoutingPolicy` lets you benchmark them against each other under the same traffic conditions.

**Implementation note:** Uses the same `IRoutingPolicy` interface. Zero change to routing or proxy code. Swappable at config level.

| Component | Role |
|---|---|
| `ThompsonSamplingAgent` | Per-arm Beta distribution (or Gaussian). Samples at selection time. Updates posterior on reward. |

**Is it cuttable:** Yes. But having two bandit algorithms to compare is a strong talking point.

### 4. Risk-Adjusted Reward

**What it is:** Modify the reward function to penalize variance in latency, not just mean latency.

Current: `r = exp(-λ)` where `λ = latency / target`

Extended: `r = exp(-λ) - β * σ²`

where `σ²` is the running variance of latency for that arm and `β` is a risk aversion parameter from config.

**Why it matters:** A backend that sometimes responds in 10ms and sometimes in 500ms is worse than one that consistently responds in 100ms, but the current reward function treats the average the same. This is Sharpe ratio thinking — penalize risk, not just poor mean performance.

**Relevance:** High for quant audience. This is a direct translation of portfolio risk management into routing decisions.

| Component | Role |
|---|---|
| `RiskAdjustedRewardCalculator` | Extends `RewardCalculator`. Maintains running variance per arm. Applies β penalty. |

**Is it cuttable:** Yes. But it's a compelling differentiator and trivial to implement given the existing reward calculator structure.

## Test Cases

### Regret Tracker
| Test | What it verifies |
|---|---|
| `Regret is zero when oracle arm is chosen` | Optimal routing → no regret |
| `Regret is positive when suboptimal arm chosen` | Reward gap accumulates correctly |
| `Cumulative regret is monotonically non-decreasing` | Regret never goes down |
| `Oracle arm identified correctly given reward history` | Highest-reward arm selected as oracle |

### CUSUM Detector
| Test | What it verifies |
|---|---|
| `No trigger on reward noise within normal range` | Small fluctuations do not cause false positives |
| `Trigger fires after sustained reward drop` | N consecutive below-mean rewards cross threshold |
| `Detector resets after trigger` | CUSUM statistic returns to zero after firing |
| `Arm A matrix reset after drift detected` | LinUCBAgent re-initialises arm on CUSUM signal |

### Thompson Sampling
| Test | What it verifies |
|---|---|
| `Samples are drawn from correct distribution` | Output is within posterior support |
| `Less-sampled arm has higher variance samples` | Exploration naturally favored for new arms |
| `Posterior narrows with more observations` | Variance decreases after many updates |
| `is_ready follows same warmup logic as LinUCB` | Fallback during warmup |

### Risk-Adjusted Reward
| Test | What it verifies |
|---|---|
| `High-variance arm receives lower reward than low-variance arm at same mean latency` | β penalty applied correctly |
| `β = 0 produces same reward as base RewardCalculator` | No regression when risk aversion disabled |
| `Running variance updates correctly` | Welford online algorithm or equivalent |

## What Phase 4 Delivers

A production-grade adaptive router that handles non-stationary backends, is self-evaluating via regret, offers a Bayesian alternative policy, and uses risk-adjusted routing decisions. This is the state of the project to present to a quant or AIOps audience.
