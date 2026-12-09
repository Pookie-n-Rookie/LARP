# Layer 4 — Bandit

Selects backends via LinUCB upper-confidence-bound scoring and updates arm parameters on each observed reward.

```mermaid
flowchart LR
    CB(["Context Builder"])
    Agent["LinUCB Agent"]
    Routing(["Routing Engine"])
    Outcome["Request Outcome"]
    RC["Reward Calculator"]

    CB -->|context matrix| Agent
    Agent -->|arm index| Routing
    Routing -->|completed request| Outcome
    Outcome -->|latency and status| RC
    RC -->|reward scalar| Agent
```

| Class | Role |
|---|---|
| `LinUCBAgent` | Maintains per-arm A matrix and b vector, selects by UCB score, updates on reward. |
| `RewardCalculator` | Converts `RequestOutcome` to scalar reward ∈ [0, 1]. |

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

## Structure

```
bandit/
├── include/
│   ├── linucb_agent.hpp
│   └── reward_calculator.hpp
└── src/
    ├── linucb_agent.cpp
    └── reward_calculator.cpp
```
