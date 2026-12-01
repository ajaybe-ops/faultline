# Show HN draft

**Status: draft, not posted.** Post from the project owner's account. Do not
claim a hosted URL or customer numbers until they exist.

---

**Title**

Show HN: FAULTLINE – break your AI system on purpose, before production does

**Body**

I built a deterministic failure simulator for AI systems. You describe the
architecture (gateway, retriever, vector DB, LLM, fallback, cache, queue), pick
a fault plan (outage, latency, rate limit, timeout), and it runs a seeded
discrete-event simulation over the graph. Same seed and config, same result.

The thing I wanted to see was causal propagation: not "the LLM failed" but
which requests died because of it, how long recovery took, and whether the
fallback actually helped. The included experiment is a good example: a
multi-provider fallback that looked like a safety net but received zero
successful calls under an 8 s deadline. Raising the deadline to 12 s moved
success from 47.0% to 50.2%. Fixing the breaker, the fallback budget, and the
single-point vector DB moved it to 99.6% at the same 12 s deadline. All of those
numbers are simulated engine output, seed 42, with the scenario in the repo.

Two things that are different from a dashboard or an LLM-generated guess:

1. The engine is deterministic and inspectable. It is a discrete-event
   scheduler with per-attempt RNG streams, not a language model. No paid LLM
   API is in the core loop.
2. A/B comparison runs both architectures under one scenario object and one
   seed, so the delta is the architecture change, not sampling noise.

It is open source and runs locally with SQLite, no account:

```bash
git clone https://github.com/ajaybe-ops/faultline
cd faultline/backend && python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m app.seed
.venv/Scripts/python -m uvicorn app.main:app --port 8000
# frontend in a second terminal: cd frontend && npm ci && npm run dev
```

What I am looking for feedback on:

- Is the fault model useful for the failures you actually see (retry storms,
  deadline exhaustion, shared failure domains), or is it too synthetic?
- Which components/injections are missing for your stack?
- Is the seed-42 A/B format a useful way to review an architecture change, or
  would you rather diff a real incident trace?

Limitations are documented in the repo: synthetic latency distribution, no
trace replay, sequential dependency evaluation makes parallel latency
conservative, and cost figures are user-configured estimates. A clean run is not
proof of resilience. If you cite a number, cite it as simulated with the seed
and scenario.

Happy to answer questions about the scheduler, the graph model, or the
remediation math.
