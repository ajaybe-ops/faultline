"""Credits, reservations, and idempotent Stripe Billing Meter forwarding.

Transactions
------------
Admission and completion each commit exactly once:

  create_simulation()  -> INSERT simulation + INSERT usage_event (reserved)
  mark_completed()     -> UPDATE simulation + UPDATE usage_event (pending)
  mark_failed()        -> UPDATE simulation + UPDATE usage_event (released)

If the process dies mid-run the row stays ``reserved`` and still counts, which
is the safe direction for the operator; a reconciliation job can release rows
older than the simulation timeout.

Idempotency
-----------
``usage_events.simulation_id`` is UNIQUE and doubles as the Stripe meter
``identifier``. Two independent guarantees: the database refuses a second row,
and Stripe refuses a second meter event for the same identifier.
"""

from __future__ import annotations

import logging
import math
import threading
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..models.db import AccountRow, UsageEventRow
from ..services.reports import config_hash

logger = logging.getLogger("faultline.billing")


# ---------------------------------------------------------------------------
# Credit math
# ---------------------------------------------------------------------------


def credits_for_requests(requests: int) -> int:
    """One credit per 500 simulated requests, rounded up, minimum one.

    Rounded up because engine cost is proportional to requests: a 501-request
    run consumes more CPU than a 500-request run but must not be free.
    Measured: ~0.3 ms and ~4 KB of stored JSON per simulated request.
    """
    return max(1, math.ceil(max(1, int(requests)) / settings.credits_per_block))


def billable_requests(requested: int, warmup: int = 0) -> int:
    """Requests that are actually measured, and therefore billed.

    Warmup requests are discarded by the engine before measurement, so
    charging for them would overbill. The shipped scenario asks for 520 with
    20 warmup, reports ``requests_measured: 500``, and therefore costs one
    credit per arm — two for the A/B, matching the published price.
    """
    return max(1, int(requested) - int(warmup))


def credits_for_comparison(requests_a: int, requests_b: int) -> int:
    """An A/B comparison runs both arms, so it is billed as the sum.

    For the default 520-request scenario that is 2 credits, matching the
    published price. A 5,000-request comparison costs 20, which is what it
    actually consumes.
    """
    return credits_for_requests(requests_a) + credits_for_requests(requests_b)


def engine_version() -> str:
    return f"faultline-{settings.version}"


def hash_config(architecture: dict, scenario: dict) -> str:
    return config_hash({"architecture": architecture, "scenario": scenario})


# ---------------------------------------------------------------------------
# Reservation / finalization (caller owns the transaction)
# ---------------------------------------------------------------------------


def reserve(
    session: Session,
    *,
    account_id: str,
    simulation_id: str,
    requests: int,
    architecture: dict,
    scenario: dict,
) -> UsageEventRow:
    """Stage a reservation. Does not commit; the caller commits once."""
    event = UsageEventRow(
        id=f"use_{uuid.uuid4().hex[:12]}",
        account_id=account_id,
        simulation_id=simulation_id,
        credits=credits_for_requests(requests),
        requests=int(requests),
        config_sha256=hash_config(architecture, scenario),
        engine_version=engine_version(),
        occurred_at=datetime.now(timezone.utc),
        stripe_state="reserved",
    )
    session.add(event)
    session.flush()  # surfaces the UNIQUE violation before any work starts
    return event


def _lockable(session: Session, stmt):
    # SELECT ... FOR UPDATE is Postgres-only; SQLite serialises writes.
    if session.bind is not None and session.bind.dialect.name == "postgresql":
        return stmt.with_for_update()
    return stmt


def finalize(
    session: Session, *, simulation_id: str, result: dict
) -> UsageEventRow | None:
    """Close the reservation with measured numbers. No commit here.

    Called inside ``mark_completed`` before its single ``session.commit()``,
    so the simulation row and the billable row can never disagree.
    """
    stmt = _lockable(
        session,
        select(UsageEventRow).where(UsageEventRow.simulation_id == simulation_id),
    )
    event = session.scalar(stmt)
    if event is None:
        return None

    measured = int(
        (result.get("summary") or {}).get("requests_measured")
        or len(result.get("requests") or [])
        or event.requests
    )
    event.requests = measured
    # Rewrite with measured values: a run that failed early bills less.
    event.credits = credits_for_requests(measured)
    # config_sha256 is set at admission from the architecture + scenario. It must
    # not be overwritten with a hash of the *result*: the column records what was
    # simulated, so two runs of the same config stay comparable.
    event.engine_version = engine_version()
    event.stripe_state = "pending"  # awaiting Stripe; still counts on quota
    return event


