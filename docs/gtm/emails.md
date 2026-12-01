# Outreach email drafts

**Status: drafts, not sent.** Send only from a verified domain, one at a time,
after the public post is live. Replace bracketed fields. Do not add customer
logos, revenue, or hosted-URL claims.

Audience: SRE / platform / AI infrastructure engineers who own reliability for
LLM-backed systems. Tone: specific, short, no hype.

---

## Email 1 — cold introduction

**Subject:** A reproducible way to test your LLM fallback before an outage

Hi [Name],

I built an open-source simulator for AI system architectures. You describe the
graph and a fault plan, and it runs a seeded discrete-event simulation that
attributes failed requests to a causal chain. It is not an LLM and it is not
production telemetry; the output is labeled simulated.

The reason I am writing: the shipped experiment found a multi-provider fallback
that received 17 calls and zero successes under an 8 s deadline, because the
primary retries had already spent the budget. Raising the deadline moved success
from 47.0% to 50.2%. Fixing the breaker, the fallback budget, and the
single-point vector DB moved it to 99.6% at the same 12 s deadline (seed 42, all
simulated).

If that failure mode is familiar, the experiment is reproducible in a few
minutes and the repo is here:
https://github.com/ajaybe-ops/faultline

No signup. I would value a blunt reaction to whether the fault model matches
what you actually see.

[Your name]

---

## Email 2 — follow-up with a specific finding

**Subject:** Re: testing LLM fallbacks — the activation count is the tell

Hi [Name],

One detail worth adding to the last note. The useful metric was not the fallback
success rate in isolation; it was how many requests reached the fallback at all.

In the original architecture, the backup got 17 calls out of 265 failed
requests, and all 17 timed out. The fallback looked healthy in a diagram and had
no traffic to alert on. In the remediated arm, the breaker fast-fails the
primary, the fallback gets 436 calls, and 99.77% of them succeed. Same seed,
same scenario, only the architecture changed.

Sizing was the other half: `peak_rps * fallback_p95_seconds * 2`. For 20 rps and
a 1.5 s p95 that is about 60 concurrent calls, not "a second provider exists."

If you send me one architecture export and the fault you care about, I can point
to the payload that reproduces it. Happy to keep it to a short call or a
written reply, whichever is easier.

[Your name]

---

## Email 3 — the ask

**Subject:** Would a 20-minute failure review be useful?

Hi [Name],

Last note from me. If the simulator is relevant, the most useful next step is a
20-minute review: you bring one architecture and one failure you have seen (retry
storm, deadline exhaustion, shared failure domain), and we run it under a fixed
seed and compare two variants. You keep the JSON and the report.

If now is not the time, no problem — the repo is free and local, and the method
page states the limitations:
https://github.com/ajaybe-ops/faultline

Would [two specific times] work, or should I check back next quarter?

[Your name]

---

## Sending rules

- One recipient per email; no merged lists.
- Include a plain-text unsubscribe line if the sending platform requires it.
- Link the repository, not a gated demo.
- If asked for numbers, send the table with the seed and scenario and say
  "simulated." Never quote a production percentage.
- If asked about pricing, link `docs/gtm/pricing.md` copy once `/pricing` is
  live; do not promise a price that is not in Stripe.
