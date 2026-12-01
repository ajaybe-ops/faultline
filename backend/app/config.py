"""Runtime configuration, read from the environment with safe defaults."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _database_url() -> str:
    """Resolve the database URL and normalize managed-Postgres schemes.

    Render, Heroku, and similar platforms hand out ``postgres://`` or
    ``postgresql://`` URLs. SQLAlchemy needs the driver in the scheme, so the
    URL is rewritten to use psycopg 3 without changing anything else.
    """
    raw = (
        os.getenv("FAULTLINE_DATABASE_URL")
        or os.getenv("DATABASE_URL")
        or "sqlite:///./faultline.db"
    ).strip()
    if raw.startswith("postgres://"):
        return "postgresql+psycopg://" + raw[len("postgres://") :]
    if raw.startswith("postgresql://"):
        return "postgresql+psycopg://" + raw[len("postgresql://") :]
    return raw


@dataclass(frozen=True)
class Settings:
    app_name: str = "FAULTLINE"
    version: str = "0.1.0"
    database_url: str = field(default_factory=_database_url)
    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            origin.strip()
            for origin in os.getenv(
                "FAULTLINE_CORS_ORIGINS",
                "http://localhost:3000,http://127.0.0.1:3000",
            ).split(",")
            if origin.strip()
        )
    )
    # Optional regex for hosts that change per deploy (Vercel preview URLs).
    cors_origin_regex: str | None = field(
        default_factory=lambda: (os.getenv("FAULTLINE_CORS_ORIGIN_REGEX") or "").strip()
        or None
    )

    # --- simulation execution -------------------------------------------
    simulation_workers: int = field(
        default_factory=lambda: max(1, _int("FAULTLINE_SIM_WORKERS", 2))
    )
    # Maximum in-flight simulations (running + queued) per process. New
    # submissions beyond this are refused with 429 instead of queueing
    # without bound. 0 disables the limit.
    simulation_queue_limit: int = field(
        default_factory=lambda: max(
            0, _int("FAULTLINE_SIM_QUEUE_LIMIT", 256)
        )
    )
    # Simultaneous A/B comparisons per process. Comparisons are CPU-bound and
    # run inline; this keeps one viral burst from starving the event loop.
    compare_concurrency: int = field(
        default_factory=lambda: max(0, _int("FAULTLINE_COMPARE_CONCURRENCY", 2))
    )
    max_inline_requests: int = field(
        default_factory=lambda: max(1, _int("FAULTLINE_MAX_INLINE_REQUESTS", 20_000))
    )
    max_compare_requests: int = field(
        default_factory=lambda: max(1, _int("FAULTLINE_MAX_COMPARE_REQUESTS", 2_000))
    )
    simulation_timeout_seconds: int = field(
        default_factory=lambda: max(1, _int("FAULTLINE_SIMULATION_TIMEOUT_SECONDS", 120))
    )

    # --- database connection pool (ignored for SQLite) -------------------
    db_pool_size: int = field(
        default_factory=lambda: max(1, _int("FAULTLINE_DB_POOL_SIZE", 5))
    )
    db_max_overflow: int = field(
        default_factory=lambda: max(0, _int("FAULTLINE_DB_MAX_OVERFLOW", 10))
    )
    db_pool_timeout: int = field(
        default_factory=lambda: max(1, _int("FAULTLINE_DB_POOL_TIMEOUT", 30))
    )
    db_pool_recycle: int = field(
        default_factory=lambda: max(0, _int("FAULTLINE_DB_POOL_RECYCLE", 1800))
    )

    # --- billing / auth --------------------------------------------------
    # Master switch. 0 = open-source behaviour: no accounts, no quota, no
    # outbound billing calls. Every billing path early-returns on this.
    auth_enabled: bool = field(
        default_factory=lambda: _bool("FAULTLINE_AUTH_ENABLED", False)
    )
    clerk_jwks_url: str = field(
        default_factory=lambda: os.getenv("CLERK_JWKS_URL", "")
    )
    clerk_issuer: str = field(
        default_factory=lambda: os.getenv("CLERK_ISSUER", "")
    )
    stripe_secret_key: str = field(
        default_factory=lambda: os.getenv("STRIPE_SECRET_KEY", "")
    )
    stripe_webhook_secret: str = field(
        default_factory=lambda: os.getenv("STRIPE_WEBHOOK_SECRET", "")
    )
    stripe_pro_price_id: str = field(
        default_factory=lambda: os.getenv("STRIPE_PRO_PRICE_ID", "")
    )
    stripe_team_price_id: str = field(
        default_factory=lambda: os.getenv("STRIPE_TEAM_PRICE_ID", "")
    )
    stripe_meter_event_name: str = field(
        default_factory=lambda: os.getenv(
            "STRIPE_METER_EVENT_NAME", "faultline_simulation_credits"
        )
    )
    billing_return_url: str = field(
        default_factory=lambda: os.getenv(
            "FAULTLINE_BILLING_RETURN_URL",
            "http://localhost:3000/settings/billing",
        )
    )
    credits_per_block: int = field(
        default_factory=lambda: max(1, _int("FAULTLINE_CREDITS_PER_BLOCK", 500))
    )

    auto_create_tables: bool = field(
        default_factory=lambda: _bool("FAULTLINE_AUTO_CREATE_TABLES", True)
    )


settings = Settings()
