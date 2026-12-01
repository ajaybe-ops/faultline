"""Request/response schemas for the REST API."""

from __future__ import annotations

from pydantic import BaseModel, Field, model_validator

from ..engine.models import EdgeSpec, InjectionSpec, NodeSpec, ScenarioSpec


class ArchitecturePayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    nodes: list[NodeSpec] = Field(default_factory=list)
    edges: list[EdgeSpec] = Field(default_factory=list)


class ArchitectureValidateRequest(BaseModel):
    architecture: ArchitecturePayload
    injections: list[InjectionSpec] = Field(default_factory=list)


class SimulationCreateRequest(BaseModel):
    architecture_id: str | None = None
    architecture: ArchitecturePayload | None = None
    scenario: ScenarioSpec
    name: str = ""

    @model_validator(mode="after")
    def _exactly_one_architecture(self) -> "SimulationCreateRequest":
        if bool(self.architecture_id) == bool(self.architecture):
            raise ValueError(
                "provide exactly one of architecture_id or architecture"
            )
        return self


class CompareRequest(BaseModel):
    architecture_a_id: str | None = None
    architecture_b_id: str | None = None
    architecture_a: ArchitecturePayload | None = None
    architecture_b: ArchitecturePayload | None = None
    scenario: ScenarioSpec
    name: str = ""

    @model_validator(mode="after")
    def _sources(self) -> "CompareRequest":
        a_ok = bool(self.architecture_a_id) ^ bool(self.architecture_a)
        b_ok = bool(self.architecture_b_id) ^ bool(self.architecture_b)
        if not (a_ok and b_ok):
            raise ValueError(
                "provide exactly one source for each side: "
                "architecture_a_id or architecture_a, and likewise for B"
            )
        return self


class ErrorBody(BaseModel):
    code: str
    message: str
    details: list[dict] | None = None
