# Cloud billing launch — Phases 2–4

> **Status: NOT EXECUTED.** Every step below requires accounts, credentials, and
> a human decision (prices, domain, public posting). This document is the exact
> runbook, not a record of completed work. No URL, webhook, customer, or payment
> described here exists yet.

The code is ready to deploy: backend suite 48 passed, frontend 21 passed,
production build succeeds, e2e 6/6, CI green. What remains is provisioning and
publishing.

---

## 0. Launch blockers (resolve before charging anyone)

| # | Blocker | Why it matters | Fix |
| --- | --- | --- | --- |
| 1 | Frontend still reads `localStorage["faultline_token"]` | No Clerk session is sent, so a signed-in user is anonymous to the API | Wire Clerk `getToken()` into `frontend/lib/api.ts` (seam below) |
| 2 | No `/pricing` route | 402 payload advertises `upgrade_url: "/pricing"`; the dialog ignores it, but the URL is dead | Add the page (copy in `docs/gtm/pricing.md`) or change the payload |
| 3 | `FAULTLINE_BILLING_RETURN_URL` defaults to `/settings/billing`, which does not exist | Stripe success/cancel redirects would 404 after payment | Set it to a real route (e.g. `/`) or add `/settings/billing` |
| 4 | No API-key minting endpoint | `current_account` accepts `fl_live_…` keys, but nothing creates them | Not required for launch; document keys as unavailable |
| 5 | Prices are not decided | The code has credit allowances, not prices | Set Pro/Team prices in Stripe and in the pricing page; keep them consistent |

Do not enable `FAULTLINE_AUTH_ENABLED=1` until #1 and #3 are fixed, or users
will be asked to pay and then land on a 404.

---

## Phase 2 — Deploy staging

### 2.1 Clerk

1. Create a Clerk application. Copy the **Publishable key** and **Secret key**.
2. Enable Organizations if Team billing is per-org; otherwise `account_id` falls
   back to the user `sub`.
3. Record the instance issuer and JWKS URL:
   - `CLERK_ISSUER=https://<instance>.clerk.accounts.dev`
   - `CLERK_JWKS_URL=https://<instance>.clerk.accounts.dev/.well-known/jwks.json`
4. Add the staging and production origins to Clerk's allowed origins.
5. Frontend: `npm install @clerk/nextjs`, wrap the app in `<ClerkProvider>`, and
   expose a token getter to the API client. The intended seam is one function:

   ```ts
   // frontend/lib/api.ts
   let getToken: (() => Promise<string | null>) | null = null;
   export function setAuthTokenGetter(fn: () => Promise<string | null>) {
     getToken = fn;
   }
   // authHeaders() becomes async and calls await getToken()
   ```

   A small client component inside `<ClerkProvider>` calls
   `setAuthTokenGetter(useAuth().getToken)`. Do **not** keep the localStorage
   read as the primary path; it is only a placeholder.

### 2.2 Render (API + Postgres)

Apply `render.yaml`, then set these in the service (secrets via the dashboard,
never git):

```text
FAULTLINE_AUTH_ENABLED=1
CLERK_ISSUER=https://<instance>.clerk.accounts.dev
CLERK_JWKS_URL=https://<instance>.clerk.accounts.dev/.well-known/jwks.json

STRIPE_SECRET_KEY=sk_test_...            # test mode first
STRIPE_WEBHOOK_SECRET=whsec_...          # from the webhook endpoint / stripe listen
STRIPE_PRO_PRICE_ID=price_...
STRIPE_TEAM_PRICE_ID=price_...
STRIPE_METER_EVENT_NAME=faultline_simulation_credits

FAULTLINE_BILLING_RETURN_URL=https://<your-app>.vercel.app/
FAULTLINE_CREDITS_PER_BLOCK=500

# from the existing production hardening
FAULTLINE_CORS_ORIGINS=https://<your-app>.vercel.app
FAULTLINE_AUTO_CREATE_TABLES=0
```

