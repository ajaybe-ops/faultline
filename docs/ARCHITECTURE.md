# Architecture

This document explains how FAULTLINE is built and why the pieces are split the way they are. It is
meant for contributors and for anyone auditing a reported number.

## System shape

```text
Next.js (App Router)                 FastAPI                         Storage
┌──────────────────────┐   HTTP   ┌──────────────────────────┐   ┌──────────────────┐
│ Command Center       │ ───────▶ │ /api/architectures       │   │ SQLite (default) │
│ Studio               │          │ /api/simulations         │──▶│ PostgreSQL       │
│ Lab                  │          │ /api/reports             │   │                  │
│ Observatory          │          │ /api/overview            │   │ architectures    │
│ Compare              │          │ /api/examples            │   │ simulations      │
│ Reports / Method     │          └───────────┬──────────────┘   │ comparisons      │
└──────────────────────┘                      │                  └──────────────────┘
                                              ▼
                              ┌──────────────────────────────────┐
                              │ Simulation engine                │
                              │ scheduler → simulator → analysis │
                              └──────────────────────────────────┘
```

The frontend is a pure client of the API. It does not compute resilience or invent chart data; it
formats fields returned by the backend. Graph layout, client-side validation, and chart bucketing are
the only meaningful frontend computations.

## Backend packages

### `app/engine/scheduler.py`

A deterministic discrete-event kernel.

- `Fiber` wraps a Python generator and a call stack.
- `Sleep`, `Acquire`, and `Call` are the only scheduling instructions.
- `Resource` is a bounded-concurrency server with a FIFO queue, queue timeout, and rejection when the
  queue is full.
- `Scheduler` owns a min-heap of `(time, sequence)` events. Ties resolve by insertion order, which is
  stable for a fixed seed.

Nothing calls `time.sleep` or reads the wall clock. Every delay is simulated.

### `app/engine/simulator.py`

`SimulationEngine` builds a `NodeRuntime` per component and executes one fiber per request.

Per request:

1. Resolve every terminal node (out-degree zero, excluding fallback targets).
2. Execute dependencies recursively with memoization inside the request.
3. Short-circuit on cache hits where configured.
4. For each node call, acquire a capacity slot, wait in the queue, draw latency, evaluate the
   injection window, and decide success/failure.
5. Apply retries, breakers, fallbacks, quality thresholds, token limits, and cost accounting.
6. Record a `RequestRecord` and append timeline events.

Failure records include `origin` and `caused_by`. A dependency failure is a first-class outcome, not a
post-processing guess.

### `app/engine/injections.py`

Each injection is active on `[start_s, start_s + duration_s)` and applies to one target or a chain.
A recovery curve (`step` or `linear`) reduces severity after the window ends. Severity is a 0–1
multiplier, not a claim about real-world impact.

### `app/engine/analysis.py`

Analysis is computed only from request records, node counters, and the event log:

- success/failure rates, availability, degraded successes
- p50/p95/p99/mean latency, throughput, goodput
- retries, fallback activations, breaker opens
- first/last failure time, recovery time, error-budget burn
- propagation edges and root-cause ranking
- recommendations derived from measured counters
- theoretical availability, kept in a separate block

Recovery time is the interval from the end of the final injection to the first successful request
completed after it. It is `null` when no failure occurred or no success followed the window.

### `app/engine/validation.py`

Validation returns structured errors and warnings: empty graph, dangling edges, self loops, duplicate
edges, cycles, missing/looping fallbacks, missing entry or terminal nodes, unreachable nodes, dead
ends, timeouts below median latency, low availability, `any` mode without alternatives, validators
without thresholds, fallbacks in the same failure domain, missing validators, LLMs without fallbacks,
disabled caches, and injection targets or chains that do not exist.

Errors block a run; warnings do not.

## Determinism

The RNG is a stateless keyed hash, not a mutable stream:

```python
key = blake2b(f"{seed}:{purpose}:{request_id}:{node_id}:{attempt}")
```

Consequences:

- Execution order cannot change a draw.
- Adding a node does not shift the draws of unrelated nodes.
- Two processes with the same configuration produce the same timeline.
- `backend/tests/test_engine.py` includes a subprocess test that asserts identical results across
  processes.

Any change to call ordering that influences the key inputs is a breaking change to reproducibility.
Bump the engine version when that happens and document it.

## Persistence

Three tables (`backend/app/models/db.py`):

| Table | Contents |
| --- | --- |
| `architectures` | ID, name, description, full spec JSON, version, timestamps |
| `simulations` | Snapshot, scenario, status, progress, compact summary, full result JSON |
| `comparisons` | Scenario and full A/B result JSON |

Large payloads live in JSON columns so the schema stays stable while the result model evolves.
SQLite uses WAL; PostgreSQL uses the same JSON abstraction. The initial Alembic migration mirrors
the SQLAlchemy metadata.

## Execution and concurrency

`app/services/runner.py` runs simulations in a small thread pool so the API stays responsive. A
simulation row is created in `queued` state, moved to `running`, then to `completed` or `failed` with
an error message. The frontend polls the simulation detail endpoint until it reaches a terminal
state.

The engine itself is CPU-bound and deterministic for a fixed input. Worker count does not affect
results; it only affects how many runs can execute at once.

## Comparison

`app/services/comparison.py` runs both architectures with the same scenario object, then computes
deltas as `B − A`. Injection targets resolve independently on each graph, so a fault aimed at `llm`
hits the LLM node in both designs. The verdict names the winner on measured success rate; there is no
weighted composite score.

## Reports

`app/services/reports.py` builds an immutable document from a completed simulation. JSON is the
canonical form; Markdown and print views are renderings of the same document. The reproducibility
block contains the seed, engine version, a SHA-256 of the architecture plus scenario configuration,
and a command that reproduces the run.

## Frontend structure

- `app/` — routes; each page composes panels and charts from `components/`.
- `components/ui.tsx` — design system primitives.
- `components/architecture-canvas.tsx` — React Flow v13 integration; it accepts `NodeChangeset` and
  `EdgeChangeset` rather than raw change arrays.
- `components/node-inspector.tsx` — component settings, validation feedback, retry/breaker controls.
- `lib/graph.ts` — component metadata, defaults, graph analysis, client validation, chart bucketing.
- `lib/api.ts` — typed fetch client and error normalization.
- `lib/hooks.ts` — async loading, polling, and health hooks.

The UI is dark by design, uses local variable fonts, and includes print styles for reports. All data
views carry a `SIMULATED DATA` marker.

## Deliberate limitations

- Dependencies are evaluated sequentially, so parallel branch latency is conservative.
- Failure domains correlate availability draws but do not model partial rack/region capacity.
- Cost is a configured per-call estimate, not a provider invoice.
- Theoretical reliability is an independence estimate and should not be treated as a prediction.
- The engine models component-level behaviour, not the internal behaviour of a specific model
  provider.
