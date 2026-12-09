# Layer 1 — Proxy

Accepts client connections, forwards requests to selected backends, relays responses, and records outcomes.

```mermaid
flowchart LR
    Client(["HTTP Client"])
    Listener["Listener"]
    Session["Session"]
    ConnPool["Connection Pool"]
    Router(["Routing Engine"])
    Backend(["Backend Server"])

    Client -->|TCP| Listener
    Listener -->|spawns| Session
    Session -->|RequestContext| Router
    Router -->|BackendId| Session
    Session -->|acquire socket| ConnPool
    ConnPool -->|socket| Session
    Session -->|HTTP| Backend
    Backend -->|response| Session
    Session -->|relay| Client
    Session -->|RequestOutcome| Router
```

| Class | Role |
|---|---|
| `Listener` | Binds to configured port, accepts TCP connections, spawns one `Session` per connection. |
| `Session` | Owns the full request lifecycle: read → route → forward → relay → record outcome. |
| `ConnectionPool` | Reuses idle sockets per backend. Evicts sockets to unhealthy backends. |

## Structure

```
proxy/
├── include/
│   ├── listener.hpp
│   ├── session.hpp
│   └── connection_pool.hpp
└── src/
    ├── listener.cpp
    ├── session.cpp
    └── connection_pool.cpp
```