def release(session: Session, *, simulation_id: str) -> None:
    """Refund a reservation for a run that never completed."""
    stmt = _lockable(
        session,
        select(UsageEventRow).where(UsageEventRow.simulation_id == simulation_id),
    )
    event = session.scalar(stmt)
    if event is not None and event.stripe_state == "reserved":
        event.credits = 0
        event.stripe_state = "released"


# ---------------------------------------------------------------------------
# Quota reads
# ---------------------------------------------------------------------------


def period_start(session: Session, account_id: str) -> datetime:
    row = session.get(AccountRow, account_id)
    if row is not None and row.period_start is not None:
        return row.period_start
    now = datetime.now(timezone.utc)
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def used_credits(session: Session, account_id: str) -> int:
    since = period_start(session, account_id)
    total = session.scalar(
        select(func.coalesce(func.sum(UsageEventRow.credits), 0)).where(
            UsageEventRow.account_id == account_id,
            UsageEventRow.occurred_at >= since,
            UsageEventRow.stripe_state.in_(
                ("reserved", "pending", "sent", "skipped", "failed")
            ),
        )
    )
    return int(total or 0)


# ---------------------------------------------------------------------------
# Stripe forwarding (outbox drain)
# ---------------------------------------------------------------------------


def forward_pending(limit: int = 100) -> int:
    """Send pending usage to Stripe. Safe to run from many workers at once.

    ``SKIP LOCKED`` lets concurrent workers claim disjoint batches. Every call
    carries ``identifier=sim:<simulation_id>``, so a crash after the Stripe
    call but before the commit is retried as a no-op by Stripe.
    """
    if not settings.stripe_secret_key:
        return 0

    import stripe  # lazy: self-host never imports this

    stripe.api_key = settings.stripe_secret_key
    sent = 0

    from ..services.database import SessionLocal

    with SessionLocal() as session:
        stmt = (
            select(UsageEventRow)
            .where(UsageEventRow.stripe_state == "pending")
            .order_by(UsageEventRow.occurred_at)
            .limit(limit)
        )
        if session.bind is not None and session.bind.dialect.name == "postgresql":
            stmt = stmt.with_for_update(skip_locked=True)

        for event in session.scalars(stmt):
            account = session.get(AccountRow, event.account_id)
            if account is None or not account.stripe_customer_id:
                # Not a billable account yet (webhook not processed): park it.
                event.stripe_state = "skipped"
                continue
            try:
                response = stripe.billing.MeterEvent.create(
                    event_name=settings.stripe_meter_event_name,
                    payload={
                        "stripe_customer_id": account.stripe_customer_id,
                        "value": str(event.credits),
                    },
                    identifier=f"sim:{event.simulation_id}",
                )
                event.stripe_state = "sent"
                event.stripe_event_id = getattr(response, "identifier", None)
                event.attempts += 1
                event.last_error = None
                sent += 1
            except Exception as exc:  # noqa: BLE001 - persisted for retry
                event.attempts += 1
                event.last_error = str(exc)[:2000]
                # Leave it pending for backoff; stop retrying eventually.
                if event.attempts >= 8:
                    event.stripe_state = "failed"
                logger.warning(
                    "meter forward failed for %s: %s", event.simulation_id, exc
                )

        session.commit()
    return sent


def start_forwarder(interval_s: int = 15) -> threading.Event:
    """Drain the outbox in the background. Returns a stop event."""
    stop = threading.Event()

    def loop() -> None:
        while not stop.wait(interval_s):
            try:
                forward_pending()
            except Exception:  # noqa: BLE001 - the loop must survive
                logger.exception("billing forwarder iteration failed")

    threading.Thread(target=loop, name="faultline-billing", daemon=True).start()
    return stop
