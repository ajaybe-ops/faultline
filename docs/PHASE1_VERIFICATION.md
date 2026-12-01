# Phase 1 verification — billing, metering, and tenant scoping

Status: **COMPLETE (local).** Phases 2–4 (cloud deploy, live Stripe test,
public launch) are **not executed**; see [`BILLING_LAUNCH.md`](BILLING_LAUNCH.md).

Everything below was run on Windows against commit `dcde73b` (plus the
pre-check fix and cloud build command noted at the end). All simulation output
is **simulated** engine output, not production telemetry.

---

## 1. What shipped

### Backend

| File | Purpose |
| --- | --- |
| `backend/alembic/versions/0002_billing_and_usage.py` | `accounts`, `usage_events`, and `account_id` on the three tenant tables |
| `backend/app/billing/plans.py` | Plan credits, retention, and lanes |
| `backend/app/billing/metering.py` | Credit math, reservations, finalize/release, Stripe outbox |
| `backend/app/billing/paywall.py` | `current_account`, `enforce_credits`, 402 shape, local unlimited account |
| `backend/app/api/account.py` | `/api/account`, `/api/account/usage` (404 in local mode) |
| `backend/app/api/billing.py` | Checkout, Customer Portal, signed webhook (404 in local mode) |
| `backend/tests/test_billing.py` | 5 credit/lifecycle/paywall tests |
| `backend/tests/test_tenant_scope.py` | 3 cross-tenant isolation tests |
| `backend/requirements-cloud.txt` | `stripe`, `PyJWT[crypto]` (lazy imports; optional locally) |

### Frontend

| File | Purpose |
| --- | --- |
| `frontend/lib/billing.ts` | Usage/checkout/portal client; returns `null` for a local API |
| `frontend/lib/billing-events.ts` | Shared event names for 402 handling |
| `frontend/components/usage-meter.tsx` | Sidebar credit meter; renders `null` in OSS |
| `frontend/components/upgrade-dialog.tsx` | Single 402/upgrade dialog host; renders `null` in OSS |
| `frontend/lib/api.ts` | Bearer header when a token exists; dispatches the 402 event |
| `frontend/lib/billing.test.ts` | 3 unit tests |

---

## 2. Backend suite

```text
cd backend
.\.venv\Scripts\python.exe -m pytest -q
................................................                         [100%]
48 passed, 1 warning in 1.49s
```

The one warning is upstream: `StarletteDeprecationWarning` about
`starlette.testclient`/`httpx`. No test is skipped.

Billing tests cover:

- ceil billing at 1/500 with a one-credit minimum;
- `billable_requests(520, 20) == 500` and the 520/20 A/B costing 2 credits;
- a 5,000-per-arm comparison costing 20;
- reservation → measured finalize (`reserved` → `pending`, 480 requests → 1 credit);
- failed run release (`released`, quota returns to 0);
- 402 `quota_exceeded` with the upgrade payload;
- the local account being unlimited.

Tenant tests override `current_account` with account A and assert that A cannot
list or fetch B's architectures, simulations, reports, comparisons, or overview
aggregates.

---

## 3. Migration on a fresh database

Run against a new SQLite file with `FAULTLINE_DATABASE_URL` set:

```text
alembic upgrade head
INFO  [alembic.runtime.migration] Running upgrade  -> 0001, Initial FAULTLINE schema.
INFO  [alembic.runtime.migration] Running upgrade 0001 -> 0002, Usage metering, billing accounts, and tenant columns.
```

Schema observed:

```text
TABLES: accounts, alembic_version, architectures, comparisons, simulations, usage_events
architectures.account_id present: True
simulations.account_id present: True
comparisons.account_id present: True
accounts cols: account_id, clerk_org_id, email, plan, stripe_customer_id,
               stripe_subscription_id, period_start, period_end, api_key_hash,
               api_key_prefix, created_at, updated_at
usage_events cols: id, account_id, simulation_id, credits, requests,
                   config_sha256, engine_version, occurred_at, stripe_state,
                   stripe_event_id, attempts, last_error
INDEXES: ix_architectures_account_id, ix_comparisons_account_id,
         ix_comparisons_created_at, ix_simulations_account_id,
         ix_simulations_created_at, ix_simulations_status,
         ix_usage_events_account_occurred, ix_usage_events_stripe_state,
         plus primary-key and UNIQUE indexes
```

