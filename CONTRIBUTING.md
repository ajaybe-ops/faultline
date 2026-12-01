# Contributing to FAULTLINE

Thanks for helping improve FAULTLINE. This project values determinism, provenance, and honest
reporting more than feature volume.

## Development setup

```bash
git clone https://github.com/ajaybe-ops/faultline.git
cd faultline

# Backend
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python -m app.seed --reset

# Frontend (second terminal)
cd frontend
npm ci
npm run dev
```

## Before opening a pull request

Run the same checks as CI:

```bash
cd backend && pytest -q

cd frontend
npm run typecheck
npm run lint
npm run test
npm run build
npx playwright test        # with the API running and a production build
```

A pull request should pass all of them. If a check cannot run in your environment, say so explicitly
in the description.

## Non-negotiable invariants

1. **Determinism.** Given the same architecture, scenario, seed, and engine version, the event
   timeline and metrics must be identical across runs and processes. `tests/test_engine.py` includes
   a cross-process check. Do not introduce global RNG state, unordered iteration that affects draws,
   wall-clock reads, or thread-dependent ordering.
2. **Provenance.** Never label simulated output as measured production data. Theoretical estimates
   must stay in their own labelled fields and must not be merged into measured deltas.
3. **No fabricated metrics.** Every displayed number must trace to a request record, a node counter,
   an event, or an explicitly labelled analytic estimate.
4. **No paid API dependency for the core flow.** The app must run fully offline with SQLite and no
   credentials.
5. **Reports are evidence.** If you add a metric, add it to the report and explain its formula.

## Changing the engine

- Prefer extending `RequestRecord`, `NodeSummary`, or `TimelineEvent` over adding derived numbers in
  the UI.
- Keep analysis pure: `analysis.py` may read records and counters, but must not guess missing data.
- If behaviour changes outcomes, bump `settings.version` and update the methodology page.
- Add a test that pins the new behaviour, preferably with a fixed seed and exact expectations where
  feasible.
- Document any new injection kind in `docs/ARCHITECTURE.md`, the methodology page, and the README
  table.

## Adding a scenario

1. Add a builder to `backend/app/scenarios/library.py`.
2. Register it in `all_bundles()` and, if it belongs in the catalog, in `catalog()`.
3. Give it a stable key, seed, request count, and description that states the injected fault.
4. Run `python -m app.seed --reset` and verify the result is plausible.
5. Add an API test if it introduces a new payload shape.

## Frontend conventions

- TypeScript strict mode is on; avoid `any`.
- Match the existing design-system primitives in `components/ui.tsx`.
- Charts must consume backend fields rather than recomputing metrics.
- Keep the `SIMULATED DATA` marker visible on data views.
- React Flow v13 uses changesets (`NodeChangeset`, `EdgeChangeset`), not raw change arrays.
- Accessibility: every icon-only control needs an `aria-label`.

## Commit style

Short imperative subjects, for example:

```text
Add cascading injection chain validation
Fix recovery-time boundary at final injection
Document PostgreSQL deployment
```

## Reporting bugs

Include:

- the seed and scenario configuration (or a report JSON)
- the engine version from `/api/health`
- whether the database is SQLite or PostgreSQL
- the exact request/response if the API is involved
- logs from the API process

Security issues should be reported privately rather than in a public issue.

## License

By contributing, you agree that your contribution is licensed under the MIT License.
