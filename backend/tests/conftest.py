"""Test configuration: isolate the API database from the dev database."""

from __future__ import annotations

import os
from pathlib import Path

TEST_DB = Path(__file__).resolve().parent / "test_faultline.db"
os.environ["FAULTLINE_DATABASE_URL"] = f"sqlite:///{TEST_DB.as_posix()}"
os.environ["FAULTLINE_SIM_WORKERS"] = "1"
os.environ["FAULTLINE_AUTO_CREATE_TABLES"] = "1"


def pytest_sessionstart(session):  # noqa: ARG001
    if TEST_DB.exists():
        TEST_DB.unlink()
    for suffix in ("-wal", "-shm"):
        candidate = Path(str(TEST_DB) + suffix)
        if candidate.exists():
            candidate.unlink()


def pytest_sessionfinish(session, exitstatus):  # noqa: ARG001
    # Windows keeps SQLite handles until the engine is disposed; leave the file
    # in the tests directory and remove it on the next run.
    pass
