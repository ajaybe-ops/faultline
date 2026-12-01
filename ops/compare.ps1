# Run the seed-42 remediation A/B against a running FAULTLINE API.
# Override the API origin with $env:FAULTLINE_API.
[CmdletBinding()]
param(
  [string]$Api = $(if ($env:FAULTLINE_API) { $env:FAULTLINE_API } else { "http://127.0.0.1:8000" })
)

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$body = Get-Content (Join-Path $here "compare-request.json") -Raw

$response = Invoke-RestMethod `
  -Uri "$Api/api/simulations/compare" `
  -Method Post `
  -ContentType "application/json" `
  -Body $body

[pscustomobject]@{
  id      = $response.id
  winner  = $response.comparison.winner
  verdict = $response.comparison.verdict
  seed    = $response.comparison.scenario.seed
  deltas  = $response.comparison.deltas
} | ConvertTo-Json -Depth 8
