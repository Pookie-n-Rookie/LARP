# LARP

A reverse proxy that treats backend selection as a **contextual bandit problem**. Routing decisions are made by a LinUCB agent updated online from observed latency and error rate. A traditional fallback policy handles all traffic when the ML layer is unavailable.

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

## Directory

```
LARP/
├── proxy/          Layer 1  — HTTP listener, session, connection pool
├── routing/        Layer 2  — backend selection policies and fallback logic
├── telemetry/      Layer 3  — health checker, metrics collector, stats store
├── prediction/     Layer 4  — feature extraction and online latency model
├── bandit/         Layer 4  — LinUCB agent and reward calculator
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