Postgres was **not** available locally, so the migration was verified on SQLite
only. The migration file is dialect-neutral (no SQLite-only DDL); the first
cloud deploy must run it against Postgres and confirm the same tables and
`account_id` columns (Phase 2 checklist).

---

## 4. Seed and local data

```text
python -m app.seed --reset
database cleared
... 6 runs + 1 A/B comparison ...
architectures: 8 rows
simulations: 6 rows
comparisons: 1 row
accounts: 0 rows
usage_events: 0 rows
simulation account_ids: ['local']
comparison account_ids: ['local']
architecture account_ids: ['local']
```

The demo database is populated from real engine runs, not mock rows. Later e2e
runs added rows to the local dev database (harmless; `--reset` restores it).

---

## 5. Frontend checks

```text
npm run typecheck   # no output, exit 0
npm run lint        # no output, exit 0
npm run test        # 3 files, 21 tests passed
npm run build       # compiled; 10 routes emitted
npm run test:e2e    # 6 passed (10.2s) against the production build
```

The first e2e attempt failed 6/6 because Playwright reused a running `next dev`
server (HMR websocket errors, stale data). After stopping the dev server,
deleting `.next`, rebuilding, and running `npm run start`, all six passed. This
is a test-harness issue, not a product regression.

CI on `dcde73b`: **success** — Backend 24 s, Frontend checks 49 s, Browser
tests 1 m 20 s (6 passed).

---

## 6. OSS invariance (must not regress)

With `FAULTLINE_AUTH_ENABLED=0`:

```text
GET /api/health          -> 200 {"status":"ok","database":"sqlite",...}
GET /api/overview        -> 200, seeded aggregates
GET /api/architectures   -> 200, 8 items
GET /api/simulations     -> 200, 6 items (seeded)
GET /api/account/usage   -> 404
```

Browser at the production build (`npm run start`, `127.0.0.1:3000`):

- Command Center rendered `System resilience overview` with persisted runs.
- No `credits` or `upgrade` text anywhere in the DOM.
- **Zero** requests to `/api/account/usage`.
- Zero console errors.
- The mobile drawer shows nav and API status only, with no credit meter.

The UI check is structural, not just visual: the two billing components
early-return `null` for a loopback `API_BASE`, so they cannot accidentally show
`0 / 100` or a dead upgrade button locally.

---

## 7. Bugs found and fixed

1. **Warmup was billed.** The original path charged `scenario.requests`, but the
   engine discards `warmup_requests`. The shipped 520/20 run measured 500 and
   was billed 2 credits instead of 1. Fixed with `billable_requests()` and used
   in the reservation and the A/B cost. The comparison now bills the sum of the
   measured arms (520/20 → 2 credits; 5,000/arm → 20).
2. **The simulation 402 pre-check disagreed with the reservation.** It used the
   requested size while the reservation used the measured size, so a user with 1
   credit left could be refused a run that actually costs 1. Fixed to use
   `billable_requests()` on both sides.
3. **`finalize()` overwrote the admission config hash with a hash of the result.**
   `usage_events.config_sha256` records what was simulated; hashing the result
   made two runs of the same config incomparable. The reservation hash is now
   preserved.
4. **Unknown checkout plans fell through to the Team price.** `plan` is now
   validated (`pro`/`team`) before selecting a price, so a typo cannot open a
   checkout for the wrong plan.

All fixes keep the suite green (48 passed). The credit-math and reservation
lifecycle fixes are covered by `test_billing.py`; the checkout-plan validation
and the config-hash fix are not separately unit-tested.

---

## 8. Reproduce this phase

```powershell
# backend
cd backend
.\.venv\Scripts\python.exe -m pytest -q
$env:FAULTLINE_DATABASE_URL = "sqlite:///./verify.db"
.\.venv\Scripts\python.exe -m alembic upgrade head
.\\.venv\\Scripts\\python.exe -m app.seed --reset

# frontend
cd ..\frontend
npm ci
npm run typecheck
npm run lint
npm run test
npm run build
npm run test:e2e        # backend must be running; do not set CI=1 locally

# local app
cd ..\backend
$env:FAULTLINE_AUTH_ENABLED = "0"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
cd ..\frontend
npm run start
```

---

## 9. Explicit non-claims

- No cloud URL, Stripe product, webhook, Clerk application, or customer exists
  as a result of this phase.
- No real payment was taken.
- No Postgres migration was run.
- No screenshot in this document is production evidence; the app itself is
  labeled **SIMULATED DATA** on every surface.
