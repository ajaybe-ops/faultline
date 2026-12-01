"""Account and usage endpoints.

Both return 404 in local mode. The frontend treats that (or a localhost
``API_BASE``) as "billing is not enabled" and renders no billing UI.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..billing import metering
from ..billing.paywall import AccountContext, current_account
from ..models.db import AccountRow
from ..services.database import get_session

router = APIRouter(prefix="/api/account", tags=["account"])


@router.get("")
def account_info(
    account: AccountContext = Depends(current_account),
    session: Session = Depends(get_session),
):
    if account.local:
        raise HTTPException(status_code=404, detail="billing is not enabled")
    row = session.get(AccountRow, account.account_id)
    return {
        "account_id": account.account_id,
        "plan": account.plan,
        "lane": account.lane,
        "email": row.email if row else None,
    }


@router.get("/usage")
def account_usage(
    account: AccountContext = Depends(current_account),
    session: Session = Depends(get_session),
):
    if account.local:
        raise HTTPException(status_code=404, detail="billing is not enabled")
    row = session.get(AccountRow, account.account_id)
    return {
        "account_id": account.account_id,
        "plan": account.plan,
        "lane": account.lane,
        "credits_used": metering.used_credits(session, account.account_id),
        "credits_total": account.credits_included,
        "period_start": metering.period_start(session, account.account_id),
        "period_end": row.period_end if row else None,
    }
