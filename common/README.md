# Common

Shared types used across all layers. No dependencies on other LARP modules.

| Type | Description |
|---|---|
| `BackendId` | Integer index identifying a backend server. |
| `RequestContext` | Per-request data passed from proxy to routing: method, path, headers. |
| `RequestOutcome` | Recorded after a request completes: backend id, latency ms, status code. |
| `BackendMetrics` | Snapshot of a backend's runtime state: connections, queue depth, cpu, latency, healthy. |

## Module Dependency Order

```
proxy → routing → bandit → prediction → telemetry → common
```

No circular dependencies. A module may only include headers from modules below it in this chain.

## Structure

```
common/
├── include/
│   └── types.hpp
└── src/
```
