# FAULTLINE

**Break your AI system before production does.**

FAULTLINE is an open-source failure simulation and resilience engineering platform for AI
architectures. It runs a deterministic discrete-event simulation of a component graph, injects
time-bounded faults, measures propagation and recovery, and compares two designs under the same
seed. Every number in the UI is computed from simulated request records — no vendor benchmarks, no
production telemetry, no paid API keys.

[![CI](https://github.com/ajaybe-ops/faultline/actions/workflows/ci.yml/badge.svg)](https://github.com/ajaybe-ops/faultline/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-ff6a2b.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-3ad4e8.svg)](backend/requirements.txt)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000.svg)](frontend/package.json)

![Command Center](docs/screenshots/command-center.png)

## What it does

- **Compose an architecture** of gateways, retrievers, vector stores, LLM providers, caches,
  queues, tools, validators, and fallbacks with capacity, queue limits, retries, circuit breakers,
  and shared failure domains.
- **Inject ten kinds of failure** — outage, latency, timeout, rate limit, database unavailable,
  malformed response, retrieval degradation, token exhaustion, dependency failure, and cascading
  failure — with explicit start times, durations, severity, probability, and recovery curves.
- **Watch the causal chain** in a persisted event timeline: which component originated a failure,
  which failures were dependency-driven, where retries and breakers engaged, and when the system
  recovered.
- **Compare two designs** on one seed and one injection plan. Deltas are always `B − A`, with no
  hidden composite score.
- **Export evidence** as canonical JSON, human-readable Markdown, or print-ready HTML. Reports carry
  the seed, a configuration SHA-256, and the exact command needed to reproduce the run.
- **Stay honest** about provenance: measured simulation output and the analytic theoretical
  reliability estimate are separate, labelled fields that are never merged.

### What it is not

FAULTLINE is not a production observability tool, an LLM benchmark, or a chat UI. It does not call
OpenAI, Anthropic, or any other paid API. It does not ingest real traces. It is a simulator whose
purpose is to make failure assumptions testable before you spend money finding out in production.

## Screenshots

| Architecture Studio | Failure Injection Lab |
| --- | --- |
| ![Studio](docs/screenshots/studio.png) | ![Lab](docs/screenshots/lab.png) |

| Failure Observatory | A/B Comparison |
| --- | --- |
| ![Observatory](docs/screenshots/observatory.png) | ![Compare](docs/screenshots/compare.png) |

| Experiment Report | Methodology |
| --- | --- |
| ![Report](docs/screenshots/report.png) | ![Method](docs/screenshots/method.png) |

## Quick start

### Prerequisites

- Python **3.11+** (3.12 recommended)
- Node.js **20+** (22 recommended)
- No Docker, database server, or API key required for the default setup

### 1. Backend (FastAPI + SQLite)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements-dev.txt
python -m app.seed --reset
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

On macOS/Linux:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
python -m app.seed --reset
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The API is now at <http://127.0.0.1:8000>, with interactive docs at
<http://127.0.0.1:8000/docs>. The seed command runs six real simulations and one A/B comparison
through the engine and persists them, so the UI is populated immediately.

### 2. Frontend (Next.js)

In a second terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Open <http://localhost:3000>. The frontend defaults to `http://localhost:8000` for the API. To point
it elsewhere, set `NEXT_PUBLIC_FAULTLINE_API` at build time (see [Configuration](#configuration)).

### 3. Docker Compose (API + web + PostgreSQL)

```bash
docker compose up --build
```

Then open <http://localhost:3000>. The API container applies Alembic migrations and seeds example
data on first boot. PostgreSQL data is kept in the `faultline-pgdata` volume.

## How the simulation works

FAULTLINE is a deterministic, discrete-event simulator written in Python. It does not approximate
concurrency with averages; it schedules events on a min-heap clock.

```mermaid
flowchart LR
  subgraph Request
    A[Arrival stream] --> B[Resolve terminal nodes]
    B --> C[Dependency memoization]
    C --> D[Cache lookup]
    D --> E[Concurrency slot + queue]
    E --> F[Latency / failure draw]
    F --> G[Retry / breaker / fallback]
  end
  G --> H[Request record]
  F --> I[Timeline event]
  I --> J[Causal attribution]
  H --> K[Metrics + resilience score]
  J --> K
  K --> L[(SQLite / PostgreSQL)]
  L --> M[Reports JSON / Markdown]
```

- **Requests** enter at the configured arrival rate, target every terminal node (out-degree zero,
  excluding fallback targets), and memoize dependency results within the request.
- **Node calls** acquire a concurrency slot, wait in a bounded queue, draw latency from a
  median-preserving lognormal distribution, and evaluate the active injection window.
- **Failures** carry an origin (`local`, `dependency`, `injection`, `timeout`, …) and a
  `caused_by` reference. Dependency failures propagate explicitly instead of being inferred later.
- **Retries** honor `max_attempts`, backoff, jitter, budget ratio, and a per-reason retry list.
- **Circuit breakers** implement CLOSED → OPEN → HALF_OPEN with failure thresholds, cooldowns,
  half-open call limits, and success thresholds.
- **Fallbacks** are explicit graph edges activated only after the primary path fails.
- **Warmup** requests are simulated but excluded from measured metrics.

### Determinism and reproducibility

Randomness is never a global stream. Every draw is keyed with BLAKE2b over:

```
(seed, purpose, request_id, node_id, attempt)
```

This makes results independent of execution order, thread scheduling, and Python hash
randomization. The same architecture, scenario, seed, and engine version produce the same event
timeline in a different process. A cross-process determinism test is part of the backend suite.

Reports record:

```text
seed + config_sha256 + engine_version  ->  identical event log
```

### Component types

| Type | Purpose |
| --- | --- |
| `api_gateway` | Admission control, request deadlines, public entry point |
| `llm` | Language model call with token limits and cost |
| `embedding` | Query embedding service |
| `vector_db` | Vector store / database |
| `retriever` | Retrieval orchestration |
| `reranker` | Result reranking |
| `cache` | TTL cache with capacity and short-circuiting |
| `queue` | Bounded work queue |
| `tool_executor` | External tool or function call |
| `validator` | Response validation / guardrail |
| `fallback` | Degraded-mode responder |

### Injection kinds

| Kind | Modeled effect |
| --- | --- |
| `outage` | Availability collapses to `1 − severity` for the window |
| `latency` | Median latency multiplied by `1 + 9 × severity` |
| `timeout` | Per-call timeout probability rises with severity |
| `rate_limit` | Calls rejected before work begins |
| `db_unavailable` | Vector store / database reports unavailable |
| `malformed` | Calls fail with a malformed-response probability |
| `retrieval_degradation` | Result quality falls to `1 − 0.85 × severity` |
| `token_exhaustion` | Calls fail as if the token budget is exhausted |
| `dependency_failure` | Downstream dependency failures are forced |
| `cascading` | Staged outages across a chain with a configurable stagger |

### Resilience score

The score is a convenience summary of measured behaviour, not a marketing metric:

```text
resilience = 100 × measured_success_rate
             × 0.85  if failures occurred and recovery took longer than 10 s
             × 0.60  if failures occurred and no request succeeded after the final injection
```

No recovery penalty is applied when no injections or failures occurred. Reports always expose the
underlying success rate, latency percentiles, recovery time, and per-component evidence so the score
can be audited.

The **theoretical availability** shown alongside it is a series/parallel independence estimate
computed from configured component availability. It ignores timeouts, queues, retries, breakers,
and correlated outages. It is labelled `theoretical` and never mixed into measured deltas.

### Shipped scenarios

The seed command executes these scenarios through the engine:

| Scenario | Injected fault | Seeded success | Seeded score |
| --- | --- | --- | --- |
| Basic RAG system | Vector DB latency storm | 64.2% | 64.2 |
| Multi-provider LLM fallback | Primary provider outage | 96.2% | 96.2 |
| Database outage with replica failover | Primary database unavailable | 99.8% | 99.8 |
| Rate-limited AI agent | Rate limit + token exhaustion | 56.2% | 56.2 |
| Cascading failure across services | Regional cascade | 17.4% | 17.4 |
| Basic RAG baseline | None | 99.6% | 99.6 |

These values are outputs of the seeded engine run, not hand-written fixtures. Change the seed and
they change deterministically.

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Command Center: aggregate resilience, failure activity, component health, recent runs |
| `/studio` | Architecture Studio: graph editor, component inspector, validation, save/load |
| `/lab` | Failure Injection Lab: load profile, injection plan, run and inspect a simulation |
| `/observatory` | Failure Observatory: all persisted runs with measured summaries |
| `/observatory/[id]` | Run detail: event timeline, causal chains, component table, recovery, recommendations |
| `/compare` | Architecture Comparison: same-seed A/B run with delta ledger and verdict |
| `/reports` | Experiment Reports: searchable evidence index with JSON/Markdown exports |
| `/reports/[id]` | Report viewer: configuration, injections, outcomes, propagation, reproducibility |
| `/method` | Methodology: execution model, determinism, failure model, scoring, limitations |

## API

FastAPI serves JSON under `/api`; the full schema is at `/openapi.json` and the interactive docs at
`/docs`.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service, database dialect, engine version |
| `GET` | `/api/overview` | Aggregated Command Center data |
| `GET` | `/api/examples` | Shipped scenarios and the reference A/B pair |
| `GET` | `/api/examples/{key}` | One shipped scenario bundle |
| `GET` | `/api/architectures` | List saved architectures |
| `POST` | `/api/architectures` | Create an architecture |
| `GET` | `/api/architectures/{id}` | Fetch an architecture |
| `PUT` | `/api/architectures/{id}` | Update an architecture |
| `DELETE` | `/api/architectures/{id}` | Delete an architecture |
| `POST` | `/api/architectures/validate` | Validate an unsaved graph |
| `POST` | `/api/architectures/{id}/validate` | Validate a saved graph |
| `POST` | `/api/simulations` | Queue a simulation (`202`) |
| `GET` | `/api/simulations` | List simulations |
| `GET` | `/api/simulations/{id}` | Fetch status, summary, and (when complete) result |
| `GET` | `/api/simulations/{id}/events` | Paged event timeline |
| `GET` | `/api/simulations/{id}/requests` | Paged request records |
| `POST` | `/api/simulations/compare` | Run an A/B comparison |
| `GET` | `/api/simulations/comparisons` | List saved comparisons |
| `GET` | `/api/simulations/comparisons/{id}` | Fetch a comparison |
| `GET` | `/api/reports` | List completed reports |
| `GET` | `/api/reports/{id}` | Report JSON (`?format=markdown` for Markdown, `&download=true` for attachment) |

Example:

```bash
curl -X POST http://127.0.0.1:8000/api/simulations \
  -H "Content-Type: application/json" \
  -d '{
    "architecture_id": "arch_...",
    "scenario": {
      "name": "My outage test",
      "description": "Primary LLM fails for 10 seconds.",
      "seed": 42,
      "requests": 300,
      "arrival_rate_rps": 20,
      "duration_s": 30,
      "request_timeout_ms": 8000,
      "warmup_requests": 20,
      "query_working_set": 32,
      "injections": [{
        "id": "inj-1",
        "kind": "outage",
        "target": "llm",
        "label": "Primary LLM outage",
        "severity": 0.8,
        "probability": 1,
        "start_s": 5,
        "duration_s": 10,
        "recovery": "step",
        "recovery_s": 0,
        "chain": [],
        "stagger_s": 0.5
      }]
    }
  }'
```

## Configuration

| Variable | Default | Used by | Notes |
| --- | --- | --- | --- |
| `FAULTLINE_DATABASE_URL` | `sqlite:///./faultline.db` | API, Alembic | Any SQLAlchemy URL |
| `DATABASE_URL` | — | API, Alembic | Fallback; `postgres://` and `postgresql://` are normalized to psycopg 3 |
| `FAULTLINE_CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | API | Comma-separated exact origins |
| `FAULTLINE_CORS_ORIGIN_REGEX` | unset | API | Regex for changing hosts (Vercel previews) |
| `FAULTLINE_SIM_WORKERS` | `2` | API | Background simulation threads per process |
| `FAULTLINE_SIM_QUEUE_LIMIT` | `256` | API | Max in-flight runs per process before `429` |
| `FAULTLINE_COMPARE_CONCURRENCY` | `2` | API | Simultaneous comparisons before `503` |
| `FAULTLINE_MAX_INLINE_REQUESTS` | `20000` | API | Per-run request cap |
| `FAULTLINE_MAX_COMPARE_REQUESTS` | `2000` | API | Per-arm comparison cap |
| `FAULTLINE_DB_POOL_SIZE` | `5` | API | PostgreSQL pool per worker |
| `FAULTLINE_DB_MAX_OVERFLOW` | `10` | API | PostgreSQL overflow per worker |
| `FAULTLINE_DB_POOL_TIMEOUT` | `30` | API | Seconds to wait for a connection |
| `FAULTLINE_DB_POOL_RECYCLE` | `1800` | API | Recycle connections after this many seconds |
| `FAULTLINE_AUTO_CREATE_TABLES` | `true` | API | Set `0` when migrations own the schema |
| `NEXT_PUBLIC_FAULTLINE_API` | `http://localhost:8000` | Frontend | Baked in at build time |

Copy `.env.example` as a starting point. The backend reads the process environment directly; it does
not require a `.env` loader.

## Testing

```bash
# Backend: engine, determinism, API integration
cd backend
pytest -q

# Frontend: unit tests, types, lint, production build
cd frontend
npm run test
npm run typecheck
npm run lint
npm run build

# End-to-end browser tests (requires the API and a production build)
npx playwright install chromium
npm run test:e2e
```

The current suite contains 39 backend tests (including cross-process determinism), 18 frontend unit
tests, and six Playwright scenarios covering the Command Center, Methodology, Studio example load,
a Lab run with observatory drill-down, report downloads, and a live A/B comparison.

## Project layout

```text
faultline/
  backend/
    app/
      api/            FastAPI routers
      engine/         scheduler, simulator, injections, analysis, validation, models
      models/         SQLAlchemy tables
      scenarios/      five shipped scenarios and the reference A/B pair
      services/       repository, runner, comparison, report builder
      config.py       environment-backed settings
      main.py         application factory and error handling
      seed.py         reproducible example data
    alembic/          initial migration and environment
    tests/            engine + API tests
  frontend/
    app/              Next.js App Router pages
    components/       design system, charts, React Flow canvas, inspectors
    lib/              API client, graph analysis, formatting, hooks, types
    e2e/              Playwright specs
  docs/               architecture, deployment, production, API notes, screenshots
  ops/                seed-42 remediation experiment (A/B JSON, applier, scripts)
  docker-compose.yml  API + web + PostgreSQL
  render.yaml         API blueprint for Render
```

## Deployment

- **Frontend:** Vercel, with the project root set to `frontend` and
  `NEXT_PUBLIC_FAULTLINE_API=https://your-api-host` set for the build.
- **Backend:** Render blueprint (`render.yaml`) or any container host. The image applies migrations
  and seeds example data on boot.
- **Database:** PostgreSQL in production (`DATABASE_URL`); SQLite remains the zero-setup local
  default.

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for exact steps and environment values, and
[docs/PRODUCTION.md](docs/PRODUCTION.md) for the Render/Vercel runbook, CORS configuration, and the
load-test and bottleneck analysis.

Cloud billing (Clerk + Stripe) is implemented but inert unless `FAULTLINE_AUTH_ENABLED=1`; the OSS
install stays free and identical. See [docs/PHASE1_VERIFICATION.md](docs/PHASE1_VERIFICATION.md) for
what was verified locally and [docs/BILLING_LAUNCH.md](docs/BILLING_LAUNCH.md) for the
credential-gated deploy, Stripe test, and launch runbook (Phases 2–4 are **not executed**).

## Remediation experiment

[`ops/`](ops/README.md) contains a reproducible seed-42 A/B experiment that fixes a single-point
vector database and a deadline-starved LLM fallback. It includes both architecture JSON files, the
shared scenario, an applier that adapts the patch to your own export, and the measured acceptance
gates (99.6% vs 50.2% success in the shipped run).

## Data provenance and limitations

- All metrics are synthetic simulation output, not production telemetry.
- Latency is sampled from a median-preserving lognormal distribution; it is not a trace replay.
- Component failures are independent draws except where a shared failure domain or explicit
  dependency is configured.
- Dependencies are evaluated sequentially in the current engine, so parallel branch latency is
  conservative (sum rather than max).
- Cost figures are user-configured estimates, not provider invoices.
- Theoretical availability assumes independence and ignores timeouts, queues, retries, breakers, and
  correlated outages.
- A clean run at low severity is not proof of resilience. Increase severity or duration to probe the
  next weakest link.

If you cite a FAULTLINE number, cite it as a **simulated** result and include the seed and scenario
configuration from its report.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development
workflow, test expectations, and the determinism rules that changes must preserve.

## License

[MIT](LICENSE). FAULTLINE is provided as-is; simulation results are not guarantees about any real
system.
