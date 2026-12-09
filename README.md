# LARP — Learning-based Adaptive Routing Platform

An intelligent adaptive load balancer written in C++20 that uses a LinUCB contextual bandit
to route HTTP requests based on observed backend performance.

## Overview

LARP acts as a reverse proxy that learns, over time, which backend server to send each
request to by modelling latency, health, connection count, and queue depth as a contextual
feature vector. Routing decisions improve with every request through an online reward signal.

## Architecture

See [docs/architecture.md](docs/architecture.md) for the full system diagram and component
descriptions.

## Technology Stack

| Concern       | Library / Tool       |
|---------------|----------------------|
| Networking    | Boost.Asio           |
| Linear algebra| Eigen                |
| Build system  | CMake ≥ 3.20         |
| Compiler      | GCC with C++20       |
| Unit tests    | Google Test          |
| Benchmarks    | Google Benchmark     |
| Load testing  | k6                   |

## Building

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j$(nproc)
```

## Running Tests

```bash
cd build && ctest --output-on-failure
```

## Running Benchmarks

```bash
./build/benchmarks/bench_routing
./build/benchmarks/bench_bandit
```

## Load Testing

```bash
k6 run scripts/k6/basic_load.js
```
