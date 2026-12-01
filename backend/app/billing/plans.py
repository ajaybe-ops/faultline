"""Plan entitlements. ``None`` means unlimited."""

from __future__ import annotations

PLAN_CREDITS: dict[str, int | None] = {
    "free": 100,
    "pro": 2_000,
    "team": 10_000,
    "enterprise": None,
}

PLAN_RETENTION_DAYS: dict[str, int | None] = {
    "free": 7,
    "pro": 90,
    "team": 365,
    "enterprise": None,
}

PLAN_LANES: dict[str, str] = {
    "free": "shared",
    "pro": "priority",
    "team": "dedicated",
    "enterprise": "dedicated",
}
