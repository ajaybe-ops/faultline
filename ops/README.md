# Remediation experiment (seed 42)

This directory contains the reproducible "original vs remediated" experiment:
the architecture JSON for both arms, the shared scenario, an applier that adapts
the patch to your own export, and a runner that measures the acceptance gates.

Everything here is **simulated** engine output. No production telemetry.

| File | Purpose |
| --- | --- |
| `architecture-a.json` | Original design: one VDB, no cache, 5 retries, disabled breaker, fallback in the same failure domain. |
| `architecture-b.json` | Remediated design: VDB replica + read-through cache, any-mode retriever, budgeted fallback. |
| `scenario-seed42.json` | Shared scenario: seed 42, 12 s deadline, VDB outage + LLM timeout. |
| `compare-request.json` | Exact `POST /api/simulations/compare` payload (A, B, scenario). |
| `ab_pipeline.py` | Builds both arms, validates, runs A/A/B, writes `ab-results.json`. |
| `apply_remediation.py` | Applies the same changes to *your* exported architecture by node type. |
| `compare.sh` / `compare.ps1` | Run the API comparison and print the verdict + deltas. |
| `ab-results.json` | Output of the last local run (seed 42). |

## Reproduce

```bash
# from the repository root
backend/.venv/Scripts/python.exe ops/ab_pipeline.py      # Windows
backend/.venv/bin/python ops/ab_pipeline.py              # macOS/Linux

# API path (API running on :8000)
bash ops/compare.sh
pwsh ops/compare.ps1
```

## Live API acceptance literal

The compare endpoint's canonical verdict for the shipped payload is exactly:

```text
B wins on measured success rate by 49.40 percentage points under the same seed and injections.
```

Acceptance for the release check is `winner == "b"`,
`deltas.success_rate_pp == 0.494`, and that verdict string. The shorter
"B wins by 49.40 percentage points." is not the shipped text; a run is not
failing because of the wording. `backend/tests/test_api.py` asserts only that
the verdict is present, so this literal is documentation of the current
contract, not a value pinned by a test. If the wording changes, update this
section and the release checklist together.

## Adapt it to your architecture

1. Export your architecture JSON from the Architecture Studio.
2. Apply the patch; node ids do not need to match the examples:

   ```bash
   python ops/apply_remediation.py my-architecture.json \
     -o ops/architecture-b.json \
     --rps 20 --fallback-p95-ms 1500 \
     --validate ops/scenario-seed42.json
   ```

3. Put your **original injection plan** into `scenario-seed42.json` (or a copy)
   and keep `seed: 42`. Do not change the seed between arms.
4. Re-run `ops/ab_pipeline.py` or the API comparison.

`request_timeout_ms` is a **scenario** field, not an architecture field. The
compare endpoint runs both arms under one scenario object, so raising it to
12000 applies to A and B equally. To isolate the deadline's contribution, run
the original architecture at 8000 and 12000 as separate single simulations
(`ab_pipeline.py` does this as the "A @ 8000 ms" row).

## Measured result of the shipped experiment

Scenario: seed 42, 520 requests, 20 rps, 40 s, working set 4096, VDB unavailable
for 12 s, primary LLM times out 90% for 14 s.

| Run | Success | Failed requests | VDB-fatal requests | Fallback activations | p95 |
| --- | --- | --- | --- | --- | --- |
| A @ 8000 ms (original) | 47.0% | 265 | 246 | 0 | 6333 ms |
| A @ 12000 ms (budget only) | 50.2% | 249 | 246 | 0 | 6883 ms |
| B @ 12000 ms (remediated) | **99.6%** | **2** | **0** | **435** | **3994 ms** |

Why the fallback was a false safety net in A: at 8 s, `llm_backup` received 17
calls and all 17 failed with `deadline_exceeded` — the primary retries had
already consumed the request budget. At 12 s only one call reached it. In B the
breaker fast-fails the primary and the fallback receives 436 calls with a 0.2%
failure rate.

## Gates (B vs A at the same 12 s deadline)

| Gate | Measured | Result |
| --- | --- | --- |
| VDB-fatal request impact down ≥ 70% | 246 → 0 (−100%) | PASS |
| Fallback success rate ≥ 80% | 99.77% over 436 calls | PASS |
| Overall success rate ≥ 95% | 99.6% | PASS |
| p95 below the 12 s deadline | 3994 ms | PASS |
| Recovery ≤ 10 s | 27.7 ms | PASS |
| No uncovered failed components | `llm` failed but is the injected target and was covered by 435 fallback successes | PASS |

**Gate correction:** `originated_failures` at the primary VDB does **not** drop
when you add a replica — the failed primary still originates failures. What
drops is *request impact*. The gate above measures failed requests whose causal
chain contains the VDB, which is the metric a redundancy fix is supposed to
move. Using the raw originated count would wrongly fail a working replica.

## Sizing the fallback

```
concurrency >= peak_rps x fallback_p95_seconds x 2 (headroom)
```

For 20 rps and a 1.5 s p95: `20 x 1.5 x 2 = 60` → 64. The applier computes this
from `--rps` and `--fallback-p95-ms`; measure the p95 from a baseline run rather
than guessing it in production.

## Caveats

- The cache can hide the primary VDB entirely on a small working set. This
  experiment uses a 4096-key set so the replica is actually exercised (231
  failover calls, zero failures). Re-run with your real query diversity.
- The 99.6% result depends on the injection plan above. Substitute your own and
  expect different absolute numbers; the gates, not the percentages, are the
  contract.
- These results do not prove anything about a real vector database. They prove
  the graph, budgets, and failover behave as configured under this fault model.
