#!/usr/bin/env bash
# Run the seed-42 remediation A/B against a running FAULTLINE API.
# Requires curl and jq. Override the API origin with FAULTLINE_API.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
api="${FAULTLINE_API:-http://127.0.0.1:8000}"

curl --fail-with-body -sS \
  -X POST "$api/api/simulations/compare" \
  -H "Content-Type: application/json" \
  --data-binary "@${here}/compare-request.json" |
  jq '{
    id,
    verdict: .comparison.verdict,
    winner: .comparison.winner,
    deltas: .comparison.deltas,
    scenario_seed: .comparison.scenario.seed
  }'
