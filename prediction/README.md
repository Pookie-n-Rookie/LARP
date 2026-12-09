# Layer 4 — Prediction

Reads backend metrics, extracts feature vectors, runs an online latency model, and builds the context matrix fed to the bandit agent.

```mermaid
flowchart LR
    Store["Stats Store"]
    FE["Feature Extractor"]
    LM["Latency Model"]
    CB["Context Builder"]
    Agent(["LinUCB Agent"])

    Store -->|BackendMetrics| FE
    FE -->|feature vector| LM
    FE -->|feature vector| CB
    LM -->|predicted latency| CB
    CB -->|context matrix| Agent
```

| Class | Role |
|---|---|
| `FeatureExtractor` | Reads `BackendMetrics`, returns a `kFeatureDim`-dimensional `Eigen::VectorXd`. |
| `ILatencyModel` | Interface for online latency prediction (concrete: ridge regression via Eigen). |
| `ContextBuilder` | Stacks per-backend feature vectors into a matrix for LinUCB. |

Feature vector (`kFeatureDim = 5`): `active_connections`, `queue_length`, `cpu_usage_pct`, `ewma_latency_ms`, `healthy`

## Structure

```
prediction/
├── include/
│   ├── feature_extractor.hpp
│   ├── latency_model.hpp
│   └── context_builder.hpp
└── src/
    ├── feature_extractor.cpp
    ├── latency_model.cpp
    └── context_builder.cpp
```
