"""Seed the local database with reproducible example experiments.

Usage:
    python -m app.seed            # add missing examples
    python -m app.seed --reset    # delete all data first

The Command Center is populated from real engine runs, not mock rows.
"""

from __future__ import annotations

import argparse

from sqlalchemy import delete, func, select

from .engine.analysis import run_simulation
from .engine.models import ArchitectureSpec, ScenarioSpec
from .models.db import ArchitectureRow, ComparisonRow, SimulationRow
from .scenarios.library import (
    all_bundles,
    basic_rag,
    comparison_scenario,
    hardened,
    single_provider,
)
from .services import repository
from .services.comparison import compare_architectures
from .services.database import SessionLocal, init_db


def _ensure_architecture(session, spec: ArchitectureSpec) -> ArchitectureRow:
    row = session.get(ArchitectureRow, spec.id)
    if row is None:
        row = repository.create_architecture(session, spec)
    return row


def _ensure_experiment(session, name: str, architecture: ArchitectureSpec, scenario: ScenarioSpec):
    existing = session.scalar(
        select(SimulationRow).where(
            SimulationRow.name == name,
            SimulationRow.architecture_id == architecture.id,
        )
    )
    if existing is not None and existing.status == "completed":
        print(f"  skip  {name}")
        return existing
    print(f"  run   {name}")
    result = run_simulation(architecture, scenario)
    row = repository.create_simulation(
        session,
        architecture=architecture,
        scenario=scenario,
        name=name,
        architecture_id=architecture.id,
    )
    result.simulation_id = row.id
    payload = result.model_dump(mode="json")
    repository.mark_running(session, row.id)
    repository.mark_completed(session, row.id, payload, repository.compact_summary(payload))
    print(
        f"        success={result.summary.success_rate:.1%} "
        f"score={result.summary.resilience_score} "
        f"p95={result.summary.latency_p95_ms:.0f}ms"
    )
    return row


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed FAULTLINE example data")
    parser.add_argument("--reset", action="store_true", help="delete existing rows")
    parser.add_argument(
        "--if-empty",
        action="store_true",
        help="seed only when the database has no simulations (safe for deploys)",
    )
    args = parser.parse_args()

    init_db()
    with SessionLocal() as session:
        if args.reset:
            session.execute(delete(SimulationRow))
            session.execute(delete(ComparisonRow))
            session.execute(delete(ArchitectureRow))
            session.commit()
            print("database cleared")

        if args.if_empty:
            existing = session.scalar(select(func.count()).select_from(SimulationRow))
            if existing:
                print(f"database already has {existing} simulations; skipping seed")
                return

        for bundle in all_bundles():
            _ensure_architecture(session, bundle.architecture)
            _ensure_experiment(
                session,
                f"{bundle.name} · {bundle.scenario.name}",
                bundle.architecture,
                bundle.scenario,
            )

        baseline_bundle = basic_rag()
        _ensure_architecture(session, baseline_bundle.architecture)
        baseline = baseline_bundle.scenario.model_copy(
            update={
                "name": "Baseline · no faults",
                "description": (
                    "Clean reference run with no injected failures. Establishes the "
                    "architecture's nominal success rate, latency distribution, and cost "
                    "under the same load profile used by the fault experiments."
                ),
                "injections": [],
            }
        )
        _ensure_experiment(
            session,
            "Basic RAG · baseline (no faults)",
            baseline_bundle.architecture,
            baseline,
        )

        arch_a = single_provider()
        arch_b = hardened()
        _ensure_architecture(session, arch_a)
        _ensure_architecture(session, arch_b)
        scenario = comparison_scenario()
        existing_cmp = session.scalar(
            select(ComparisonRow).where(ComparisonRow.name == "A/B · LLM outage")
        )
        if existing_cmp is None:
            print("  cmp   A/B · LLM outage")
            comparison = compare_architectures(arch_a, arch_b, scenario, "A/B · LLM outage")
            repository.save_comparison(
                session,
                name=comparison.name,
                scenario=scenario,
                result=comparison.model_dump(mode="json"),
            )
        else:
            print("  skip  A/B · LLM outage")

    print("\nSeed complete. Start the API and open the frontend.")


if __name__ == "__main__":
    main()
