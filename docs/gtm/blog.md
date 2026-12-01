# Blog draft — "The fallback that never fired"

**Status: draft, not published.** Target length ~1,000 words. Replace the repo
URL only if it changes. Keep every number labeled **simulated**.

---

We had a multi-provider LLM fallback. It passed review. It was in the diagram,
it had retries, and it was pointed at a second provider. Then we broke the
primary provider on purpose, and the fallback received zero successful calls.

That is the kind of bug that is hard to see in a dashboard, because there is no
traffic to the fallback to alert on. The request died before the fallback got a
turn. We built FAULTLINE to make that visible before production, and the
smallest useful output is the one below.

## What the tool is

FAULTLINE is a deterministic discrete-event simulator for AI system
architectures. You describe nodes (gateway, retriever, vector DB, primary LLM,
backup LLM, cache, queue) and edges (who calls whom, with what timeout). You
give it a scenario: request count, arrival rate, deadline, working-set size,
seed, and an injection plan (an outage window, latency, rate limiting, a
timeout). It runs the requests through the graph, records a timeline, and
attributes each failed request to a causal chain.

The core engine is not an LLM. It is a seeded event scheduler with per-attempt
random streams. Same architecture, scenario, and seed produce the same result,
which is what makes an A/B comparison meaningful: if both arms share one
scenario object and one seed, the difference is the architecture change, not
sampling noise. All of the numbers below are **simulated** output; this is a
model of an architecture, not production telemetry.

## The experiment

The repo ships a reproducible original-vs-remediated experiment, seed 42:

- 520 requests, 20 rps, 40 s, 4,096-key working set.
- The primary vector DB is unavailable for 12 s.
- The primary LLM times out 90% of the time for 14 s.
- Architecture A: one vector DB, no cache, five retries, circuit breaker
  disabled, fallback in the same failure domain.
- Architecture B: vector DB replica plus read-through cache, any-mode
  retriever, breaker enabled, budgeted fallback sized for the load.

The scenario keeps the seed fixed and changes the deadline only to isolate its
contribution. Here is what the engine measured:

| Run | Success | Failed requests | VDB-fatal requests | Fallback activations | p95 |
| --- | --- | --- | --- | --- | --- |
| A at 8,000 ms (original) | 47.0% | 265 | 246 | 0 | 6,333 ms |
| A at 12,000 ms (deadline only) | 50.2% | 249 | 246 | 0 | 6,883 ms |
| B at 12,000 ms (remediated) | **99.6%** | **2** | **0** | **435** | **3,994 ms** |

The like-for-like comparison is A and B at the same 12 s deadline: **50.2% to
99.6%**, a 49.4 percentage-point improvement. The 47.0% row is useful for the
narrative about the deadline, but it is not the fair baseline for the patch.

## Why the fallback never fired

In A at 8 s, the backup LLM received 17 calls and all 17 failed with
`deadline_exceeded`. The primary retries had already consumed the request
budget. By the time the code reached the fallback, there was no time left to
use it. At 12 s, only one call reached it. The fallback was not broken in
isolation; it was starved by the retry policy in front of it.

That is the difference between "we have a fallback" and "the fallback succeeds
under the fault we designed it for." The simulator reports both: activation
count and success rate over those activations. In A, the activation count is
the damning number.

In B, the breaker fast-fails the primary, so the fallback gets 436 calls and
fails 0.2% of them. The vector DB replica absorbs the outage: 231 failover
calls, zero failures. The cache helps, but the experiment deliberately uses a
4,096-key working set so the replica is actually exercised instead of hidden by
a tiny cache hit rate.

## The fix, in three parts

1. **Stop retrying into the deadline.** The breaker and a per-attempt budget
   leave time for the fallback. Retries are not free; they spend the same
   request deadline as the successful path.
2. **Size the fallback for the load.** A fallback pool needs roughly
   `peak_rps * fallback_p95_seconds * 2` of concurrency. For 20 rps and a 1.5 s
   p95, that is about 60; the example uses 64. Measure the p95 from a baseline
   run rather than guessing it.
3. **Remove the single point of failure, then verify the metric that should
   move.** Adding a replica does not reduce failures *originated* by the
   primary DB; it reduces *request impact*. The gate measures failed requests
   whose causal chain contains the vector DB. Using the raw originated count
   would wrongly fail a working replica.

That last point matters for how you review an architecture change. A metric can
be technically correct and still point at the wrong thing. The report states the
causal chain so the gate can be checked, not just the headline success rate.

## What this proves, and what it does not

It proves that, under this fault model, this graph with these budgets and this
failover configuration behaves as specified. It does not prove anything about a
real vector database or a real provider outage. The latency distribution is
synthetic and median-preserving, not a trace replay. Dependencies are evaluated
sequentially, so parallel branch latency is conservative. Cost figures are
user-configured estimates. A clean run at low severity is not proof of
resilience; raise the severity or duration to probe the next weakest link.

The honest way to use it is as a review instrument: change one thing, keep the
seed and scenario fixed, and ask which gate moved and why. If the answer is
"nothing moved," you have learned something too.

## Run it yourself

The OSS build is free and local. There is no account, no quota, and no network
call to a billing service; `FAULTLINE_AUTH_ENABLED=0` is the default:

```bash
git clone https://github.com/ajaybe-ops/faultline
cd faultline/backend
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt      # macOS/Linux: .venv/bin/pip
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m app.seed
.venv/Scripts/python -m uvicorn app.main:app --port 8000
```

Then `cd frontend && npm ci && npm run dev`, open the command center, and load
the shipped A/B. The exact payload is in `ops/compare-request.json`, and
`ops/ab_pipeline.py` reruns the table above. If you adapt the patch to your own
architecture, keep the seed fixed and substitute your real injection plan;
expect different absolute numbers. The gates, not the percentages, are the
contract.

If you have a failure mode the model is missing, open an issue with the
architecture and scenario JSON. That is more useful than a bug report about a
number.
