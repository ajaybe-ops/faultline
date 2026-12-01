# Production deployment and scale notes

This is the deployable topology:

```text
Browser -> Vercel (Next.js, rootDir=frontend)
        -> Render Web Service (FastAPI, rootDir=backend)
        -> Render PostgreSQL
```

SQLite is for local development only. Everything below assumes PostgreSQL and
Alembic-owned schema.

> All FAULTLINE output remains **simulated**. Production hosting does not make
> the numbers production telemetry.

---

## 1. Backend on Render

### Blueprint (recommended)

The repository root contains [`render.yaml`](../render.yaml). In Render:

1. **New → Blueprint**, select the repository, apply.
2. Render creates `faultline-api` and `faultline-db`.
3. After the first deploy, open the API service and set the secret CORS value
   (see §3). `FAULTLINE_CORS_ORIGINS` is marked `sync: false` so it is not stored
   in git.
4. Copy the service URL, e.g. `https://faultline-api.onrender.com`.

The blueprint's commands are:

```text
Build: pip install -r requirements.txt && alembic upgrade head && python -m app.seed --if-empty
Start: uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers $WEB_CONCURRENCY
Health: /api/health
```

`python -m app.seed --if-empty` is deploy-safe: it does nothing when the database
already contains simulations. Never use `--reset` against production.

### Manual service (without the blueprint)

```text
Runtime:        Python 3.12
Root Directory: backend
Build Command:  pip install -r requirements.txt && alembic upgrade head && python -m app.seed --if-empty
Start Command:  uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers $WEB_CONCURRENCY
Health Check:   /api/health
```

Required environment variables:

| Key | Value |
| --- | --- |
| `PYTHON_VERSION` | `3.12.7` |
| `DATABASE_URL` | Render Postgres **Internal** connection string |
| `FAULTLINE_AUTO_CREATE_TABLES` | `0` |
| `FAULTLINE_CORS_ORIGINS` | `https://<your-app>.vercel.app` |
| `FAULTLINE_CORS_ORIGIN_REGEX` | `^https://faultline(-[a-z0-9-]+)?\.vercel\.app$` |
| `WEB_CONCURRENCY` | `2` |
| `FAULTLINE_SIM_WORKERS` | `2` |
| `FAULTLINE_SIM_QUEUE_LIMIT` | `128` |
| `FAULTLINE_COMPARE_CONCURRENCY` | `2` |
| `FAULTLINE_DB_POOL_SIZE` | `5` |
| `FAULTLINE_DB_MAX_OVERFLOW` | `5` |

### Running migrations

Migrations run in the build step above. To apply them manually from a Render
Shell or any machine with the production URL:

```bash
cd backend
export DATABASE_URL='postgresql://...'   # Render internal or external URL
alembic upgrade head
```

`backend/alembic/env.py` resolves the URL through `app.config.settings`, which
normalises `postgres://` and `postgresql://` to the psycopg 3 driver. The API
and Alembic therefore always target the same database.

### Verify

```bash
curl -s https://faultline-api.onrender.com/api/health
# {"status":"ok", ..., "database":"postgresql", ...}
```

---

## 2. Frontend on Vercel

1. **Add New → Project**, import the same repository.
2. **Root Directory: `frontend`** — this is required; the repository root is not
   a Next.js app.
3. Framework preset: **Next.js**. Install command stays `npm ci`; build command
   stays `npm run build` (also encoded in `frontend/vercel.json`).
4. Add the environment variable **before the first build**:

   | Key | Value |
   | --- | --- |
   | `NEXT_PUBLIC_FAULTLINE_API` | `https://faultline-api.onrender.com` |

   Use the exact Render origin, no trailing slash. Check **Production** and
   **Preview** so branch deployments work.
5. Deploy.

`NEXT_PUBLIC_FAULTLINE_API` is inlined by Next.js at **build time**
(`frontend/lib/api.ts`). If the Render URL changes, change the variable and
redeploy — editing it at runtime does nothing.

CLI alternative:

```bash
cd frontend
npx vercel link
npx vercel env add NEXT_PUBLIC_FAULTLINE_API production
# paste https://faultline-api.onrender.com
npx vercel --prod
```

### Custom domain

Add the domain in Vercel, then append its exact origin to
`FAULTLINE_CORS_ORIGINS` on Render (comma-separated). The regex only covers
`*.vercel.app` preview hosts.

