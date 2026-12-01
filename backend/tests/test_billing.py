"""Billing: credit math, reservation lifecycle, and the 402 gate."""

from __future__ import annotations

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from app.billing import metering
from app.billing.metering import (
    billable_requests,
    credits_for_comparison,
    credits_for_requests,
    finalize,
    release,
    reserve,
    used_credits,
)
from app.billing.paywall import AccountContext, enforce_credits
from app.models.db import AccountRow, Base, UsageEventRow


@pytest.fixture()
def session() -> Session:
    engine = create_engine("sqlite://", future=True)
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, future=True, expire_on_commit=False)
    with factory() as db:
        yield db


def _result(measured: int) -> dict:
    return {
        "summary": {"requests_measured": measured},
        "architecture": {"nodes": [], "edges": []},
        "scenario": {"seed": 42},
        "requests": [],
    }


def test_credit_rounding():
    assert credits_for_requests(1) == 1
    assert credits_for_requests(499) == 1
    assert credits_for_requests(500) == 1
    assert credits_for_requests(501) == 2
    assert credits_for_requests(5_000) == 10
    # Warmup is discarded by the engine, so it is not billed.
    assert billable_requests(520, 20) == 500
    # Default 520-request/20-warmup A/B is exactly 2 credits, as published.
    arm = billable_requests(520, 20)
    assert credits_for_comparison(arm, arm) == 2
    # A 5,000-per-arm comparison costs 20, which is what it consumes.
    assert credits_for_comparison(5_000, 5_000) == 20


def test_reservation_finalizes_with_measured_credits(session: Session):
    session.add(AccountRow(account_id="acct_1", plan="free"))
    session.commit()

    # Production passes the billable (post-warmup) size: 1020-20=1000 -> 2.
    event = reserve(
        session,
        account_id="acct_1",
        simulation_id="sim_test",
        requests=billable_requests(1020, 20),
        architecture={"nodes": [], "edges": []},
        scenario={"seed": 42},
    )
    session.commit()
    assert event.stripe_state == "reserved"
    assert event.credits == 2  # charged up front at the measured size

    # A run that stops early bills for what it actually simulated.
    finalize(session, simulation_id="sim_test", result=_result(480))
    session.commit()

    stored = session.scalar(
        select(UsageEventRow).where(UsageEventRow.simulation_id == "sim_test")
    )
    assert stored is not None
    assert stored.stripe_state == "pending"
    assert stored.requests == 480
    assert stored.credits == 1


def test_failed_run_releases_the_reservation(session: Session):
    session.add(AccountRow(account_id="acct_1", plan="free"))
    session.commit()
    reserve(
        session,
        account_id="acct_1",
        simulation_id="sim_failed",
        requests=520,
        architecture={"nodes": [], "edges": []},
        scenario={"seed": 42},
    )
    session.commit()
    release(session, simulation_id="sim_failed")
    session.commit()

    stored = session.scalar(
        select(UsageEventRow).where(UsageEventRow.simulation_id == "sim_failed")
    )
    assert stored is not None
    assert stored.stripe_state == "released"
    assert used_credits(session, "acct_1") == 0


def test_paywall_returns_402_with_upgrade_url(session: Session):
    session.add(AccountRow(account_id="acct_2", plan="free"))
    session.commit()
    reserve(
        session,
        account_id="acct_2",
        simulation_id="sim_used",
        requests=520,
        architecture={"nodes": [], "edges": []},
        scenario={"seed": 42},
    )
    session.commit()

    account = AccountContext(
        account_id="acct_2",
        plan="free",
        credits_included=1,  # already consumed by the reservation above
        lane="shared",
    )
    with pytest.raises(HTTPException) as exc:
        enforce_credits(session, account, 1)
    assert exc.value.status_code == 402
    assert exc.value.detail["code"] == "quota_exceeded"
    assert exc.value.detail["details"]["upgrade_url"] == "/pricing"


def test_local_account_is_unlimited(session: Session):
    # The OSS path must never be gated.
    account = AccountContext(
        account_id="local",
        plan="free",
        credits_included=None,
        lane="local",
        local=True,
    )
    enforce_credits(session, account, 10_000)  # no raise
