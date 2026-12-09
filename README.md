# LARP

A reverse proxy that treats backend selection as a **contextual bandit problem**. Routing decisions are made by a LinUCB agent updated online from observed latency and error rate. A traditional fallback policy handles all traffic when the ML layer is unavailable.

Every existing load balancer optimises for observed past performance — Envoy, Nginx, HAProxy all track latency history and react to failures. LARP optimises for predicted present performance: it looks at the current state of each backend right now (CPU, connections, queue depth) and routes with principled uncertainty quantification. It also detects when a backend's performance regime permanently shifts and self-heals its model, which no existing open source load balancer does.

```mermaid
flowchart TD
    Client(["HTTP Clients"])
    Backends(["Backend Servers"])

    Proxy["Proxy"]
    Routing["Routing Engine"]
    Bandit["Bandit"]
    Prediction["Prediction"]
    Telemetry["Telemetry"]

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

## What makes it different

| Capability | LARP | Envoy / Nginx / HAProxy |
|---|---|---|
| Context-aware routing | Uses current CPU, connections, queue depth per request | No — history-based only |
| Online learning | Model updates after every request, no offline training | No |
| Drift detection | CUSUM detects permanent backend regime changes, resets arm | No |
| Regret tracking | Cumulative regret vs oracle exposed as a metric | No — only latency percentiles |
| Risk-adjusted routing | Penalises latency variance, not just mean | No |
| Policy comparison | RR, LC, WR, LinUCB, Thompson Sampling under one interface | Partial |

## Directory

```
LARP/
├── proxy/          Layer 1  — HTTP listener, session, connection pool
├── routing/        Layer 2  — backend selection policies and fallback logic
├── telemetry/      Layer 3  — health checker, metrics collector, stats store
├── prediction/     Layer 4  — feature extraction and online latency model
├── bandit/         Layer 4  — LinUCB, Thompson Sampling, CUSUM, regret, risk-adjusted reward
├── common/         shared types: BackendId, RequestContext, BackendMetrics
├── cmake/          compiler flags and dependency fetching
├── config/         runtime configuration (larp.json)
├── benchmarks/     Google Benchmark targets
├── tests/          unit and integration tests
└── scripts/        k6 load test scripts
```

Each layer directory contains a `README.md` with its architecture diagram and component table.

## Stack

| Component | Library |
|---|---|
| Async I/O | Boost.Asio |
| Linear algebra | Eigen 3 |
| Build | CMake ≥ 3.20, C++20 |
| Unit tests | Google Test |
| Benchmarks | Google Benchmark |
| Load tests | k6 |

## Build

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j$(nproc)
```

## Test

```sh
ctest --test-dir build --output-on-failure
```

## Benchmark

```sh
./build/benchmarks/<target>
```

## Load Test

```sh
k6 run scripts/k6/basic_load.js
```
