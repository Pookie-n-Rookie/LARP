# Layer 3 — Telemetry

Monitors backend health and collects runtime metrics. Keeps the Stats Store current for use by the prediction layer.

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

## Structure

```
telemetry/
├── include/
│   ├── stats_store.hpp
│   ├── metrics_collector.hpp
│   └── health_checker.hpp
└── src/
    ├── stats_store.cpp
    ├── metrics_collector.cpp
    └── health_checker.cpp
```
