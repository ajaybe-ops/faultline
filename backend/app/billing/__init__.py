"""Billing, metering, and entitlement helpers (cloud-only).

Nothing in this package is imported on a code path that runs when
``FAULTLINE_AUTH_ENABLED=0`` except inert module definitions: Stripe and
PyJWT are imported lazily inside the functions that need them, so the
open-source install keeps working without the cloud requirements.
"""

from __future__ import annotations
