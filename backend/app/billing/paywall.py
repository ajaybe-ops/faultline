"""Auth, entitlement, and the three distinct refusals.

402 quota_exceeded     -> user must buy more (terminal until upgrade/reset)
429 capacity_saturated -> transient, retry
503 comparison_busy    -> transient, retry

Everything here is inert when ``FAULTLINE_AUTH_ENABLED=0``: no DB read, no
network call, no auth header required.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..models.db import AccountRow
from ..services.database import get_session
from . import metering
from .plans import PLAN_CREDITS, PLAN_LANES

# PyJWT is imported lazily so the OSS install does not need requirements-cloud.
_jwks_clients: dict[str, object] = {}


@dataclass(frozen=True)
class AccountContext:
    account_id: str
    plan: str
    credits_included: int | None  # None = unlimited
    lane: str
    stripe_customer_id: str | None = None
    local: bool = False


LOCAL_ACCOUNT = AccountContext(
    account_id="local",
    plan="free",
    credits_included=None,
    lane="local",
    local=True,
)


def _context(row: AccountRow) -> AccountContext:
    return AccountContext(
        account_id=row.account_id,
        plan=row.plan,
        credits_included=PLAN_CREDITS.get(row.plan),
        lane=PLAN_LANES.get(row.plan, "shared"),
        stripe_customer_id=row.stripe_customer_id,
    )


def _decode_clerk(token: str) -> dict:
    """Verify a Clerk session JWT against the cached JWKS."""
    import jwt  # lazy: only the cloud build installs PyJWT

    client = _jwks_clients.get(settings.clerk_jwks_url)
    if client is None:
        client = jwt.PyJWKClient(settings.clerk_jwks_url, cache_keys=True)
        _jwks_clients[settings.clerk_jwks_url] = client
    signing_key = client.get_signing_key_from_jwt(token)  # type: ignore[attr-defined]
    return jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256"],
        issuer=settings.clerk_issuer,
        options={"verify_aud": False},
    )


def _hash_key(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def current_account(
    request: Request,
    session: Session = Depends(get_session),
) -> AccountContext:
    # Open-source path: local, unlimited, no auth header required.
    if not settings.auth_enabled:
        return LOCAL_ACCOUNT

    header = request.headers.get("authorization", "")
    if not header.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail={
                "code": "unauthenticated",
                "message": "sign in or provide an API key",
            },
        )
    token = header[7:].strip()

    # API key: stored hashed, looked up by hash.
    if token.startswith("fl_live_"):
        row = session.scalar(
            select(AccountRow).where(AccountRow.api_key_hash == _hash_key(token))
        )
        if row is None:
            raise HTTPException(
                status_code=401,
                detail={"code": "invalid_api_key", "message": "unknown API key"},
            )
        return _context(row)

    claims = _decode_clerk(token)
    account_id = claims.get("org_id") or claims.get("sub")
    if not account_id:
        raise HTTPException(
            status_code=401,
            detail={"code": "unauthenticated", "message": "token has no subject"},
        )

    row = session.get(AccountRow, account_id)
    if row is None:
        row = AccountRow(
            account_id=account_id,
            clerk_org_id=claims.get("org_id"),
            email=claims.get("email"),
            plan="free",
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        session.add(row)
        session.commit()
        session.refresh(row)
    return _context(row)


def enforce_credits(session: Session, account: AccountContext, cost: int) -> None:
    """Raise 402 if this run would exceed the period allowance.

    Called inside the request handler after the body is parsed, because the
    cost depends on ``scenario.requests``. Keeping it adjacent to the
    reservation is also what closes the overspend race.
    """
    if account.local or account.credits_included is None:
        return
    used = metering.used_credits(session, account.account_id)
    if used + cost > account.credits_included:
        raise HTTPException(
            status_code=402,
            detail={
                "code": "quota_exceeded",
                "message": (
                    f"Monthly credit limit reached "
                    f"({used}/{account.credits_included} credits used)."
                ),
                "details": {
                    "upgrade_url": "/pricing",
                    "credits_used": used,
                    "credits_included": account.credits_included,
                    "credits_required": cost,
                },
            },
        )


def require_credits(cost: int):
    """Dependency form for fixed-cost endpoints.

    Variable-cost routes (simulation, compare) call ``enforce_credits`` with
    the parsed payload instead; a dependency cannot see the request body.
    """

    def dependency(
        account: AccountContext = Depends(current_account),
        session: Session = Depends(get_session),
    ) -> AccountContext:
        enforce_credits(session, account, cost)
        return account

    return dependency
