"""Stripe Checkout, Customer Portal, and webhook.

``stripe`` is imported lazily so the open-source build does not require it.
Every route returns 404 in local mode.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..billing.paywall import AccountContext, current_account
from ..config import settings
from ..models.db import AccountRow
from ..services.database import get_session

logger = logging.getLogger("faultline.billing")
router = APIRouter(prefix="/api/billing", tags=["billing"])


def _stripe():
    import stripe  # lazy: cloud-only dependency

    stripe.api_key = settings.stripe_secret_key
    return stripe


def _price_map() -> dict[str, str]:
    return {
        settings.stripe_pro_price_id: "pro",
        settings.stripe_team_price_id: "team",
    }


@router.post("/checkout")
def checkout(
    plan: str = "pro",
    account: AccountContext = Depends(current_account),
):
    if account.local or not settings.stripe_secret_key:
        raise HTTPException(status_code=404, detail="billing is not configured")
    if plan not in ("pro", "team"):
        raise HTTPException(status_code=400, detail="unknown plan")
    price = (
        settings.stripe_pro_price_id if plan == "pro" else settings.stripe_team_price_id
    )
    if not price:
        raise HTTPException(status_code=400, detail="unknown plan")

    stripe = _stripe()
    session = stripe.checkout.Session.create(
        mode="subscription",
        line_items=[{"price": price, "quantity": 1}],
        customer=account.stripe_customer_id or None,
        client_reference_id=account.account_id,
        subscription_data={"metadata": {"account_id": account.account_id}},
        success_url=f"{settings.billing_return_url}?status=success",
        cancel_url=f"{settings.billing_return_url}?status=cancelled",
        allow_promotion_codes=True,
    )
    return {"url": session.url}


@router.post("/portal")
def portal(account: AccountContext = Depends(current_account)):
    if (
        account.local
        or not account.stripe_customer_id
        or not settings.stripe_secret_key
    ):
        raise HTTPException(status_code=404, detail="billing is not configured")
    stripe = _stripe()
    session = stripe.billing_portal.Session.create(
        customer=account.stripe_customer_id,
        return_url=settings.billing_return_url,
    )
    return {"url": session.url}


@router.post("/webhook", include_in_schema=False)
async def webhook(request: Request, session: Session = Depends(get_session)):
    payload = await request.body()
    signature = request.headers.get("stripe-signature", "")
    if not settings.stripe_webhook_secret:
        raise HTTPException(status_code=404, detail="billing is not configured")

    stripe = _stripe()
    try:
        event = stripe.Webhook.construct_event(
            payload, signature, settings.stripe_webhook_secret
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="invalid webhook signature") from exc

    kind = event["type"]
    obj = event["data"]["object"]

    if kind == "checkout.session.completed":
        account_id = obj.get("client_reference_id")
        row = session.get(AccountRow, account_id) if account_id else None
        if row:
            row.stripe_customer_id = obj.get("customer") or row.stripe_customer_id
            row.stripe_subscription_id = (
                obj.get("subscription") or row.stripe_subscription_id
            )
            session.commit()

    elif kind in (
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
    ):
        account_id = (obj.get("metadata") or {}).get("account_id")
        row = session.get(AccountRow, account_id) if account_id else None
        if row:
            if kind == "customer.subscription.deleted":
                row.plan = "free"
                row.stripe_subscription_id = None
                row.period_start = None
                row.period_end = None
            else:
                items = (obj.get("items") or {}).get("data") or [{}]
                price_id = (items[0].get("price") or {}).get("id")
                row.plan = _price_map().get(price_id, row.plan)
                row.stripe_subscription_id = obj.get("id")
                row.period_start = datetime.fromtimestamp(
                    obj["current_period_start"], tz=timezone.utc
                )
                row.period_end = datetime.fromtimestamp(
                    obj["current_period_end"], tz=timezone.utc
                )
            session.commit()

    return {"received": True}
