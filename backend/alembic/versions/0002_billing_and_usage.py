"""Usage metering, billing accounts, and tenant columns.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-01

Expands only: every new column is nullable or carries a server default, so
0002 can be applied while the previous API version is still serving traffic.
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

TENANT_TABLES = ("architectures", "simulations", "comparisons")


def upgrade() -> None:
    # --- tenant columns (expand step) -----------------------------------
    # 'local' keeps existing rows valid and lets the open-source build run
    # with FAULTLINE_AUTH_ENABLED=0 and no account concept.
    for table in TENANT_TABLES:
        op.add_column(
            table,
            sa.Column(
                "account_id",
                sa.String(length=80),
                nullable=False,
                server_default="local",
            ),
        )
        op.create_index(f"ix_{table}_account_id", table, ["account_id"])

    # --- billing account -------------------------------------------------
    # Required to map an account to a Stripe customer and a plan. The tenant
    # tables do NOT reference this, because 'local' rows have no account.
    op.create_table(
        "accounts",
        sa.Column("account_id", sa.String(length=80), primary_key=True),
        sa.Column("clerk_org_id", sa.String(length=120), nullable=True, unique=True),
        sa.Column("email", sa.String(length=320), nullable=True),
        sa.Column("plan", sa.String(length=20), nullable=False, server_default="free"),
        sa.Column(
            "stripe_customer_id", sa.String(length=120), nullable=True, unique=True
        ),
        sa.Column("stripe_subscription_id", sa.String(length=120), nullable=True),
        sa.Column("period_start", sa.DateTime(timezone=True), nullable=True),
        sa.Column("period_end", sa.DateTime(timezone=True), nullable=True),
        sa.Column("api_key_hash", sa.String(length=64), nullable=True, unique=True),
        sa.Column("api_key_prefix", sa.String(length=16), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )

    # --- usage ledger ----------------------------------------------------
    # simulation_id is the idempotency key: one billable row per run,
    # enforced by the database. Stripe forwarding reuses the same value as
    # its meter identifier.
    op.create_table(
        "usage_events",
        sa.Column("id", sa.String(length=80), primary_key=True),
        sa.Column("account_id", sa.String(length=80), nullable=False),
        sa.Column("simulation_id", sa.String(length=80), nullable=False),
        sa.Column("credits", sa.Integer(), nullable=False),
        sa.Column("requests", sa.Integer(), nullable=False),
        sa.Column("config_sha256", sa.String(length=64), nullable=False),
        sa.Column("engine_version", sa.String(length=40), nullable=False),
        sa.Column(
            "occurred_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        # reserved -> pending -> sent | skipped | failed | released
        sa.Column(
            "stripe_state",
            sa.String(length=20),
            nullable=False,
            server_default="reserved",
        ),
        sa.Column("stripe_event_id", sa.String(length=120), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.UniqueConstraint("simulation_id", name="uq_usage_events_simulation_id"),
        sa.CheckConstraint(
            "credits >= 0", name="ck_usage_events_credits_nonnegative"
        ),
    )
    op.create_index(
        "ix_usage_events_account_occurred",
        "usage_events",
        ["account_id", "occurred_at"],
    )
    op.create_index(
        "ix_usage_events_stripe_state", "usage_events", ["stripe_state"]
    )


def downgrade() -> None:
    op.drop_index("ix_usage_events_stripe_state", table_name="usage_events")
    op.drop_index("ix_usage_events_account_occurred", table_name="usage_events")
    op.drop_table("usage_events")
    op.drop_table("accounts")
    for table in reversed(TENANT_TABLES):
        op.drop_index(f"ix_{table}_account_id", table_name=table)
        op.drop_column(table, "account_id")
