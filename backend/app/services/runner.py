"""Background execution of simulations with persisted progress.

Admission control is deliberate: the executor queue is bounded, so a viral
burst of "Run Simulation" clicks returns 429 instead of growing an unbounded
work queue that eventually exhausts memory. Each uvicorn worker owns one pool.
"""

from __future__ import annotations

import logging
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor

from ..config import settings
from ..engine.analysis import run_simulation
from ..engine.models import ArchitectureSpec, ScenarioSpec
from ..engine.validation import validate_architecture
from . import repository
from .database import SessionLocal

logger = logging.getLogger("faultline.runner")


class QueueFullError(RuntimeError):
    """Raised when the simulation admission queue is full."""


_executor = ThreadPoolExecutor(
    max_workers=max(1, settings.simulation_workers),
    thread_name_prefix="faultline-sim",
)
_active: set[str] = set()
_lock = threading.Lock()


def has_capacity() -> bool:
    limit = settings.simulation_queue_limit
    if limit <= 0:
        return True
    with _lock:
        return len(_active) < limit


def submit(simulation_id: str) -> None:
    limit = settings.simulation_queue_limit
    with _lock:
        if limit > 0 and len(_active) >= limit:
            raise QueueFullError(
                f"simulation queue is full ({limit} in flight); retry shortly"
            )
        _active.add(simulation_id)
    _executor.submit(_run, simulation_id)


def active_count() -> int:
    with _lock:
        return len(_active)


def shutdown() -> None:
    _executor.shutdown(wait=False, cancel_futures=True)


def _run(simulation_id: str) -> None:
    session = SessionLocal()
    try:
        row = repository.get_simulation(session, simulation_id)
        if row is None:
            return
        architecture = ArchitectureSpec.model_validate(row.architecture_snapshot)
        scenario = ScenarioSpec.model_validate(row.scenario)
        report = validate_architecture(architecture, scenario.injections)
        if not report.valid:
            messages = "; ".join(issue.message for issue in report.errors)
            raise ValueError(f"architecture failed validation: {messages}")

        repository.mark_running(session, simulation_id)
        last_progress = [-1.0]

        def progress(fraction: float) -> None:
            if fraction - last_progress[0] < 0.05 and fraction < 1.0:
                return
            last_progress[0] = fraction
            with SessionLocal() as progress_session:
                repository.set_progress(progress_session, simulation_id, fraction)

        result = run_simulation(architecture, scenario, progress=progress)
        result.simulation_id = simulation_id
        payload = result.model_dump(mode="json")
        summary = repository.compact_summary(payload)
        repository.mark_completed(session, simulation_id, payload, summary)
        logger.info(
            "simulation %s completed: %.1f%% success, %.0f ms",
            simulation_id,
            result.summary.success_rate * 100,
            result.wall_time_ms,
        )
    except Exception as exc:  # noqa: BLE001 - persisted for the UI
        logger.error("simulation %s failed: %s", simulation_id, exc)
        traceback.print_exc()
        with SessionLocal() as failure_session:
            repository.mark_failed(
                failure_session, simulation_id, f"{type(exc).__name__}: {exc}"
            )
    finally:
        session.close()
        with _lock:
            _active.discard(simulation_id)
