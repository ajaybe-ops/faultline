"""A small deterministic discrete-event scheduler.

The simulator needs real concurrency: multiple requests in flight, per-node
capacity queues, timeouts, retries, and circuit-breaker cooldowns. Instead of
``sleep()`` calls or fake progress bars, request execution is written as a
generator ("fiber") that yields explicit scheduling commands:

* ``Sleep(seconds)``      – resume this fiber later.
* ``Acquire(resource)``   – block until a capacity slot is free or time out.
* ``Call(generator)``     – run a child generator and resume with its result.

The scheduler processes a min-heap of timestamped events. Ties are broken by
insertion order, so a fixed seed produces an identical event ordering on every
run. All state transitions happen inside this loop; nothing depends on wall
clock time.
"""

from __future__ import annotations

import heapq
from dataclasses import dataclass, field
from typing import Any, Callable, Generator, Iterable


class SimulationAborted(RuntimeError):
    """Raised when the event loop exceeds its safety budget."""


@dataclass(slots=True)
class Sleep:
    seconds: float


@dataclass(slots=True)
class Acquire:
    resource: "Resource"
    timeout_s: float


@dataclass(slots=True)
class Call:
    gen: Generator[Any, Any, Any]


class Fiber:
    """A generator plus its call stack."""

    __slots__ = ("stack", "done", "result", "name", "on_error")

    def __init__(
        self,
        gen: Generator[Any, Any, Any],
        name: str = "",
        on_error: Callable[[BaseException], None] | None = None,
    ) -> None:
        self.stack: list[Generator[Any, Any, Any]] = [gen]
        self.done = False
        self.result: Any = None
        self.name = name
        self.on_error = on_error


@dataclass(order=True)
class _Event:
    time: float
    seq: int
    callback: Callable[..., None] = field(compare=False)
    args: tuple[Any, ...] = field(compare=False, default=())


@dataclass(slots=True)
class _Waiter:
    fiber: Fiber
    deadline: float
    granted: bool = False
    expired: bool = False


class Resource:
    """A bounded-concurrency server with a FIFO wait queue.

    Models the capacity of a component (e.g. a vector database connection
    pool). Requests that cannot get a slot either wait up to the configured
    queue timeout or are rejected immediately when the queue is full.
    """

    __slots__ = (
        "name",
        "capacity",
        "queue_limit",
        "in_use",
        "waiters",
        "scheduler",
        "rejected",
        "granted_after_wait",
    )

    def __init__(
        self,
        name: str,
        capacity: int,
        queue_limit: int,
        scheduler: "Scheduler",
    ) -> None:
        self.name = name
        self.capacity = capacity
        self.queue_limit = queue_limit
        self.in_use = 0
        self.waiters: list[_Waiter] = []
        self.scheduler = scheduler
        self.rejected = 0
        self.granted_after_wait = 0

    def _take_slot(self) -> None:
        self.in_use += 1

    def try_acquire(self, fiber: Fiber, timeout_s: float) -> bool | None:
        """Returns True/False for immediate decisions, None when suspended."""
        if self.in_use < self.capacity and not self.waiters:
            self._take_slot()
            return True
        if len(self.waiters) >= self.queue_limit:
            self.rejected += 1
            return False
        waiter = _Waiter(fiber=fiber, deadline=self.scheduler.now + timeout_s)
        self.waiters.append(waiter)
        self.scheduler.schedule(timeout_s, self._expire, waiter)
        return None

    def _expire(self, waiter: _Waiter) -> None:
        if waiter.granted or waiter.expired:
            return
        waiter.expired = True
        try:
            self.waiters.remove(waiter)
        except ValueError:
            pass
        self.scheduler.schedule(0.0, self.scheduler.resume, waiter.fiber, False)

    def release(self) -> None:
        if self.in_use <= 0:
            return
        self.in_use -= 1
        while self.waiters:
            waiter = self.waiters.pop(0)
            if waiter.expired:
                continue
            waiter.granted = True
            self.granted_after_wait += 1
            self._take_slot()
            self.scheduler.schedule(0.0, self.scheduler.resume, waiter.fiber, True)
            return


class Scheduler:
    """Min-heap event loop with generator fibers."""

    MAX_EVENTS = 5_000_000

    def __init__(self) -> None:
        self._heap: list[_Event] = []
        self._seq = 0
        self.now = 0.0
        self.events_processed = 0

    def schedule(self, delay_s: float, callback: Callable[..., None], *args: Any) -> None:
        delay = max(0.0, float(delay_s))
        self._seq += 1
        heapq.heappush(
            self._heap,
            _Event(time=self.now + delay, seq=self._seq, callback=callback, args=args),
        )

    def schedule_at(self, time_s: float, callback: Callable[..., None], *args: Any) -> None:
        delay = max(0.0, float(time_s) - self.now)
        self.schedule(delay, callback, *args)

    def spawn(self, gen: Generator[Any, Any, Any], name: str = "", on_error: Callable[[BaseException], None] | None = None) -> Fiber:
        fiber = Fiber(gen, name=name, on_error=on_error)
        self.resume(fiber)
        return fiber

    def resume(self, fiber: Fiber, value: Any = None) -> None:
        if fiber.done:
            return
        while True:
            try:
                command = fiber.stack[-1].send(value)
            except StopIteration as stop:
                fiber.stack.pop()
                if fiber.stack:
                    value = stop.value
                    continue
                fiber.done = True
                fiber.result = stop.value
                return
            except Exception as exc:  # pragma: no cover - defensive
                fiber.done = True
                if fiber.on_error is not None:
                    fiber.on_error(exc)
                    return
                raise

            if isinstance(command, Sleep):
                self.schedule(command.seconds, self.resume, fiber, None)
                return
            if isinstance(command, Call):
                fiber.stack.append(command.gen)
                value = None
                continue
            if isinstance(command, Acquire):
                granted = command.resource.try_acquire(fiber, command.timeout_s)
                if granted is None:
                    return
                value = granted
                continue
            if command is None:
                # Cooperative yield: let other events at this timestamp run.
                self.schedule(0.0, self.resume, fiber, None)
                return
            raise TypeError(f"unsupported scheduler command: {command!r}")

    def run(self) -> None:
        while self._heap:
            event = heapq.heappop(self._heap)
            if event.time > self.now:
                self.now = event.time
            event.callback(*event.args)
            self.events_processed += 1
            if self.events_processed > self.MAX_EVENTS:
                raise SimulationAborted(
                    f"event loop exceeded {self.MAX_EVENTS} events; "
                    "check for a retry storm or fallback cycle"
                )

    def pending(self) -> int:
        return len(self._heap)


def run_generator(gen: Generator[Any, Any, Any]) -> Any:
    """Run a generator that never suspends (utility for tests)."""
    try:
        command = next(gen)
        while True:
            if isinstance(command, Sleep):
                raise RuntimeError("generator suspended on Sleep outside a scheduler")
            command = gen.send(None)
    except StopIteration as stop:
        return stop.value


def chain(generators: Iterable[Generator[Any, Any, Any]]) -> Generator[Any, Any, Any]:
    results = []
    for gen in generators:
        results.append((yield from gen))
    return results
