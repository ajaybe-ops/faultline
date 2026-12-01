"""Runtime configuration, read from the environment with safe defaults."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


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
    simulation_workers: int = field(
        default_factory=lambda: int(os.getenv("FAULTLINE_SIM_WORKERS", "2"))
    )
    auto_create_tables: bool = field(
        default_factory=lambda: _bool("FAULTLINE_AUTO_CREATE_TABLES", True)
    )
    max_inline_requests: int = 20_000
    max_compare_requests: int = 2_000
    simulation_timeout_seconds: int = 120


settings = Settings()