The blueprint build command now installs both requirement files:

```text
pip install -r requirements.txt -r requirements-cloud.txt
  && alembic upgrade head
  && python -m app.seed --if-empty
```

Confirm in the build log that `alembic upgrade head` ran `0001` → `0002` against
Postgres, then verify the schema from a Render shell:

```sql
\d accounts
\d usage_events
\d architectures
\d simulations
\d comparisons
```

Expect `account_id` on all three tenant tables and the indexes listed in
`PHASE1_VERIFICATION.md`. The migration was verified on SQLite locally, not on
Postgres — this is the first Postgres run.

### 2.3 Vercel (frontend)

```text
Root Directory: frontend
NEXT_PUBLIC_FAULTLINE_API=https://<render-service>.onrender.com
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_...
CLERK_SECRET_KEY=sk_...
```

`NEXT_PUBLIC_FAULTLINE_API` is inlined at build time; redeploy after changing it.

### 2.4 Staging smoke (no billing yet)

1. `/api/health` returns `"database":"postgresql"`.
2. A browser fetch from the Vercel origin succeeds (CORS is browser-enforced;
   `curl` does not prove it).
3. `GET /api/account/usage` without a token returns **401**.
4. Sign in with Clerk, then `GET /api/account/usage` returns
   `plan:"free"`, `credits_total:100`, `credits_used:0`.
5. Run the seeded 520/20 simulation: it completes, and usage becomes **1**.
6. Create a second Clerk user and confirm it sees **none** of the first user's
   architectures, simulations, comparisons, or reports (this is the
   application-layer tenant scoping; RLS is not enabled).
7. Confirm the OSS path still works with `FAULTLINE_AUTH_ENABLED=0` on a
   separate local instance.

Stop here and report before enabling Stripe.

---

## Phase 3 — Billing test (Stripe test mode)

### 3.1 Stripe objects

1. **Billing meter**: `faultline_simulation_credits`, aggregation `sum`,
   customer mapping by `stripe_customer_id`. The code sends
   `stripe.billing.MeterEvent.create(identifier=f"sim:<id>", value=<credits>)`.
2. **Products/prices**: Pro and Team, monthly recurring. Copy both `price_…`
   IDs into Render. The app maps price → plan, so the IDs must match
   `STRIPE_PRO_PRICE_ID` / `STRIPE_TEAM_PRICE_ID`.
3. **Webhook endpoint**: `https://<render-service>.onrender.com/api/billing/webhook`
   with events:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`

   Copy its signing secret to `STRIPE_WEBHOOK_SECRET`. For local testing:

   ```bash
   stripe listen --forward-to http://127.0.0.1:8000/api/billing/webhook
   ```

### 3.2 Test the paywall

```bash
TOKEN='<clerk session jwt>'
API=https://<render-service>.onrender.com

# 1. free account
curl -s -H "Authorization: Bearer $TOKEN" $API/api/account/usage

# 2. spend credits (seeded scenario: 520 requested, 20 warmup = 1 credit)
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d @../ops/compare-request.json $API/api/simulations/compare

# 3. exhaust the free 100 credits, then expect 402
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"architecture_id":"arch_...","scenario":{...}}' \
  $API/api/simulations
```

Expected 402 body:

```json
{"detail":{"code":"quota_exceeded","message":"Monthly credit limit reached (100/100 credits used).",
 "details":{"upgrade_url":"/pricing","credits_used":100,"credits_included":100,"credits_required":1}}}
