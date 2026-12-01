# Pricing page copy

**Status: draft, not published.** Prices are **placeholders**. Set the real
numbers in Stripe and replace `<PRO_PRICE>` / `<TEAM_PRICE>` before publishing.
Do not publish a price that is not also configured in `STRIPE_PRO_PRICE_ID` /
`STRIPE_TEAM_PRICE_ID`, or checkout will fail.

The allowances below match `backend/app/billing/plans.py`. The OSS build is free
and unlimited locally; billing exists only on the hosted service.

---

## Heading

**Run the failure before production does.**

Simulate your architecture, break it on purpose, and compare two designs under
one seed. Every result is simulated engine output, not production telemetry.

---

## Plans

### Open source — $0, forever

- The full deterministic engine
- Unlimited local runs with SQLite
- No account, no quota, no network call to billing
- Set `FAULTLINE_AUTH_ENABLED=0` (default) and nothing is metered

```bash
git clone https://github.com/ajaybe-ops/faultline
```

### Free — $0

- **100 credits / month**
- 7-day run retention
- Shared simulation lane
- 1 credit per 500 measured requests, rounded up
- An A/B comparison costs the sum of both arms

100 credits is 100 single runs of 500 measured requests, or 50 A/B comparisons
at 500 per arm. Warmup requests are discarded by the engine and are not billed.

### Pro — `<PRO_PRICE>` / month

- **2,000 credits / month**
- 90-day run retention
- Priority lane (no shared-capacity 429s)
- Same deterministic engine and seed-42 reproducibility
- Stripe Customer Portal for invoices and cancellation

### Team — `<TEAM_PRICE>` / month

- **10,000 credits / month**
- 365-day run retention
- Dedicated lane
- Everything in Pro
- Org-level accounts through Clerk

### Enterprise — talk to us

- Unlimited credits
- Custom retention
- Self-hosted or private deployment
- Security review and invoicing

---

## How credits work

- **1 credit per 500 measured requests**, rounded up, minimum 1.
- Warmup is discarded before measurement, so it is not charged.
- An A/B comparison runs both arms and costs the sum. The shipped 520-request /
  20-warmup scenario measures 500 per arm, so the comparison costs **2 credits**.
- A 5,000-request-per-arm comparison costs **20 credits**, because that is what
  it consumes.
- Credits are reserved when a run is admitted and finalized when it completes. A
  failed run releases its reservation.
- The three refusals are distinct: **402** means the monthly quota is exhausted,
  **429** means the shared lane is saturated, and **503** means the comparison
  slot is busy. Retry 429/503; 402 needs an upgrade or a new period.

All runs are simulated. FAULTLINE does not touch production traffic, and a clean
run is not proof of resilience.

---

## FAQ

**Is the open-source version limited?**
No. The engine, the UI, and the reports are the same. Billing is a hosted
convenience, not a feature gate.

**What counts as a request?**
A simulated request that reaches measurement. Warmup requests are excluded.

**Can I keep my data?**
Every run exports JSON and Markdown. Retention is per plan; export before it
expires.

**Do you use an LLM to generate results?**
No paid LLM API is in the core simulator. It is a deterministic discrete-event
engine with per-attempt RNG streams.

**What if I need more than 10,000 credits?**
Team can be expanded, or use Enterprise for unlimited runs and a private
deployment.
