"""Database tables.

Large payloads are stored as JSON so the schema stays stable while the
simulation result model evolves. PostgreSQL uses JSONB-compatible JSON columns;
SQLite stores TEXT. Migrations live in ``backend/alembic``.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.types import JSON

from ..engine.models import utcnow


class Base(DeclarativeBase):
    pass


class ArchitectureRow(Base):
    __tablename__ = "architectures"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    account_id: Mapped[str] = mapped_column(
        String(80), nullable=False, default="local", index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    spec: Mapped[dict] = mapped_column(JSON, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class SimulationRow(Base):
    __tablename__ = "simulations"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    account_id: Mapped[str] = mapped_column(
        String(80), nullable=False, default="local", index=True
    )
    name: Mapped[str] = mapped_column(String(200), default="")
    architecture_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    architecture_name: Mapped[str] = mapped_column(String(200), default="")
    architecture_snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)
    scenario: Mapped[dict] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class ComparisonRow(Base):
    __tablename__ = "comparisons"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    account_id: Mapped[str] = mapped_column(
        String(80), nullable=False, default="local", index=True
    )
    name: Mapped[str] = mapped_column(String(200), default="")
    scenario: Mapped[dict] = mapped_column(JSON, nullable=False)
    result: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )


class AccountRow(Base):
    """Billing account. Cloud-only; 'local' rows have no account."""

    __tablename__ = "accounts"

    account_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    clerk_org_id: Mapped[str | None] = mapped_column(
        String(120), unique=True, nullable=True
    )
    email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    plan: Mapped[str] = mapped_column(String(20), default="free")
    stripe_customer_id: Mapped[str | None] = mapped_column(
        String(120), unique=True, nullable=True
    )
    stripe_subscription_id: Mapped[str | None] = mapped_column(
        String(120), nullable=True
    )
    period_start: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    period_end: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    api_key_hash: Mapped[str | None] = mapped_column(
        String(64), unique=True, nullable=True
    )
    api_key_prefix: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class UsageEventRow(Base):
    """Append-only credit ledger, one row per billable run.

    ``simulation_id`` is UNIQUE and doubles as the Stripe meter identifier, so
    a retry cannot bill twice.
    """

    __tablename__ = "usage_events"
    __table_args__ = (
        CheckConstraint(
            "credits >= 0", name="ck_usage_events_credits_nonnegative"
        ),
    )

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    account_id: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    simulation_id: Mapped[str] = mapped_column(
        String(80), nullable=False, unique=True
    )
    credits: Mapped[int] = mapped_column(Integer, nullable=False)
    requests: Mapped[int] = mapped_column(Integer, nullable=False)
    config_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    engine_version: Mapped[str] = mapped_column(String(40), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    # reserved -> pending -> sent | skipped | failed | released
    stripe_state: Mapped[str] = mapped_column(
        String(20), default="reserved", index=True
    )
    stripe_event_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
