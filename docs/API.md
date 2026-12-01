# API reference

Base URL locally: `http://127.0.0.1:8000`.

- OpenAPI schema: `/openapi.json`
- Interactive docs: `/docs`
- All application routes are under `/api`.

## Error envelope

Errors share one shape:

```json
{
  "error": {
    "code": "validation_error",
    "message": "request validation failed",
    "details": [{ "location": "body.scenario.seed", "message": "..." }]
  }
}
```

Status codes follow HTTP semantics: `400` malformed request, `404` unknown resource, `422` schema
validation, `429` simulation admission full, `503` comparison capacity full, `500` unexpected
failure.

`429` and `503` responses include `Retry-After` and are deliberate backpressure, not errors: the API
refuses work it cannot schedule instead of building an unbounded queue.

## Health and overview

### `GET /api/health`

```json
{
  "status": "ok",
  "service": "faultline-api",
  "version": "0.1.0",
  "database": "sqlite",
  "engine": { "name": "...", "model": "...", "simulated_data": true },
  "time": "2026-11-30T08:20:20.317945+00:00"
}
```

### `GET /api/overview`

Returns aggregated counts, recent runs, component status, and failure activity for the Command
Center. All values are derived from persisted completed simulations.

## Examples

### `GET /api/examples`

```json
{
  "scenarios": [{ "key": "basic-rag", "name": "Basic RAG system", "architecture": {}, "scenario": {} }],
  "comparison": { "architectures": { "a": {}, "b": {} }, "scenario": {} },
  "note": "..."
}
```

### `GET /api/examples/{key}`

One scenario bundle. Keys: `basic-rag`, `multi-provider`, `db-outage`, `rate-limited-agent`,
`cascading-failure`.

## Architectures

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/architectures?limit=50&offset=0` | List saved graphs |
| `POST` | `/api/architectures` | Create |
| `GET` | `/api/architectures/{id}` | Fetch one |
| `PUT` | `/api/architectures/{id}` | Replace |
| `DELETE` | `/api/architectures/{id}` | Delete (`204`) |
| `POST` | `/api/architectures/validate` | Validate an unsaved payload |
| `POST` | `/api/architectures/{id}/validate` | Validate a saved graph |

Create payload:

```json
{
  "architecture": {
    "name": "My RAG",
    "description": "Gateway, retriever, LLM, validator",
    "nodes": [],
    "edges": []
  }
}
```

Validation responses contain `valid`, `errors`, `warnings`, and stats such as failure domains and
the critical path.

## Simulations

### `POST /api/simulations` → `202`

```json
{
  "architecture_id": "arch_...",
  "scenario": {
    "name": "LLM outage",
    "description": "Primary provider fails for 10s.",
    "seed": 42,
    "requests": 300,
    "arrival_rate_rps": 20,
    "duration_s": 30,
    "request_timeout_ms": 8000,
    "warmup_requests": 20,
    "query_working_set": 32,
    "injections": []
  }
}
```

Use `architecture` (an inline `{name, description, nodes, edges}` object) instead of
`architecture_id` for unsaved graphs. The response contains the queued simulation meta, validation
warnings, and a `poll` URL.

### `GET /api/simulations`

Query: `limit`, `offset`, optional `status`. Returns measured summaries only.

### `GET /api/simulations/{id}`

Returns status, progress, summary, and — when complete — the full result. Query flags can omit the
large payloads:

- `include_result` (default `true`)
- `include_requests`
- `include_timeline`

### `GET /api/simulations/{id}/events?limit=500&offset=0&severity=&type=`

Paged timeline events. Events carry `seq`, simulated time `t`, `type`, `node_id`, `request_id`,
`severity`, `message`, and a structured `data` object.

### `GET /api/simulations/{id}/requests?limit=200&offset=0&success=`

Paged request records with latency, failed node, failure reason, failure chain, retries, fallback
use, cache hits, cost, and warmup flag.

### `POST /api/simulations/compare`

```json
{
  "scenario": {},
  "name": "A vs B",
  "architecture_a_id": "arch_...",
  "architecture_b_id": "arch_..."
}
```

You may supply inline architectures instead. Both sides run with the same scenario.

### `GET /api/simulations/comparisons` and `/api/simulations/comparisons/{id}`

List or fetch persisted A/B results.

## Reports

### `GET /api/reports?limit=20&offset=0`

Completed simulations only, with success rate, resilience score, recovery time, and failed
components.

### `GET /api/reports/{simulation_id}`

Report document. Query parameters:

| Parameter | Values | Effect |
| --- | --- | --- |
| `format` | `json` (default), `markdown` | Output format |
| `download` | `true` | `Content-Disposition: attachment` |

The JSON report includes:

1. Experiment configuration
2. Architecture and critical flow
3. Injection plan
4. Measured outcome
5. Per-component behaviour
6. Propagation edges with reasons
7. Root causes with scores and explanations
8. Recovery events
9. Recommendations with measured evidence
10. Measured vs theoretical comparison
11. Reproducibility (seed, engine, config SHA-256, command)
12. Limitations

## Rate limits and auth

There is no authentication or rate limiting in the open-source build. Put the API behind your own
gateway before exposing it publicly.
