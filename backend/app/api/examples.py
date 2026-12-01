"""Shipped example scenarios."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..scenarios.library import catalog, comparison_catalog

router = APIRouter(prefix="/api/examples", tags=["examples"])


@router.get("")
def list_examples():
    scenarios = list(catalog().values())
    return {
        "scenarios": scenarios,
        "comparison": comparison_catalog(),
        "note": "Each example is executable as-is and reproducible from its seed.",
    }


@router.get("/{key}")
def get_example(key: str):
    entry = catalog().get(key)
    if entry is None:
        raise HTTPException(status_code=404, detail="example not found")
    return entry