```

Keep the refusals distinct: **402** quota, **429** capacity, **503** comparison
busy. Overload tests must not turn any of them into a 500 or a timeout.

### 3.3 Test checkout and webhook

1. Click **Upgrade to Pro** in the app, or call
   `POST /api/billing/checkout?plan=pro`.
2. Pay with `4242 4242 4242 4242`, any future expiry, any CVC.
3. Watch `stripe listen` for `checkout.session.completed` and
   `customer.subscription.created`.
4. Confirm in the database (or `/api/account/usage`) that:
   - `accounts.stripe_customer_id` and `stripe_subscription_id` are set;
   - `plan` becomes `pro` and `credits_total` becomes `2,000`;
   - `period_start`/`period_end` come from the subscription.
5. Run a simulation and confirm a usage event moves `reserved` → `pending` →
   `sent` after the forwarder interval (15 s), with `stripe_event_id` populated.
6. Retry the same simulation id: **no second meter event** (the UNIQUE
   `simulation_id` and Stripe's `identifier` both refuse it).
7. Open the Customer Portal (`POST /api/billing/portal`) and cancel; confirm
   `customer.subscription.deleted` sets `plan="free"` and clears the period.

If checkout succeeds but `plan` stays `free`, the subscription event was not
delivered — check the webhook log and the price mapping.

### 3.4 Failure and retry

- Send a bad signature: expect **400**, no state change.
- Stop Stripe forwarding: events stay `pending`, `attempts` increments, and
  after 8 attempts they become `failed` (still counted against quota).
- A failed simulation releases its reservation (`credits=0`, `released`), so the
  quota returns.

### 3.5 Evidence to capture

Screenshots of: the free usage meter, the 402 upgrade dialog, Stripe Checkout,
the Stripe webhook delivery detail (status + event types), the paid usage meter,
and the event rows (`reserved`/`sent`). Record the Stripe test-mode IDs. These
are the artifacts that prove Phase 3; do not describe them until they exist.

---

## Phase 4 — Go to market

Assets are drafted in `docs/gtm/`:

| File | Contents |
| --- | --- |
| `show-hn.md` | Show HN title and body |
| `blog.md` | ~1,000-word technical post (50.2% → 99.6%) |
| `emails.md` | 3 outreach emails |
| `pricing.md` | Pricing page copy (prices are placeholders) |

### 4.1 Preconditions

- Phase 3 evidence captured.
- A public URL that works without a signup wall for the OSS path, or a clear
  "run it locally in one command" section (HN expects the artifact, not a demo
  gate).
- `/pricing` live and consistent with Stripe.
- No fabricated metrics anywhere. Every result is labeled **simulated**, with
  seed 42 and the scenario config.

### 4.2 Publish order

1. Merge and deploy the Clerk frontend work; re-run the Phase 2 smoke.
2. Publish the blog at a stable URL. Add the canonical link to the README.
3. Post Show HN linking the repository (and the blog in a comment, not the URL
   field, if the repo is the artifact). Post under the user's account.
4. Send the three emails from a verified domain (Resend/Postmark), one at a
   time, after the post is live.
5. Track signups, activation (first completed simulation), and paying accounts
   from Clerk and Stripe dashboards. Do not estimate or round these into a
   claim; report the dashboard numbers with a date.

### 4.3 What not to say

- Do not call simulated results production telemetry.
- Do not cite 99.6% without "simulated, seed 42, 12 s deadline, 4096-key working
  set" and the caveat that the patch must be validated on the reader's own
  architecture.
- Do not claim customers, revenue, uptime, or a hosted URL that is not live.
- Do not present the 47.0% row as the like-for-like baseline; it is the original
  8 s configuration. The like-for-like comparison is **50.2% → 99.6%** at the
  same 12 s deadline.

---

## Rollback

1. Set `FAULTLINE_AUTH_ENABLED=0` on Render. The API immediately returns to the
   unlimited local-account path; billing endpoints 404 and the frontend hides
   all billing UI.
2. Stop the forwarder by leaving `STRIPE_SECRET_KEY` unset.
3. Keep the schema. `account_id` defaults to `local`; no data is lost.
4. Revert the Vercel deploy to the previous build if the Clerk integration is
   the problem. The API remains backward compatible.
