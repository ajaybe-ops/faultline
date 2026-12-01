# Deployment

FAULTLINE has three deployable pieces: the FastAPI API, the Next.js frontend, and a database. SQLite
is the zero-setup default; PostgreSQL is recommended for anything shared or long-lived.

For the full production runbook — Render blueprint details, Vercel settings, CORS, and the viral-load
bottleneck analysis — see [PRODUCTION.md](PRODUCTION.md).

## Local development

See the root [README](../README.md#quick-start). The short version:

```bash
# API
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python -m app.seed --reset
uvicorn app.main:app --reload --port 8000

# Web
cd frontend
npm ci
npm run dev
```

## Docker Compose

```bash
docker compose up --build
```

Services:

| Service | Port | Notes |
| --- | --- | --- |
| `web` | 3000 | Next.js standalone build |
| `api` | 8000 | Migrates and seeds on boot |
| `db` | 5432 | PostgreSQL 16, persisted in `faultline-pgdata` |

The frontend build receives `NEXT_PUBLIC_FAULTLINE_API=http://localhost:8000`, which is the address a
browser on the host can reach. Change the build arg if the API is published elsewhere.

## Render (API + PostgreSQL)

1. Push the repository to GitHub.
2. In Render, choose **New → Blueprint** and select the repository. Render reads `render.yaml`.
3. After the API deploys, copy its public URL.
4. Set `FAULTLINE_CORS_ORIGINS` on the API service to the exact frontend origin, for example
   `https://faultline.vercel.app`. Preview deployments are covered by
   `FAULTLINE_CORS_ORIGIN_REGEX` (`^https://faultline(-[a-z0-9-]+)?\.vercel\.app$`).
5. The blueprint runs `alembic upgrade head` and `python -m app.seed --if-empty` during the build.
   `--if-empty` is deploy-safe: it does nothing once simulations exist. Never use `--reset` in
   production.

If you deploy the API without the blueprint, use:

```text
Build: pip install -r requirements.txt && alembic upgrade head && python -m app.seed --if-empty
Start: uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers $WEB_CONCURRENCY
Env:   DATABASE_URL=<postgres connection string>
       FAULTLINE_CORS_ORIGINS=<frontend origin>
       FAULTLINE_CORS_ORIGIN_REGEX=^https://faultline(-[a-z0-9-]+)?\.vercel\.app$
       FAULTLINE_AUTO_CREATE_TABLES=0
       WEB_CONCURRENCY=2
       FAULTLINE_SIM_WORKERS=2
       FAULTLINE_SIM_QUEUE_LIMIT=128
```

`postgres://` and `postgresql://` URLs are normalized to the psycopg 3 driver automatically.

Migrations must be applied against the production database. The build step does it; to run them
manually:

```bash
cd backend
DATABASE_URL='postgresql://...' alembic upgrade head
```

## Vercel (frontend)

1. Import the repository.
2. Set **Root Directory** to `frontend`.
3. Framework preset: Next.js.
4. Add `NEXT_PUBLIC_FAULTLINE_API=https://your-api-host` to Production and Preview environments
   **before the first build**.
5. Deploy.

`NEXT_PUBLIC_FAULTLINE_API` is inlined at build time. If the API URL changes, redeploy the frontend.
See [PRODUCTION.md](PRODUCTION.md) for the CLI flow and custom domains.

## Any container host

Build and run the images directly:

```bash
docker build -t faultline-api ./backend
docker build -t faultline-web ./frontend \
  --build-arg NEXT_PUBLIC_FAULTLINE_API=https://api.example.com

docker run -p 8000:8000 \
  -e DATABASE_URL=postgresql://user:pass@host:5432/faultline \
  -e FAULTLINE_CORS_ORIGINS=https://app.example.com \
  faultline-api

docker run -p 3000:3000 faultline-web
```

The API image runs as a non-root user and exposes a health check at `/api/health`.

## Database operations

Apply migrations:

```bash
cd backend
alembic upgrade head
```

Create a new migration after changing models:

```bash
cd backend
alembic revision --autogenerate -m "describe the change"
```

Seed or reseed examples:

```bash
python -m app.seed            # add missing examples
python -m app.seed --reset    # delete all rows first
```

`--reset` is destructive. Never use it against a shared production database.

## Production checklist

- Set a real PostgreSQL URL in `DATABASE_URL`.
- Set `FAULTLINE_CORS_ORIGINS` to the exact frontend origins (comma-separated, no wildcards).
- Optionally set `FAULTLINE_CORS_ORIGIN_REGEX` for Vercel preview hosts.
- Set `FAULTLINE_AUTO_CREATE_TABLES=0` so Alembic owns the schema.
- Keep `WEB_CONCURRENCY × FAULTLINE_SIM_WORKERS` at or below the instance vCPU count.
- Bound admission with `FAULTLINE_SIM_QUEUE_LIMIT` and `FAULTLINE_COMPARE_CONCURRENCY`.
- Budget database connections: `WEB_CONCURRENCY × (POOL_SIZE + MAX_OVERFLOW)`.
- Put the API behind HTTPS and a request timeout longer than your largest simulation.
- Back up the database if experiment history matters.
- Remember that all reported values are simulated; do not present them as production SLO evidence.

## Troubleshooting

**The UI says the API is offline.** Check `curl http://127.0.0.1:8000/api/health` and confirm
`NEXT_PUBLIC_FAULTLINE_API` matches the reachable API origin.

**CORS errors in the browser.** Add the frontend origin to `FAULTLINE_CORS_ORIGINS` and restart the
API. Origins must include the scheme and port.

**Simulations stay queued.** Check the API logs. The background runner may have exhausted its worker
pool, or the process may have restarted mid-run.

**SQLite write errors under load.** Use PostgreSQL for concurrent writers. SQLite is intended for
local use and demos.

**Alembic says the database is not up to date.** Run `alembic upgrade head` from `backend/`. Do not
mix `FAULTLINE_AUTO_CREATE_TABLES=1` with an unapplied migration history on an existing database.
