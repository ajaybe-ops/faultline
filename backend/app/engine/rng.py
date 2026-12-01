"""Deterministic random streams.

Reproducibility must not depend on the order in which concurrent requests
happen to interleave. Every random decision therefore draws from an
independent stream derived from the seed plus a stable tuple of identifiers
(request, node, attempt, purpose). Python's built-in ``hash`` is salted per
process, so we derive stream keys with BLAKE2b instead.
"""

from __future__ import annotations

import hashlib
import random


def stream_key(*parts: object) -> str:
    payload = "\x1f".join(str(p) for p in parts).encode("utf-8")
    return hashlib.blake2b(payload, digest_size=16).hexdigest()


def seed_stream(seed: int, *parts: object) -> random.Random:
    payload = "\x1f".join([str(seed), *(str(p) for p in parts)]).encode("utf-8")
    digest = hashlib.blake2b(payload, digest_size=8).digest()
    return random.Random(int.from_bytes(digest, "big"))