---

## 3. CORS

The middleware in [`backend/app/main.py`](../backend/app/main.py) now supports
both an exact allow-list and a host regex:

```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)
```

Configuration:

```text
FAULTLINE_CORS_ORIGINS=https://faultline.vercel.app,https://faultline.example.com
FAULTLINE_CORS_ORIGIN_REGEX=^https://faultline(-[a-z0-9-]+)?\.vercel\.app$
```

- Use the exact production origin(s), with scheme, no trailing slash.
- The regex covers preview deployments whose subdomain changes per commit.
- Do **not** use `.*` or `https://.*`: any site could then call the API from a
  browser. Credentials are disabled, but a wildcard still enables abuse.
- Origins are matched against the browser `Origin` header. `curl` does not send
  one, so a successful `curl` does not prove CORS is configured.

Verify from a browser console on the Vercel domain:

```js
await fetch("https://faultline-api.onrender.com/api/health").then(r => r.json())
```

A CORS failure appears as a browser console error, not an HTTP status you can
see in `curl`.

---

## 4. Scale readiness: what breaks at 1,000 concurrent "Run Simulation" clicks

FAULTLINE's simulation loop is **Python CPU-bound** (a discrete-event scheduler
with generators). It is not I/O-bound, so adding async or more threads does not
create CPU. The bottlenecks, in order:

### 4.1 Simulation admission queue (fixed in this change)

Each uvicorn worker owns a `ThreadPoolExecutor`. Before this change its queue
was unbounded: 1,000 clicks queued 1,000 simulations and could exhaust memory.
Now `runner.submit` rejects beyond `FAULTLINE_SIM_QUEUE_LIMIT` in-flight jobs per
process and the API returns **429 + Retry-After** (`backend/app/services/runner.py`,
`backend/app/api/simulations.py`).

- `FAULTLINE_SIM_QUEUE_LIMIT` — max running + queued per process (default 256;
  blueprint sets 128).
- `FAULTLINE_SIM_WORKERS` — threads actually executing simulations per process.
- Capacity per instance ≈ `WEB_CONCURRENCY × FAULTLINE_SIM_WORKERS`.

**Do not set `SIM_WORKERS` above the vCPU count.** The GIL means extra threads
add context-switching, not throughput. On a 2 vCPU instance use
`WEB_CONCURRENCY=2`, `SIM_WORKERS=1`, or `WEB_CONCURRENCY=1`, `SIM_WORKERS=2`.

### 4.2 Inline A/B comparisons

`POST /api/simulations/compare` runs **two full simulations inside the request**
(`backend/app/services/comparison.py`). It is the heaviest endpoint. It is now
guarded by a per-process semaphore: excess requests get **503 + Retry-After**
instead of piling up.

- `FAULTLINE_COMPARE_CONCURRENCY` — simultaneous comparisons per process
  (default 2).
- Comparisons are not queued in the background. For a genuinely viral launch,
  move comparisons to the same background runner and poll for completion; that
  is a code change, not a config knob.

### 4.3 Database connection pool (fixed in this change)

The pool is per uvicorn worker. Defaults before this change were SQLAlchemy's
5 + 10 overflow. They are now explicit and tunable for PostgreSQL
(`backend/app/services/database.py`):

- `FAULTLINE_DB_POOL_SIZE` (default 5)
- `FAULTLINE_DB_MAX_OVERFLOW` (default 10)
- `FAULTLINE_DB_POOL_TIMEOUT` (default 30 s)
- `FAULTLINE_DB_POOL_RECYCLE` (default 1800 s)

Connection budget:

```text
WEB_CONCURRENCY × (POOL_SIZE + MAX_OVERFLOW) <= Postgres connection limit
```

For `WEB_CONCURRENCY=2` and `5+5`, that is 20 connections. Keep headroom for
migrations, the Render shell, and monitoring.

### 4.4 Large result payloads

Every completed simulation persists the **full result** (timeline + request
records) as JSON, plus a compact summary used by the UI. Two consequences:

- Writes are large; a burst of completions produces write amplification.
- `GET /api/simulations/{id}/events` and `/requests` load the whole JSON blob
  and filter/paginate **in Python** (`backend/app/api/simulations.py`). Under
  viral read load this is memory- and CPU-heavy.

