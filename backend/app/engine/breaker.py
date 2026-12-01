"""Circuit breaker state machine (CLOSED -> OPEN -> HALF_OPEN -> CLOSED)."""

from __future__ import annotations

from enum import Enum

from .models import CircuitBreakerConfig


class BreakerState(str, Enum):
    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"


class CircuitBreaker:
    """Shared across all requests hitting a node, like a real breaker.

    The breaker only sees outcomes of the node's *own* operation. Dependency
    failures are not counted against a component that was never called.
    """

    def __init__(
        self,
        node_id: str,
        config: CircuitBreakerConfig,
        start_time: float = 0.0,
    ) -> None:
        self.node_id = node_id
        self.config = config
        self.state = BreakerState.CLOSED
        self.consecutive_failures = 0
        self.half_open_in_flight = 0
        self.half_open_successes = 0
        self.opened_at: float | None = None
        self.open_until: float | None = None
        self.open_count = 0
        self.trips: list[dict] = []

    @property
    def enabled(self) -> bool:
        return self.config.enabled

    def on_attempt_start(self, now: float) -> tuple[bool, BreakerState]:
        """Reserve permission to call. Half-open probes are capped."""
        if not self.enabled:
            return True, BreakerState.CLOSED

        if self.state is BreakerState.OPEN:
            if self.open_until is not None and now >= self.open_until:
                self._transition_half_open(now)
            else:
                return False, BreakerState.OPEN

        if self.state is BreakerState.HALF_OPEN:
            if self.half_open_in_flight >= self.config.half_open_max_calls:
                return False, BreakerState.HALF_OPEN
            self.half_open_in_flight += 1

        return True, self.state

    def on_attempt_result(self, ok: bool, now: float) -> BreakerState | None:
        """Record the result. Returns a new state when a transition occurred."""
        if not self.enabled:
            return None

        if self.state is BreakerState.HALF_OPEN:
            self.half_open_in_flight = max(0, self.half_open_in_flight - 1)
            if ok:
                self.half_open_successes += 1
                if self.half_open_successes >= self.config.success_threshold:
                    self.state = BreakerState.CLOSED
                    self.consecutive_failures = 0
                    self.half_open_successes = 0
                    return BreakerState.CLOSED
            else:
                self._trip(now)
                return BreakerState.OPEN
            return None

        if self.state is BreakerState.CLOSED:
            if ok:
                self.consecutive_failures = 0
            else:
                self.consecutive_failures += 1
                if self.consecutive_failures >= self.config.failure_threshold:
                    self._trip(now)
                    return BreakerState.OPEN
        return None

    def _trip(self, now: float) -> None:
        self.state = BreakerState.OPEN
        self.opened_at = now
        self.open_until = now + self.config.cooldown_ms / 1000.0
        self.half_open_in_flight = 0
        self.half_open_successes = 0
        self.open_count += 1
        self.trips.append(
            {
                "t": round(now, 4),
                "cooldown_ms": self.config.cooldown_ms,
                "consecutive_failures": self.consecutive_failures,
            }
        )

    def _transition_half_open(self, now: float) -> None:
        self.state = BreakerState.HALF_OPEN
        self.half_open_in_flight = 0
        self.half_open_successes = 0

    def snapshot(self) -> dict:
        return {
            "state": self.state.value,
            "consecutive_failures": self.consecutive_failures,
            "open_count": self.open_count,
            "open_until": self.open_until,
            "half_open_in_flight": self.half_open_in_flight,
        }