Mitigations, in order of effort:

1. Lower `FAULTLINE_MAX_INLINE_REQUESTS` / `FAULTLINE_MAX_COMPARE_REQUESTS` so a
   single run cannot be huge.
2. Add a retention job that archives or deletes old results.
3. Move events/requests to their own table with SQL pagination. This is the real
   fix at scale.

### 4.5 Render instance size and process model

- Free instances sleep and have limited CPU/RAM. For a viral launch use a paid
  instance with at least 2 vCPU / 2 GB and enable horizontal scaling.
- The API is stateless: any instance can serve any request. Do not enable
  sticky sessions for the API.
- In-process background jobs mean a restart mid-run leaves rows in `running`.
  Add a startup reconciliation that marks stale rows failed, or move execution
  to a durable queue (Celery/RQ/SQS) for production-grade semantics.

### 4.6 Traffic control

There is no authentication or per-IP rate limit in the app. In front of Render,
put Cloudflare or a Render rate-limit rule on:

- `POST /api/simulations` and `POST /api/simulations/compare` — expensive.
- `POST /api/architectures` — write.

Read endpoints (`GET /api/overview`, `/api/reports`) are cheap relative to runs.

### 4.7 Load test before launch

```bash
# install: https://k6.io
k6 run - <<'EOF'
import http from "k6/http";
import { check } from "k6";
export const options = { vus: 200, duration: "60s" };
export default function () {
  const res = http.get("https://faultline-api.onrender.com/api/health");
  check(res, { "status is 200": (r) => r.status === 200 });
}
EOF
```

Then test the expensive path deliberately and confirm that overload returns
**429/503**, not timeouts or 500s:

```bash
hey -n 200 -c 20 -m POST \
  -H "Content-Type: application/json" \
  -d @ops/compare-request.json \
  https://faultline-api.onrender.com/api/simulations/compare
```

Observe Render metrics: CPU saturation, p95 latency, DB connections, memory.

---

## 5. Environment variable reference

| Variable | Default | Scope |
| --- | --- | --- |
| `DATABASE_URL` / `FAULTLINE_DATABASE_URL` | `sqlite:///./faultline.db` | API, Alembic |
| `FAULTLINE_AUTO_CREATE_TABLES` | `1` | API (set `0` in prod) |
| `FAULTLINE_CORS_ORIGINS` | localhost origins | API |
| `FAULTLINE_CORS_ORIGIN_REGEX` | unset | API |
| `WEB_CONCURRENCY` | `1` (uvicorn default) | Start command |
| `FAULTLINE_SIM_WORKERS` | `2` | API |
| `FAULTLINE_SIM_QUEUE_LIMIT` | `256` | API (`0` = unlimited) |
| `FAULTLINE_COMPARE_CONCURRENCY` | `2` | API (`0` = unlimited) |
| `FAULTLINE_MAX_INLINE_REQUESTS` | `20000` | API |
| `FAULTLINE_MAX_COMPARE_REQUESTS` | `2000` | API |
| `FAULTLINE_DB_POOL_SIZE` | `5` | API (Postgres) |
| `FAULTLINE_DB_MAX_OVERFLOW` | `10` | API (Postgres) |
| `FAULTLINE_DB_POOL_TIMEOUT` | `30` | API (Postgres) |
| `FAULTLINE_DB_POOL_RECYCLE` | `1800` | API (Postgres) |
| `NEXT_PUBLIC_FAULTLINE_API` | `http://localhost:8000` | Frontend build |

---

## 6. Go-live checklist

- [ ] Render blueprint applied; `alembic upgrade head` succeeded in the build log.
- [ ] `FAULTLINE_AUTO_CREATE_TABLES=0`.
- [ ] `FAULTLINE_CORS_ORIGINS` set to the exact Vercel origin.
- [ ] `/api/health` reports `"database":"postgresql"`.
- [ ] Vercel Root Directory is `frontend`; env var is set for Production and Preview.
- [ ] A browser fetch from the Vercel origin succeeds (CORS verified in devtools).
- [ ] `POST /api/simulations` returns `202`, reaches `completed`, and the report downloads.
- [ ] `POST /api/simulations/compare` returns a delta report on the pinned seed.
- [ ] Load test shows 429/503 under overload, no 500s, no memory growth.
- [ ] Database backups enabled.
